import type { Interactions } from "@google/genai";
import { z } from "zod";
import { prisma } from "../config/db";
import type { Task } from "../generated/prisma/client";
import { TaskStatus } from "../generated/prisma/enums";
import { listProjects } from "../services/project.service";
import { listTasks } from "../services/task.service";
import { findProject, projectInput, toolInputError } from "./lookup";
import {
  createInput,
  deleteInput,
  proposeNewTask,
  proposeTaskChange,
  proposeTaskDelete,
  updateInput,
  type TaskProposal,
} from "./proposals";
import { searchByMeaning } from "./search";

// What the agent can do. Gemini never touches the database: it asks for a tool
// by name, and runTool() below decides what really happens. `search` and
// the list_* tools read; the propose_* tools only prepare something for the user to approve
// (proposals.ts). None of them writes.

/** Set by the server from the checked request, never by Gemini. */
export interface AgentContext {
  workspaceId: string;
  /** The project the asker has open; null for AI apps connected over MCP, which have none. */
  projectId: string | null;
  userId: string;
  /** The asker's current date, YYYY-MM-DD. */
  today: string;
  /** Answering in the project chat, where it can only read. */
  inChat?: boolean;
}

const MAX_TASKS = 100;
const MAX_PROJECTS = 100;
const MAX_MEMBERS = 100;
const MAX_DESCRIPTION_LENGTH = 300;
const MAX_CHAT_LENGTH = 500;

export const listTasksInput = z.strictObject({
  project: projectInput,
  status: z.enum(TaskStatus).optional().describe("Only tasks with this status."),
  overdueOnly: z.boolean().optional().describe("Only unfinished tasks whose due date has passed."),
  assignedToMeOnly: z.boolean().optional().describe("Only tasks assigned to the person asking."),
});

export const searchInput = z.strictObject({
  query: z.string().trim().min(1).max(300).describe("What to look for, as a short phrase. Any language."),
});

/** For tools that take no input. Strict, so an invented project or workspace id is an error. */
export const noInput = z.strictObject({});

/** Every tool: a name, when to use it, and the inputs it takes. */
const allTools: (Interactions.Tool & { name: string })[] = [
  {
    type: "function",
    name: "list_tasks",
    description:
      "Lists the tasks in one project, newest first: title, description, status, assignee, due date, " +
      "and whether each is overdue. Call it for any question about tasks or who is doing what, once per project. " +
      "Leave the filters out to get every task. `total` counts all matches, even when `tasks` is cut short.",
    parameters: z.toJSONSchema(listTasksInput),
  },
  {
    type: "function",
    name: "search",
    description:
      "Finds tasks in every project of the workspace, and earlier \"@agent\" questions and answers from the chat, by " +
      "meaning instead of exact words. Call it when the user looks for something by topic or describes it loosely " +
      "(\"anything about login problems?\", \"did we discuss the invoice?\"). For status, due dates, assignees or counts, " +
      "use list_tasks. It always returns the closest matches, even when nothing fits: ignore those that aren't about the " +
      "topic, and say so if none are. A chat answer was true on its `date` and may be out of date. `notSearched` counts " +
      "texts that couldn't be searched yet: mention it if nothing fits.",
    parameters: z.toJSONSchema(searchInput),
  },
  {
    type: "function",
    name: "list_projects",
    description:
      "Lists every project in the current workspace, newest first: name, description, and how many of its tasks are " +
      "todo, in progress, done and overdue. `isOpen` marks the project the user has open. Call it for questions " +
      "about projects, their names or their progress. It gives counts only, not the tasks themselves.",
    parameters: z.toJSONSchema(noInput),
  },
  {
    type: "function",
    name: "list_members",
    description:
      "Lists the people in the current workspace: name, whether they own it, whether they are the person asking " +
      "(`isAsker`), and how many unfinished tasks they have, in the open project and in the whole workspace. " +
      "Call it for questions about who is on the team, who is busy or who has no work.",
    parameters: z.toJSONSchema(noInput),
  },
  {
    type: "function",
    name: "propose_new_task",
    description:
      "Prepares one new task and shows it to the user, who approves or cancels it. " +
      "Call it when the user asks to create or add a task. For several tasks, call it once for each, all in the same " +
      "answer. It saves nothing by itself.",
    parameters: z.toJSONSchema(createInput),
  },
  {
    type: "function",
    name: "propose_task_change",
    description:
      "Prepares a change to one existing task (title, description, status, assignee, due date) " +
      "and shows it to the user, who approves or cancels it. Call it when the user asks to change, assign, finish or " +
      "rename a task, with only the fields to change; for several tasks, once for each. Call list_tasks first for the exact title. " +
      "It saves nothing by itself.",
    parameters: z.toJSONSchema(updateInput),
  },
  {
    type: "function",
    name: "propose_task_delete",
    description:
      "Prepares deleting one task for good and shows it to the user, who confirms or cancels it. Call it only when the " +
      "user clearly asks to delete or remove that task itself, never because a task is done or old. If they ask to delete several or all tasks, don't call it: say you can " +
      "delete one task per request and ask which one. " +
      "Call list_tasks first for the exact title. It deletes nothing by itself.",
    parameters: z.toJSONSchema(deleteInput),
  },
];

const isAllowed = (name: string, context: AgentContext): boolean => !(context.inChat && name.startsWith("propose_"));

/** The menu sent to Gemini. */
export function toolDefinitions(context: AgentContext): Interactions.Tool[] {
  return allTools.filter(({ name }) => isAllowed(name, context));
}

/** Due dates are whole days, stored as midnight UTC. "Overdue" is worked out here: code doesn't get dates wrong. */
function dueInfo(task: Task, context: AgentContext): { dueDate: string | null; overdue: boolean } {
  const dueDate = task.dueDate?.toISOString().slice(0, 10) ?? null;
  return { dueDate, overdue: dueDate !== null && dueDate < context.today && task.status !== "done" };
}

/** What Gemini gets to see of tasks. Only what an answer needs: no ids or emails leave the server. */
async function describeTasks(tasks: Task[], context: AgentContext) {
  const assigneeIds = [...new Set(tasks.flatMap(({ assigneeId }) => assigneeId ?? []))];
  const users = assigneeIds.length
    ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((user) => [user.id, user.name]));

  return tasks.map((task) => ({
    title: task.title,
    description: task.description?.slice(0, MAX_DESCRIPTION_LENGTH) ?? null,
    status: task.status,
    assignee: task.assigneeId ? (names.get(task.assigneeId) ?? null) : null,
    assignedToMe: task.assigneeId === context.userId,
    ...dueInfo(task, context),
  }));
}

async function runListTasks(rawInput: unknown, context: AgentContext): Promise<unknown> {
  const filters = listTasksInput.parse(rawInput);
  const { id: projectId } = await findProject(filters.project, context);
  const matches = (await listTasks(projectId)).filter(
    (task) =>
      (!filters.status || task.status === filters.status) &&
      (!filters.overdueOnly || dueInfo(task, context).overdue) &&
      (!filters.assignedToMeOnly || task.assigneeId === context.userId),
  );
  return { total: matches.length, tasks: await describeTasks(matches.slice(0, MAX_TASKS), context) };
}

async function runSearch(rawInput: unknown, context: AgentContext): Promise<unknown> {
  const { query } = searchInput.parse(rawInput);
  const { hits, notSearched } = await searchByMeaning(query, context.workspaceId);
  const inProject = { project: { select: { name: true } } } as const;
  const [tasks, replies] = await Promise.all([
    prisma.task.findMany({ where: { id: { in: hits.flatMap((hit) => hit.taskId ?? []) } }, include: inProject }),
    prisma.message.findMany({
      where: { id: { in: hits.flatMap((hit) => hit.messageId ?? []) } },
      include: { ...inProject, sender: { select: { name: true } }, agentReplyTo: { select: { text: true } } },
    }),
  ]);
  const described = await describeTasks(tasks, context);

  const results = hits.flatMap(({ taskId, messageId, similarity }) => {
    const rounded = Math.round(similarity * 100) / 100;
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index >= 0) {
      return { type: "task", similarity: rounded, project: tasks[index]!.project.name, ...described[index] };
    }
    const reply = replies.find((message) => message.id === messageId);
    // Deleted since the search a moment ago.
    if (!reply) return [];
    return {
      type: "chat",
      similarity: rounded,
      project: reply.project.name,
      date: reply.createdAt.toISOString().slice(0, 10),
      askedBy: reply.sender.name,
      question: reply.agentReplyTo?.text.slice(0, MAX_CHAT_LENGTH),
      answer: reply.text.slice(0, MAX_CHAT_LENGTH),
    };
  });
  return { results, ...(notSearched > 0 ? { notSearched } : {}) };
}

async function runListProjects(rawInput: unknown, context: AgentContext): Promise<unknown> {
  noInput.parse(rawInput);
  const { workspaceId } = context;
  const [projects, byStatus, overdue] = await Promise.all([
    listProjects(workspaceId),
    prisma.task.groupBy({ by: ["projectId", "status"], where: { workspaceId }, _count: true }),
    prisma.task.groupBy({
      by: ["projectId"],
      // The same rule as in list_tasks: due before today, and not done.
      where: { workspaceId, status: { not: "done" }, dueDate: { lt: new Date(context.today) } },
      _count: true,
    }),
  ]);
  const count = (projectId: string, status: TaskStatus): number =>
    byStatus.find((row) => row.projectId === projectId && row.status === status)?._count ?? 0;

  return {
    total: projects.length,
    projects: projects.slice(0, MAX_PROJECTS).map((project) => ({
      name: project.name,
      description: project.description?.slice(0, MAX_DESCRIPTION_LENGTH) ?? null,
      ...(context.projectId ? { isOpen: project.id === context.projectId } : {}),
      tasks: {
        todo: count(project.id, "todo"),
        inProgress: count(project.id, "in_progress"),
        done: count(project.id, "done"),
        overdue: overdue.find((row) => row.projectId === project.id)?._count ?? 0,
      },
    })),
  };
}

async function runListMembers(rawInput: unknown, context: AgentContext): Promise<unknown> {
  noInput.parse(rawInput);
  const { workspaceId } = context;
  const [workspace, unfinished] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: {
        ownerId: true,
        members: { select: { user: { select: { id: true, name: true } } }, orderBy: { joinedAt: "asc" } },
      },
    }),
    prisma.task.groupBy({
      by: ["assigneeId", "projectId"],
      where: { workspaceId, status: { not: "done" }, assigneeId: { not: null } },
      _count: true,
    }),
  ]);

  return {
    total: workspace.members.length,
    members: workspace.members.slice(0, MAX_MEMBERS).map(({ user }) => {
      const own = unfinished.filter((row) => row.assigneeId === user.id);
      return {
        name: user.name,
        isOwner: user.id === workspace.ownerId,
        isAsker: user.id === context.userId,
        ...(context.projectId
          ? { unfinishedTasksInOpenProject: own.find((row) => row.projectId === context.projectId)?._count ?? 0 }
          : {}),
        unfinishedTasksInWorkspace: own.reduce((sum, row) => sum + row._count, 0),
      };
    }),
  };
}

/**
 * Runs one tool Gemini asked for and returns its result as text. Throws a
 * ZodError on bad input. The propose_* tools add to `proposals`.
 */
export async function runTool(
  name: string,
  input: unknown,
  context: AgentContext,
  proposals: TaskProposal[],
): Promise<string> {
  // Checked again here: Gemini can name a tool that wasn't on its menu.
  if (!isAllowed(name, context)) throw toolInputError(`${name} isn't available in the chat.`);
  switch (name) {
    case "list_tasks":
      return JSON.stringify(await runListTasks(input, context));
    case "search":
      return JSON.stringify(await runSearch(input, context));
    case "list_projects":
      return JSON.stringify(await runListProjects(input, context));
    case "list_members":
      return JSON.stringify(await runListMembers(input, context));
    case "propose_new_task":
      return proposeNewTask(input, context, proposals);
    case "propose_task_change":
      return proposeTaskChange(input, context, proposals);
    case "propose_task_delete":
      return proposeTaskDelete(input, context, proposals);
    default:
      throw toolInputError(`Unknown tool: ${name}`);
  }
}
