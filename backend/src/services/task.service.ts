import { prisma } from "../config/db";
import type { Project, Task } from "../generated/prisma/client";
import { ApiError } from "../middleware/errorHandler";
import { memberIds, type WorkspaceWithMembers } from "../utils/dto";
import type { CreateTaskInput, UpdateTaskInput } from "../validators/task.validators";

function assertAssigneeIsMember(workspace: WorkspaceWithMembers, assignee: string | null | undefined): void {
  if (assignee && !memberIds(workspace).includes(assignee)) {
    throw new ApiError(400, "Assignee must be a member of the workspace");
  }
}

export async function createTask(
  workspace: WorkspaceWithMembers,
  project: Project,
  createdById: string,
  input: CreateTaskInput,
): Promise<Task> {
  assertAssigneeIsMember(workspace, input.assignee);

  return prisma.task.create({
    data: {
      projectId: project.id,
      workspaceId: workspace.id,
      title: input.title,
      description: input.description,
      status: input.status,
      assigneeId: input.assignee,
      dueDate: input.dueDate,
      createdById,
    },
  });
}

export async function listTasks(projectId: string): Promise<Task[]> {
  return prisma.task.findMany({ where: { projectId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
}

export async function updateTask(workspace: WorkspaceWithMembers, task: Task, input: UpdateTaskInput): Promise<Task> {
  assertAssigneeIsMember(workspace, input.assignee);

  // Prisma skips undefined fields, so only what was sent is written.
  return prisma.task.update({
    where: { id: task.id },
    data: {
      title: input.title,
      description: input.description,
      status: input.status,
      assigneeId: input.assignee,
      dueDate: input.dueDate,
    },
  });
}

/** Its notifications go with it (ON DELETE CASCADE). */
export async function deleteTask(task: Task): Promise<void> {
  await prisma.task.delete({ where: { id: task.id } });
}
