import type { NextFunction, Request, Response } from "express";
import { prisma } from "../config/db";
import { memberIds, workspaceMembersInclude } from "../utils/dto";
import { isId } from "../utils/ids";
import { ApiError } from "./errorHandler";

// Workspace/Project URL params can be either the id or the slug
// (see utils/slug.ts) — whichever the frontend linked to.
function idOrSlugFilter(param: unknown): { id: string } | { slug: string } | null {
  if (typeof param !== "string" || param.length === 0) return null;
  return isId(param) ? { id: param } : { slug: param };
}

export async function loadWorkspace(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const filter = idOrSlugFilter(req.params.workspaceId);
  const workspace =
    filter && (await prisma.workspace.findUnique({ where: filter, include: workspaceMembersInclude }));
  if (!workspace) {
    next(new ApiError(404, "Workspace not found"));
    return;
  }

  req.workspace = workspace;
  next();
}

export function requireWorkspaceMember(req: Request, _res: Response, next: NextFunction): void {
  if (!req.userId || !memberIds(req.workspace!).includes(req.userId)) {
    next(new ApiError(403, "Not a member of this workspace"));
    return;
  }

  next();
}

export function requireWorkspaceOwner(req: Request, _res: Response, next: NextFunction): void {
  if (req.workspace!.ownerId !== req.userId) {
    next(new ApiError(403, "Only the workspace owner can do this"));
    return;
  }

  next();
}

export async function loadProject(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const filter = idOrSlugFilter(req.params.projectId);
  const project =
    filter && (await prisma.project.findFirst({ where: { ...filter, workspaceId: req.workspace!.id } }));
  if (!project) {
    next(new ApiError(404, "Project not found"));
    return;
  }

  req.project = project;
  next();
}

export async function loadTask(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const { taskId } = req.params;
  const task = isId(taskId)
    ? await prisma.task.findFirst({ where: { id: taskId, projectId: req.project!.id } })
    : null;
  if (!task) {
    next(new ApiError(404, "Task not found"));
    return;
  }

  req.task = task;
  next();
}
