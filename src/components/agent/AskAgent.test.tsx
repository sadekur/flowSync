import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AskAgent } from "./AskAgent";
import { apiFetch, ApiError } from "@/lib/client-api";
import { PROJECT_ID, WORKSPACE_ID } from "@/test/factories";

vi.mock("@/lib/client-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-api")>()),
  apiFetch: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});

async function ask(question: string) {
  render(<AskAgent workspaceId={WORKSPACE_ID} projectId={PROJECT_ID} />);
  await userEvent.type(screen.getByLabelText("Question or request about this project"), question);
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
});
