import type { Request, Response } from "express";
import * as taskService from "../services/task.service";
import { createTaskSchema, updateTaskSchema } from "../validators/task.validators";
import { emitTaskCreated, emitTaskDeleted, emitTaskUpdated } from "../sockets/emitter";
import { notifyTaskAssigned, notifyTaskUpdated } from "../services/notification.service";
import { toTaskDto } from "../utils/dto";
import { logger } from "../utils/logger";

// A failed notification must not fail the task write it describes.
async function notify(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    logger.error("task notification failed", err);
  }
}

export async function create(req: Request, res: Response): Promise<void> {
  const input = createTaskSchema.parse(req.body);
  const task = await taskService.createTask(req.workspace!, req.project!, req.userId as string, input);
  const dto = toTaskDto(task);
  // Broadcast after the write succeeds; the sender's own sockets are in the
  // room too, so they get it as well and the client dedupes by _id.
  emitTaskCreated(dto);
  await notify(() => notifyTaskAssigned(req.project!, task, req.userId as string));
  res.status(201).json({ task: dto });
}

export async function list(req: Request, res: Response): Promise<void> {
  const tasks = await taskService.listTasks(req.project!.id);
  res.status(200).json({ tasks: tasks.map(toTaskDto) });
}

export async function getOne(req: Request, res: Response): Promise<void> {
  res.status(200).json({ task: toTaskDto(req.task!) });
}

export async function update(req: Request, res: Response): Promise<void> {
  const input = updateTaskSchema.parse(req.body);
  const task = await taskService.updateTask(req.workspace!, req.task!, input);
  const dto = toTaskDto(task);
  emitTaskUpdated(dto);
  // req.task is still the row from before the update: a changed assignee is a
  // fresh assignment, an unchanged one is just an update.
  await notify(() => notifyTaskUpdated(req.project!, task, req.userId as string, req.task!.assigneeId));
  res.status(200).json({ task: dto });
}

export async function remove(req: Request, res: Response): Promise<void> {
  const { id, projectId } = req.task!;
  await taskService.deleteTask(req.task!);
  emitTaskDeleted(projectId, id);
  res.status(204).send();
}
