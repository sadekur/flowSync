import { prisma } from "../config/db";
import type { Project } from "../generated/prisma/client";
import { generateUniqueSlug } from "../utils/slug";
import { cacheAside, cacheKeys, invalidateCache } from "../utils/cache";
import type { CreateProjectInput, UpdateProjectInput } from "../validators/project.validators";

// Only a delete changes the mapping (projects never move workspace), and that
// invalidates it, so the TTL is just a backstop for a missed invalidation.
const PROJECT_WORKSPACE_TTL_SECONDS = 5 * 60;

export async function createProject(
  workspaceId: string,
  createdById: string,
  input: CreateProjectInput,
): Promise<Project> {
  const slug = await generateUniqueSlug(input.name, async (candidate) => {
    const existing = await prisma.project.findUnique({
      where: { workspaceId_slug: { workspaceId, slug: candidate } },
      select: { id: true },
    });
    return existing !== null;
  });

  return prisma.project.create({
    data: { workspaceId, slug, name: input.name, description: input.description, createdById },
  });
}

export async function listProjects(workspaceId: string): Promise<Project[]> {
  return prisma.project.findMany({ where: { workspaceId }, orderBy: { id: "desc" } });
}

export async function updateProject(project: Project, input: UpdateProjectInput): Promise<Project> {
  // Prisma skips undefined fields, so only what was sent is written.
  return prisma.project.update({
    where: { id: project.id },
    data: { name: input.name, description: input.description },
  });
}

// Just enough of a project to write under it (messages, notifications) —
// what the cached socket membership check returns instead of a full row.
export interface ProjectRef {
  id: string;
  workspaceId: string;
}

/** The project's workspace id, or null if it doesn't exist. Cached. */
export async function getProjectWorkspaceId(projectId: string): Promise<string | null> {
  return cacheAside(cacheKeys.projectWorkspace(projectId), PROJECT_WORKSPACE_TTL_SECONDS, async () => {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { workspaceId: true } });
    return project?.workspaceId ?? null;
  });
}

/** Tasks, messages and notifications go with it (ON DELETE CASCADE). */
export async function deleteProject(project: Project): Promise<void> {
  await prisma.project.delete({ where: { id: project.id } });
  await invalidateCache(cacheKeys.projectWorkspace(project.id));
}
