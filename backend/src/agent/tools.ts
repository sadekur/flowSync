import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { prisma } from "../config/db";
import { TaskStatus } from "../generated/prisma/enums";
import { listTasks } from "../services/task.service";

// What the agent can do. Claude never touches the database: it asks for a tool
// by name, and runTool() below decides what really happens. Every tool here
// only reads.

/** Set by the server from the checked request, never by Claude. */
export interface AgentContext {
  projectId: string;
  userId: string;
  /** The asker's current date, YYYY-MM-DD. */
  today: string;
}

const MAX_TASKS = 100;
const MAX_DESCRIPTION_LENGTH = 300;

const listTasksInput = z.strictObject({
  status: z.enum(TaskStatus).optional().describe("Only tasks with this status."),
  overdueOnly: z.boolean().optional().describe("Only unfinished tasks whose due date has passed."),
  assignedToMeOnly: z.boolean().optional().describe("Only tasks assigned to the person asking."),
});

/** The menu sent to Claude: a name, when to use it, and the inputs it takes. */
export const toolDefinitions: Anthropic.Beta.BetaTool[] = [
  {
    name: "list_tasks",
    description:
      "Lists the tasks in the current project, newest first: title, description, status, assignee, due date, " +
      "and whether each is overdue. Call it for any question about the project's tasks or who is doing what. " +
      "Leave the filters out to get every task. `total` counts all matches, even when `tasks` is cut short.",
    input_schema: z.toJSONSchema(listTasksInput) as Anthropic.Beta.BetaTool.InputSchema,
  },
];

async function runListTasks(rawInput: unknown, context: AgentContext): Promise<unknown> {
  const filters = listTasksInput.parse(rawInput);
  const rows = await listTasks(context.projectId);

  const matches = rows
    .map((task) => {
      // Due dates are whole days, stored as midnight UTC.
      const dueDate = task.dueDate?.toISOString().slice(0, 10) ?? null;
      return {
        task,
        dueDate,
        // Worked out here, not by Claude: code doesn't get dates wrong.
        overdue: dueDate !== null && dueDate < context.today && task.status !== "done",
      };
    })
    .filter(
      ({ task, overdue }) =>
        (!filters.status || task.status === filters.status) &&
        (!filters.overdueOnly || overdue) &&
        (!filters.assignedToMeOnly || task.assigneeId === context.userId),
    );

  const shown = matches.slice(0, MAX_TASKS);
  const assigneeIds = [...new Set(shown.flatMap(({ task }) => task.assigneeId ?? []))];
  const users = assigneeIds.length
    ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((user) => [user.id, user.name]));

  // Only what an answer needs: no ids or emails leave the server.
  return {
    total: matches.length,
    tasks: shown.map(({ task, dueDate, overdue }) => ({
      title: task.title,
      description: task.description?.slice(0, MAX_DESCRIPTION_LENGTH) ?? null,
      status: task.status,
      assignee: task.assigneeId ? (names.get(task.assigneeId) ?? null) : null,
      assignedToMe: task.assigneeId === context.userId,
      dueDate,
      overdue,
    })),
  };
}

/** Runs one tool Claude asked for and returns its result as text. Throws a ZodError on bad input. */
export async function runTool(name: string, input: unknown, context: AgentContext): Promise<string> {
  switch (name) {
    case "list_tasks":
      return JSON.stringify(await runListTasks(input, context));
    default:
      throw new z.ZodError([{ code: "custom", path: [], message: `Unknown tool: ${name}`, input }]);
  }
}
