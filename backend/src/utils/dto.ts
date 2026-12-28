import type { Project, Task, TaskStatus, User, Workspace } from "../generated/prisma/client";

// Database rows → the JSON the API and socket events send. The wire format
// keeps `_id` and bare relation names (`project`, `assignee`), which the
// frontend types in src/types/api.ts mirror. Built field by field, so a new
// column never reaches a client by accident.

/** A user as every query returns it: without the password hash. */
export type SafeUser = Omit<User, "passwordHash">;

/** A workspace with its member ids: what `workspaceMembersInclude` loads. */
export type WorkspaceWithMembers = Workspace & { members: { userId: string }[] };

export const workspaceMembersInclude = {
  members: { select: { userId: true }, orderBy: { joinedAt: "asc" } },
} as const;

export function memberIds(workspace: WorkspaceWithMembers): string[] {
  return workspace.members.map((m) => m.userId);
}

export interface UserDto {
  _id: string;
  name: string;
  email: string;
  tokenVersion: number;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toUserDto(u: SafeUser): UserDto {
  return {
    _id: u.id,
    name: u.name,
    email: u.email,
    tokenVersion: u.tokenVersion,
    emailVerifiedAt: u.emailVerifiedAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

export interface WorkspaceDto {
  _id: string;
  name: string;
  slug: string;
  owner: string;
  members: string[];
  createdAt: string;
  updatedAt: string;
}

export function toWorkspaceDto(w: WorkspaceWithMembers): WorkspaceDto {
  return {
    _id: w.id,
    name: w.name,
    slug: w.slug,
    owner: w.ownerId,
    members: memberIds(w),
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
  };
}

export interface ProjectDto {
  _id: string;
  workspace: string;
  name: string;
  slug: string;
  description?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export function toProjectDto(p: Project): ProjectDto {
  return {
    _id: p.id,
    workspace: p.workspaceId,
    name: p.name,
    slug: p.slug,
    ...(p.description !== null ? { description: p.description } : {}),
    createdBy: p.createdById,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export interface TaskDto {
  _id: string;
  project: string;
  workspace: string;
  title: string;
  description?: string;
  status: TaskStatus;
  assignee?: string;
  createdBy: string;
  dueDate?: string;
  createdAt: string;
  updatedAt: string;
}

export function toTaskDto(t: Task): TaskDto {
  return {
    _id: t.id,
    project: t.projectId,
    workspace: t.workspaceId,
    title: t.title,
    ...(t.description !== null ? { description: t.description } : {}),
    status: t.status,
    ...(t.assigneeId ? { assignee: t.assigneeId } : {}),
    createdBy: t.createdById,
    ...(t.dueDate ? { dueDate: t.dueDate.toISOString() } : {}),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}
