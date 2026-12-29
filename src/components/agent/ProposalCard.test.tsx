import { beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProposalCard, summarizeProposal } from "./ProposalCard";
import { apiFetch, ApiError } from "@/lib/client-api";
import { selectAllTasks, tasksHydrated } from "@/store/tasksSlice";
import { makeTask, PROJECT_ID, testId, WORKSPACE_ID } from "@/test/factories";
import { renderWithStore } from "@/test/render";
import type { TaskProposal } from "@/types/api";

vi.mock("@/lib/client-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-api")>()),
  apiFetch: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  onDecision.mockReset();
});

const TASKS = `/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/tasks`;
const gujoc = testId();

const project = { _id: PROJECT_ID, name: "Open project" };
const onDecision = vi.fn();

function show(proposal: TaskProposal) {
  const view = renderWithStore(
    <ProposalCard
      workspaceId={WORKSPACE_ID}
      openProjectId={PROJECT_ID}
      proposal={proposal}
      onDecision={onDecision}
    />,
  );
  view.store.dispatch(tasksHydrated({ projectId: PROJECT_ID, tasks: proposal.task ? [proposal.task] : [] }));
  return view.store;
}
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("shows a new task, and creates it only after Approve", async () => {
  const input = { title: "Fix login", assignee: gujoc, dueDate: "2027-01-01", status: "todo" as const };
  const store = show({ action: "create", project, task: null, input, names: { [gujoc]: "gujoc" } });
  for (const text of ["Fix login", "gujoc", "Fri, 1 Jan 2027", "To do"]) expect(screen.getByText(text)).toBeTruthy();
  expect(apiFetch).not.toHaveBeenCalled();

  const saved = makeTask("Fix login");
  vi.mocked(apiFetch).mockResolvedValue({ task: saved });
  await click("Approve");

  expect(await screen.findByText("Task created.")).toBeTruthy();
  expect(apiFetch).toHaveBeenCalledExactlyOnceWith(TASKS, { method: "POST", body: JSON.stringify(input) });
  expect(selectAllTasks(store.getState())).toEqual([saved]);
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows old and new values of a change, and PATCHes only the change", async () => {
  const task = makeTask("Fix login", { assignee: gujoc });
  show({ action: "change", project, task, input: { status: "done", assignee: null }, names: { [gujoc]: "gujoc" } });
  expect(screen.getByText("gujoc").tagName).toBe("DEL");
  expect(screen.getByText("No one")).toBeTruthy();
  expect(screen.getByText("To do").tagName).toBe("DEL");

  vi.mocked(apiFetch).mockResolvedValue({ task: { ...task, status: "done" } });
  await click("Approve");

  expect(await screen.findByText("Change saved.")).toBeTruthy();
  expect(apiFetch).toHaveBeenCalledExactlyOnceWith(`${TASKS}/${task._id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "done", assignee: null }),
  });
});

it("saves nothing after Cancel", async () => {
  show({ action: "create", project, task: null, input: { title: "Fix login" }, names: {} });
  await click("Cancel");
  expect(screen.getByText("Cancelled. Nothing was saved.")).toBeTruthy();
  expect(onDecision).toHaveBeenCalledExactlyOnceWith("cancelled");
  expect(screen.queryByRole("button")).toBeNull();
  expect(apiFetch).not.toHaveBeenCalled();
});

it("explains a failed save and lets the user try again", async () => {
  show({ action: "create", project, task: null, input: { title: "Fix login" }, names: {} });
  vi.mocked(apiFetch).mockRejectedValue(new ApiError(400, "Assignee must be a member of the workspace"));
  await click("Approve");
  expect(await screen.findByText("Assignee must be a member of the workspace")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
});

it("deletes only after Delete, and shows what goes", async () => {
  const task = makeTask("Old task", { assignee: gujoc });
  const store = show({ action: "delete", project, task, input: {}, names: { [gujoc]: "gujoc" } });
  for (const text of ["Delete “Old task”?", "gujoc", "This can’t be undone."]) expect(screen.getByText(text)).toBeTruthy();
  expect(apiFetch).not.toHaveBeenCalled();

  vi.mocked(apiFetch).mockResolvedValue(undefined);
  await click("Delete");

  expect(await screen.findByText("Task deleted.")).toBeTruthy();
  expect(apiFetch).toHaveBeenCalledExactlyOnceWith(`${TASKS}/${task._id}`, { method: "DELETE" });
  expect(onDecision).toHaveBeenCalledExactlyOnceWith("done");
  expect(selectAllTasks(store.getState())).toEqual([]);
});

it("names another project and saves there, not in the open one", async () => {
  const other = { _id: testId(), name: "Marketing site" };
  const store = show({ action: "create", project: other, task: null, input: { title: "Blog" }, names: {} });
  expect(screen.getByText("Marketing site")).toBeTruthy();
  vi.mocked(apiFetch).mockResolvedValue({ task: makeTask("Blog", { project: other._id }) });
  await click("Approve");
  await screen.findByText("Task created.");
  expect(vi.mocked(apiFetch).mock.calls[0]![0]).toBe(`/api/workspaces/${WORKSPACE_ID}/projects/${other._id}/tasks`);
  expect(selectAllTasks(store.getState())).toEqual([]);
});

it("sums a proposal up for the agent's memory", () => {
  const input = { title: "Fix login", assignee: gujoc, dueDate: "2027-01-01" };
  const proposal: TaskProposal = { action: "create", project, task: null, input, names: { [gujoc]: "gujoc" } };
  expect(summarizeProposal(proposal, "done")).toBe(
    'New task "Fix login" in project "Open project" (Assigned to: gujoc, Due: Fri, 1 Jan 2027): approved and saved.',
  );
  expect(summarizeProposal(proposal)).toMatch(/not approved yet\.$/);
});
