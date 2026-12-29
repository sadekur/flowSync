import { z } from "zod";
import { prisma } from "../config/db";
import { listTasks } from "../services/task.service";
import { toTaskDto, type TaskDto } from "../utils/dto";
import { createTaskSchema } from "../validators/task.validators";
import type { AgentContext } from "./tools";

// The agent's "write" tools, which don't write. Each one checks what Gemini
// asked for and turns it into a proposal. The user sees it with an Approve
// button, and the browser then sends `input` to the normal task routes, as the
// user. So nothing in backend/src/agent can change a task, whatever Gemini says.

/** What the browser sends to the task route once the user approves. */
interface ProposedInput {
  title?: string;
  description?: string;
  status?: TaskDto["status"];
  /** null takes the task away from whoever has it. */
  assignee?: string | null;
  /** YYYY-MM-DD */
  dueDate?: string;
}

/** `task` is the task to change, as it is now; null for a new one. `names` maps the user ids in either to names. */
export interface TaskProposal {
  task: TaskDto | null;
  input: ProposedInput;
  names: Record<string, string>;
}

/** Per question, so one answer can't bury the user in approvals. */
const MAX_PROPOSALS = 10;

const { title, description, status } = createTaskSchema.shape;
const fields = {
  description: description.describe("Only if the user gave details beyond the title."),
  assignee: z.string().optional().describe('The member\'s name, as in list_members, or "me" for the person asking.'),
  dueDate: z.iso.date().optional().describe("YYYY-MM-DD."),
};

export const createInput = z.strictObject({
  title: title.describe("Short title for the new task."),
  ...fields,
  status: status.unwrap().optional().describe("Leave out for a normal new task (todo)."),
});

export const updateInput = z.strictObject({
  task: z.string().describe("The task's current title, exactly as list_tasks returns it."),
  newTitle: title.optional().describe("Only to rename the task."),
  ...fields,
  status: status.unwrap().optional(),
  removeAssignee: z.boolean().optional().describe("true to leave the task assigned to nobody."),
});

/** Goes back to Gemini as the tool's error, so it can correct itself or tell the user. */
export function toolInputError(message: string): z.ZodError {
  return new z.ZodError([{ code: "custom", path: [], message, input: undefined }]);
}

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

async function loadNames(workspaceId: string): Promise<Record<string, string>> {
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: { user: { select: { id: true, name: true } } },
  });
  return Object.fromEntries(members.map(({ user }) => [user.id, user.name]));
}

function findMember(name: string, names: Record<string, string>, context: AgentContext): string {
  if (sameText(name, "me")) return context.userId;
  const ids = Object.keys(names).filter((id) => sameText(names[id]!, name));
  if (ids.length === 1) return ids[0]!;
  throw toolInputError(
    ids.length === 0
      ? `No member is called "${name}". list_members has the exact names. Don't guess who was meant.`
      : `${ids.length} members are called "${name}". Tell the user to pick the person on the task's card.`,
  );
}

function addProposal(
  proposals: TaskProposal[],
  task: TaskDto | null,
  input: ProposedInput,
  names: Record<string, string>,
): string {
  if (proposals.length >= MAX_PROPOSALS) {
    throw toolInputError(`Only ${MAX_PROPOSALS} proposals fit in one answer. Tell the user to ask again for the rest.`);
  }
  const ids = [task?.assignee, input.assignee].filter((id) => id != null);
  proposals.push({ task, input, names: Object.fromEntries(ids.map((id) => [id, names[id] ?? "Unknown member"])) });
  return "Shown to the user with an Approve button. NOT saved: only their click saves it.";
}

export async function proposeNewTask(
  rawInput: unknown,
  context: AgentContext,
  proposals: TaskProposal[],
): Promise<string> {
  const { assignee, ...rest } = createInput.parse(rawInput);
  const names = await loadNames(context.workspaceId);
  const input: ProposedInput = { ...rest, status: rest.status ?? "todo" };
  if (assignee) input.assignee = findMember(assignee, names, context);
  return addProposal(proposals, null, input, names);
}

export async function proposeTaskChange(
  rawInput: unknown,
  context: AgentContext,
  proposals: TaskProposal[],
): Promise<string> {
  const wanted = updateInput.parse(rawInput);
  if (wanted.assignee && wanted.removeAssignee) throw toolInputError("Use assignee or removeAssignee, not both.");

  const [rows, names] = await Promise.all([listTasks(context.projectId), loadNames(context.workspaceId)]);
  const matches = rows.filter((row) => sameText(row.title, wanted.task));
  if (matches.length === 0) {
    throw toolInputError(`No task in this project is titled "${wanted.task}". list_tasks has the exact titles.`);
  }
  if (matches.length > 1) {
    throw toolInputError(`${matches.length} tasks have that title. Tell the user to change it on the task's card.`);
  }

  const task = toTaskDto(matches[0]!);
  // Only what really changes, so the user approves exactly that.
  const input: ProposedInput = {};
  if (wanted.newTitle && wanted.newTitle !== task.title) input.title = wanted.newTitle;
  if (wanted.description && wanted.description !== task.description) input.description = wanted.description;
  if (wanted.status && wanted.status !== task.status) input.status = wanted.status;
  if (wanted.dueDate && wanted.dueDate !== task.dueDate?.slice(0, 10)) input.dueDate = wanted.dueDate;
  if (wanted.removeAssignee && task.assignee) input.assignee = null;
  if (wanted.assignee) {
    const id = findMember(wanted.assignee, names, context);
    if (id !== task.assignee) input.assignee = id;
  }
  if (Object.keys(input).length === 0) throw toolInputError("Nothing to change: the task is already like that.");
  return addProposal(proposals, task, input, names);
}
