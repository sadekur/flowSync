import { beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AskAgent } from "./AskAgent";
import { apiFetch, ApiError } from "@/lib/client-api";
import { PROJECT_ID, WORKSPACE_ID } from "@/test/factories";
import { renderWithStore } from "@/test/render";

vi.mock("@/lib/client-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-api")>()),
  apiFetch: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});

async function ask(question: string) {
  renderWithStore(<AskAgent workspaceId={WORKSPACE_ID} projectId={PROJECT_ID} />);
  await send(question);
}

const box = () => screen.getByLabelText("Question or request for the AI") as HTMLInputElement;

async function send(question: string) {
  await userEvent.type(box(), question);
  await userEvent.click(screen.getByRole("button", { name: "Ask" }));
}

it("shows the answer and the tools behind it", async () => {
  vi.mocked(apiFetch).mockResolvedValue({
    answer: "Nothing is overdue.",
    steps: [{ tool: "list_tasks", input: { overdueOnly: true, status: "todo" } }],
    proposals: [],
  });
  await ask("What's overdue?");

  expect(await screen.findByText("Nothing is overdue.")).toBeTruthy();
  expect(screen.getByText("Tools used: list_tasks (overdueOnly, status: todo)")).toBeTruthy();
  const [path, init] = vi.mocked(apiFetch).mock.calls[0]!;
  expect(path).toBe(`/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/ask`);
  expect(JSON.parse(init!.body as string)).toMatchObject({ question: "What's overdue?" });
});

it("explains a failure that production sends without details", async () => {
  vi.mocked(apiFetch).mockRejectedValue(new ApiError(503, "Internal Server Error"));
  await ask("Hi");
  expect(await screen.findByText("The AI assistant isn't available right now.")).toBeTruthy();
  // The question comes back, to try again.
  expect(box().value).toBe("Hi");
});

it("remembers the conversation and what the user decided, until Start over", async () => {
  const proposal = {
    action: "create" as const,
    project: { _id: PROJECT_ID, name: "Site" },
    task: null,
    input: { title: "Fix login" },
    names: {},
  };
  vi.mocked(apiFetch).mockResolvedValue({ answer: "Please approve.", steps: [], proposals: [proposal] });
  await ask("Create a task");
  await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

  vi.mocked(apiFetch).mockResolvedValue({ answer: "Sure.", steps: [], proposals: [] });
  await send("Make it Monday");
  expect(await screen.findByText("Sure.")).toBeTruthy();
  expect(screen.getByText("Create a task")).toBeTruthy();
  const lastBody = () => JSON.parse(vi.mocked(apiFetch).mock.lastCall![1]!.body as string);
  expect(lastBody().history).toEqual([
    {
      question: "Create a task",
      answer: "Please approve.",
      outcome: 'New task "Fix login" in project "Site": cancelled by the user.',
    },
  ]);

  await userEvent.click(screen.getByRole("button", { name: "Start over" }));
  expect(screen.queryByText("Sure.")).toBeNull();
  await send("Hi");
  await screen.findByText("Sure.");
  expect(lastBody().history).toEqual([]);
});

it("replaces a waiting proposal when the agent corrects it", async () => {
  const answer = (input: { title: string; dueDate?: string }) => ({
    answer: "Please approve.",
    steps: [],
    proposals: [
      { action: "create" as const, project: { _id: PROJECT_ID, name: "Site" }, task: null, input, names: {} },
    ],
  });
  vi.mocked(apiFetch).mockResolvedValue(answer({ title: "Fix login" }));
  await ask("Create a task");
  await screen.findByRole("button", { name: "Approve" });

  vi.mocked(apiFetch).mockResolvedValue(answer({ title: "fix login", dueDate: "2027-01-04" }));
  await send("Due Monday");
  expect(await screen.findByText("Replaced by the newer one below.")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);

  // Something else leaves the waiting one alone.
  vi.mocked(apiFetch).mockResolvedValue(answer({ title: "Write docs" }));
  await send("Another task");
  await screen.findByText("Write docs");
  expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(2);
});
