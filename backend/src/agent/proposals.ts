import { z } from "zod";
import { listTasks } from "../services/task.service";
import { toTaskDto, type TaskDto } from "../utils/dto";
import { createTaskSchema } from "../validators/task.validators";
import { findMember, findProject, loadNames, projectInput, sameText, toolInputError } from "./lookup";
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
  /** YYYY-MM-DD; null removes it. */
  dueDate?: string | null;
}

export interface TaskProposal {
  action: "create" | "change" | "delete";
  /** Where the task is, or will be: not always the project the user has open. */
  project: { _id: string; name: string };
  /** The task to change or delete, as it is now; null for a new one. */
  task: TaskDto | null;
  /** Empty for a delete. */
  input: ProposedInput;
  /** Names for the user ids in `task` and `input`. */
  names: Record<string, string>;
}

/** Per question, so one answer can't bury the user in approvals. */
const MAX_PROPOSALS = 10;

const { title, description, status } = createTaskSchema.shape;
const fields = {
  description: description.describe("Only if the user gave details beyond the title."),
  assignee: z.string().optional().describe('The member\'s name, as in list_members, or "me" for the person asking.'),
  dueDate: z.iso.date().optional().describe("YYYY-MM-DD."),
  project: projectInput,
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
  removeDueDate: z.boolean().optional().describe("true to leave the task without a due date."),
});

export const deleteInput = z.strictObject({
  task: updateInput.shape.task,
  project: projectInput,
});

function addProposal(
  proposals: TaskProposal[],
  { names, ...proposal }: TaskProposal,
): string {
  if (proposals.length >= MAX_PROPOSALS) {
    throw toolInputError(`Only ${MAX_PROPOSALS} proposals fit in one answer. Tell the user to ask again for the rest.`);
  }
  const ids = [proposal.task?.assignee, proposal.input.assignee].filter((id) => id != null);
  proposals.push({ ...proposal, names: Object.fromEntries(ids.map((id) => [id, names[id] ?? "Unknown member"])) });
  return "Shown to the user with a button to approve it. NOT done yet: only their click does it.";
}

export async function proposeNewTask(
  rawInput: unknown,
  context: AgentContext,
  proposals: TaskProposal[],
): Promise<string> {
  const { assignee, project: projectName, ...rest } = createInput.parse(rawInput);
  const [project, names] = await Promise.all([findProject(projectName, context), loadNames(context.workspaceId)]);
  const input: ProposedInput = { ...rest, status: rest.status ?? "todo" };
  if (assignee) input.assignee = findMember(assignee, names, context);
  return addProposal(proposals, { action: "create", project: toRef(project), task: null, input, names });
}

const toRef = ({ id, name }: { id: string; name: string }) => ({ _id: id, name });

/** The one task with this title in that project. */
async function findTask(
  title: string,
  projectName: string | undefined,
  context: AgentContext,
): Promise<{ task: TaskDto; project: TaskProposal["project"] }> {
  const project = await findProject(projectName, context);
  const matches = (await listTasks(project.id)).filter((row) => sameText(row.title, title));
  if (matches.length === 0) {
    throw toolInputError(`No task in the project "${project.name}" is titled "${title}". list_tasks has the exact titles.`);
  }
  if (matches.length > 1) {
    throw toolInputError(`${matches.length} tasks have that title. Say you can't tell which one is meant.`);
  }
  return { task: toTaskDto(matches[0]!), project: toRef(project) };
}

export async function proposeTaskChange(
  rawInput: unknown,
  context: AgentContext,
  proposals: TaskProposal[],
): Promise<string> {
  const wanted = updateInput.parse(rawInput);
  if (wanted.assignee && wanted.removeAssignee) throw toolInputError("Use assignee or removeAssignee, not both.");
  if (wanted.dueDate && wanted.removeDueDate) throw toolInputError("Use dueDate or removeDueDate, not both.");

  const [{ task, project }, names] = await Promise.all([
    findTask(wanted.task, wanted.project, context),
    loadNames(context.workspaceId),
  ]);
  // Only what really changes, so the user approves exactly that.
  const input: ProposedInput = {};
  if (wanted.newTitle && wanted.newTitle !== task.title) input.title = wanted.newTitle;
  if (wanted.description && wanted.description !== task.description) input.description = wanted.description;
  if (wanted.status && wanted.status !== task.status) input.status = wanted.status;
  if (wanted.dueDate && wanted.dueDate !== task.dueDate?.slice(0, 10)) input.dueDate = wanted.dueDate;
  if (wanted.removeDueDate && task.dueDate) input.dueDate = null;
  if (wanted.removeAssignee && task.assignee) input.assignee = null;
  if (wanted.assignee) {
    const id = findMember(wanted.assignee, names, context);
    if (id !== task.assignee) input.assignee = id;
  }
  if (Object.keys(input).length === 0) throw toolInputError("Nothing to change: the task is already like that.");
  return addProposal(proposals, { action: "change", project, task, input, names });
}

export async function proposeTaskDelete(
  rawInput: unknown,
  context: AgentContext,
  proposals: TaskProposal[],
): Promise<string> {
  const wanted = deleteInput.parse(rawInput);
  // A deleted task can't be brought back, so each one gets its own request.
  if (proposals.some(({ action }) => action === "delete")) {
    throw toolInputError("Only one delete per request. Tell the user to ask for the next one separately.");
  }
  const [{ task, project }, names] = await Promise.all([
    findTask(wanted.task, wanted.project, context),
    loadNames(context.workspaceId),
  ]);
  return addProposal(proposals, { action: "delete", project, task, input: {}, names });
}
