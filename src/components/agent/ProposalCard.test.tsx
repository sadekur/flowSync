import { beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProposalCard } from "./ProposalCard";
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
});

const TASKS = `/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/tasks`;
const gujoc = testId();

function show(proposal: TaskProposal) {
  const view = renderWithStore(<ProposalCard workspaceId={WORKSPACE_ID} projectId={PROJECT_ID} proposal={proposal} />);
  view.store.dispatch(tasksHydrated({ projectId: PROJECT_ID, tasks: proposal.task ? [proposal.task] : [] }));
  return view.store;
}
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("shows a new task, and creates it only after Approve", async () => {
  const input = { title: "Fix login", assignee: gujoc, dueDate: "2027-01-01", status: "todo" as const };
  const store = show({ task: null, input, names: { [gujoc]: "gujoc" } });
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
  show({ task, input: { status: "done", assignee: null }, names: { [gujoc]: "gujoc" } });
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
  show({ task: null, input: { title: "Fix login" }, names: {} });
  await click("Cancel");
  expect(screen.getByText("Cancelled. Nothing was saved.")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  expect(apiFetch).not.toHaveBeenCalled();
});

it("explains a failed save and lets the user try again", async () => {
  show({ task: null, input: { title: "Fix login" }, names: {} });
  vi.mocked(apiFetch).mockRejectedValue(new ApiError(400, "Assignee must be a member of the workspace"));
  await click("Approve");
  expect(await screen.findByText("Assignee must be a member of the workspace")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
});
