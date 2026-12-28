import { prisma } from "../config/db";
import { Prisma } from "../generated/prisma/client";
import { ApiError } from "../middleware/errorHandler";
import { generateUniqueSlug } from "../utils/slug";
import { cacheAside, cacheKeys, invalidateCache } from "../utils/cache";
import {
  memberIds,
  toWorkspaceDto,
  workspaceMembersInclude,
  type WorkspaceDto,
  type WorkspaceWithMembers,
} from "../utils/dto";
import { isId } from "../utils/ids";
import type { CreateWorkspaceInput, UpdateWorkspaceInput } from "../validators/workspace.validators";

// Membership gates socket writes, so its TTL is short: it bounds how long a
// missed invalidation (Redis hiccup, read/write race) could let a removed
// member keep posting. The list only feeds the dashboard, so it can live longer.
const MEMBERS_TTL_SECONDS = 60;
const LIST_TTL_SECONDS = 5 * 60;

/** GET /api/workspaces/:id: the one place owner and members carry names. */
export interface WorkspaceDetailsDto extends Omit<WorkspaceDto, "owner" | "members"> {
  owner: PersonDto;
  members: PersonDto[];
}

interface PersonDto {
  _id: string;
  name: string;
  email: string;
}

/**
 * Drops everything cached about a workspace after a write: its member list,
 * and the workspace list of every user who could see it. `extraUserIds`
 * covers people who are no longer in `workspace.members` (a removed member
 * still has the workspace in their cached list).
 */
async function invalidateWorkspace(workspace: WorkspaceWithMembers, extraUserIds: string[] = []): Promise<void> {
  const userIds = new Set([...memberIds(workspace), ...extraUserIds]);
  await invalidateCache(
    cacheKeys.workspaceMembers(workspace.id),
    ...[...userIds].map((id) => cacheKeys.userWorkspaces(id)),
  );
}

export async function createWorkspace(ownerId: string, input: CreateWorkspaceInput): Promise<WorkspaceWithMembers> {
  const slug = await generateUniqueSlug(input.name, async (candidate) => {
    const existing = await prisma.workspace.findUnique({ where: { slug: candidate }, select: { id: true } });
    return existing !== null;
  });

  // One nested write, so a workspace never exists without its owner as a member.
  const workspace = await prisma.workspace.create({
    data: { name: input.name, slug, ownerId, members: { create: { userId: ownerId } } },
    include: workspaceMembersInclude,
  });
  await invalidateCache(cacheKeys.userWorkspaces(ownerId));
  return workspace;
}

export async function listWorkspacesForUser(userId: string): Promise<WorkspaceDto[]> {
  const workspaces = await cacheAside(cacheKeys.userWorkspaces(userId), LIST_TTL_SECONDS, async () => {
    const rows = await prisma.workspace.findMany({
      where: { members: { some: { userId } } },
      orderBy: { id: "desc" },
      include: workspaceMembersInclude,
    });
    return rows.map(toWorkspaceDto);
  });
  return workspaces ?? [];
}

export async function getWorkspaceDetails(workspace: WorkspaceWithMembers): Promise<WorkspaceDetailsDto> {
  const person = { select: { id: true, name: true, email: true } } as const;
  const { owner, members } = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspace.id },
    select: { owner: person, members: { select: { user: person }, orderBy: { joinedAt: "asc" } } },
  });
  const toPerson = (u: { id: string; name: string; email: string }): PersonDto => ({
    _id: u.id,
    name: u.name,
    email: u.email,
  });
  return { ...toWorkspaceDto(workspace), owner: toPerson(owner), members: members.map((m) => toPerson(m.user)) };
}

/** The workspace's member ids, or null if it doesn't exist. Cached. */
export async function getWorkspaceMemberIds(workspaceId: string): Promise<string[] | null> {
  return cacheAside(cacheKeys.workspaceMembers(workspaceId), MEMBERS_TTL_SECONDS, async () => {
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      include: workspaceMembersInclude,
    });
    return workspace ? memberIds(workspace) : null;
  });
}

export async function updateWorkspace(
  workspace: WorkspaceWithMembers,
  input: UpdateWorkspaceInput,
): Promise<WorkspaceWithMembers> {
  const updated = await prisma.workspace.update({
    where: { id: workspace.id },
    data: { name: input.name },
    include: workspaceMembersInclude,
  });
  await invalidateWorkspace(updated);
  return updated;
}

/** Projects, tasks, messages, notifications, invites and memberships go with it (ON DELETE CASCADE). */
export async function deleteWorkspace(workspace: WorkspaceWithMembers): Promise<void> {
  const projects = await prisma.project.findMany({ where: { workspaceId: workspace.id }, select: { id: true } });
  await prisma.workspace.delete({ where: { id: workspace.id } });
  await invalidateWorkspace(workspace);
  await invalidateCache(...projects.map((p) => cacheKeys.projectWorkspace(p.id)));
}

/**
 * Adds a user to a workspace. Each member is their own row, so concurrent
 * adds can't drop each other. Returns the updated workspace, or null if it no
 * longer exists. Adding someone who's already a member changes nothing.
 * Callers decide who may be added: see services/invite.service.ts.
 */
export async function addUserToWorkspace(workspaceId: string, userId: string): Promise<WorkspaceWithMembers | null> {
  try {
    await prisma.workspaceMember.createMany({ data: [{ workspaceId, userId }], skipDuplicates: true });
  } catch (err) {
    // Foreign key violation: the workspace was deleted meanwhile.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") return null;
    throw err;
  }
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    include: workspaceMembersInclude,
  });
  if (workspace) await invalidateWorkspace(workspace);
  return workspace;
}

export async function removeMember(workspace: WorkspaceWithMembers, memberId: string): Promise<WorkspaceWithMembers> {
  if (workspace.ownerId === memberId) {
    throw new ApiError(400, "Cannot remove the workspace owner");
  }
  // Removing someone who isn't a member changes nothing.
  if (!isId(memberId)) return workspace;

  await prisma.workspaceMember.deleteMany({ where: { workspaceId: workspace.id, userId: memberId } });
  const updated = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspace.id },
    include: workspaceMembersInclude,
  });
  await invalidateWorkspace(updated, [memberId]);
  return updated;
}
