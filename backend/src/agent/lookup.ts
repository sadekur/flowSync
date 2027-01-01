import { z } from "zod";
import { prisma } from "../config/db";
import type { AgentContext } from "./tools";

// Gemini knows names and titles, never ids. These turn a name into the row it
// means, inside the asker's workspace only, and refuse anything unclear.

/** Goes back to Gemini as the tool's error, so it can correct itself or tell the user. */
export function toolInputError(message: string): z.ZodError {
  return new z.ZodError([{ code: "custom", path: [], message, input: undefined }]);
}

export const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The shared `project` input of the task tools. */
export const projectInput = z
  .string()
  .optional()
  .describe("Another project's name, exactly as in list_projects. Leave out for the project the user has open.");

/** The project with this name, or the open one when there is no name. */
export async function findProject(
  name: string | undefined,
  context: AgentContext,
): Promise<{ id: string; name: string }> {
  if (!name && !context.projectId) throw toolInputError("Say which project: list_projects has the names.");
  const projects = await prisma.project.findMany({
    where: { workspaceId: context.workspaceId, ...(name ? {} : { id: context.projectId! }) },
    select: { id: true, name: true },
  });
  const matches = name ? projects.filter((project) => sameText(project.name, name)) : projects;
  if (matches.length === 1) return matches[0]!;
  throw toolInputError(
    matches.length === 0
      ? `No project in this workspace is called "${name}". list_projects has the exact names.`
      : `${matches.length} projects are called "${name}". Tell the user to open the one they mean and ask there.`,
  );
}

/** Every member of the workspace: user id to name. */
export async function loadNames(workspaceId: string): Promise<Record<string, string>> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: { user: { select: { id: true, name: true } } },
  });
  return Object.fromEntries(members.map(({ user }) => [user.id, user.name]));
}

export function findMember(name: string, names: Record<string, string>, context: AgentContext): string {
  if (sameText(name, "me")) return context.userId;
  const ids = Object.keys(names).filter((id) => sameText(names[id]!, name));
  if (ids.length === 1) return ids[0]!;
  throw toolInputError(
    ids.length === 0
      ? `No member is called "${name}". list_members has the exact names. Don't guess who was meant.`
      : `${ids.length} members are called "${name}". Tell the user to pick the person on the task's card.`,
  );
}
