import { z } from "zod";
import { TaskStatus } from "../generated/prisma/enums";
import { idSchema } from "../utils/ids";

const statusSchema = z.enum(TaskStatus);

const taskFields = {
  title: z.string().trim().min(1, "title is required").max(200, "title is too long"),
  description: z.string().trim().max(2000, "description is too long").optional(),
  status: statusSchema,
  assignee: idSchema.optional(),
  dueDate: z.coerce.date().optional(),
};

export const createTaskSchema = z.object({ ...taskFields, status: statusSchema.default("todo") });

// Built from the fields, not `createTaskSchema.partial()`: in Zod 4 a
// `.default()` still applies inside `.optional()`, so the partial would fill
// in `status: "todo"` and a title-only PATCH would reset the task's status.
// `assignee: null` takes the task away from whoever has it; `dueDate: null`
// removes the date (without nullable(), coerce would read null as 1970).
export const updateTaskSchema = z
  .object({ ...taskFields, assignee: idSchema.nullable(), dueDate: z.coerce.date().nullable() })
  .partial();

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
