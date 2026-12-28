import "express";
import type { Project, Task } from "../generated/prisma/client";
import type { WorkspaceWithMembers } from "../utils/dto";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      workspace?: WorkspaceWithMembers;
      project?: Project;
      task?: Task;
    }
  }
}

export {};
