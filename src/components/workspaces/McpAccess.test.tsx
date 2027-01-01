import { beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { McpAccess } from "./McpAccess";
import { apiFetch, ApiError } from "@/lib/client-api";
import { renderWithStore } from "@/test/render";
import type { McpKey } from "@/types/api";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/client-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-api")>()),
  apiFetch: vi.fn(),
}));

const laptop: McpKey = {
  _id: "k1",
  name: "Laptop",
  lastUsedAt: null,
  expiresAt: "2027-04-01T00:00:00.000Z",
  createdAt: "2027-01-01T00:00:00.000Z",
};

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  refresh.mockReset();
});

it("shows a new key once, inside the setup for each app, and hides it when it's deleted", async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce({ key: "flowsync_mcp_secret", mcpKey: laptop });
  renderWithStore(<McpAccess workspaceId="ws1" mcpKeys={[laptop]} />);
  expect(screen.queryByText(/flowsync_mcp_/)).toBeNull();

  await userEvent.type(screen.getByLabelText("Name for the access key"), " Laptop ");
  await userEvent.click(screen.getByRole("button", { name: "Create access key" }));

  const [path, init] = vi.mocked(apiFetch).mock.calls[0]!;
  expect(path).toBe("/api/workspaces/ws1/mcp-keys");
  expect(JSON.parse(init!.body as string)).toEqual({ name: "Laptop", timeZone: expect.any(String) });
  expect(await screen.findByText(/^claude mcp add --scope user .*\/api\/mcp --header "Authorization: Bearer flowsync_mcp_secret"$/)).toBeTruthy();
  expect(refresh).toHaveBeenCalled();

  vi.mocked(apiFetch).mockResolvedValueOnce(undefined);
  await userEvent.click(screen.getByRole("button", { name: "Delete the access key Laptop" }));
  expect(apiFetch).toHaveBeenLastCalledWith("/api/workspaces/ws1/mcp-keys/k1", { method: "DELETE" });
  expect(screen.queryByText(/flowsync_mcp_secret/)).toBeNull();
});

it("shows the API's error", async () => {
  vi.mocked(apiFetch).mockRejectedValueOnce(new ApiError(409, "You already have 10 access keys here."));
  renderWithStore(<McpAccess workspaceId="ws1" mcpKeys={[]} />);
  await userEvent.type(screen.getByLabelText("Name for the access key"), "One more");
  await userEvent.click(screen.getByRole("button", { name: "Create access key" }));
  expect((await screen.findByRole("alert")).textContent).toBe("You already have 10 access keys here.");
});
