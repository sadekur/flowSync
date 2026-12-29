import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import { TaskList } from "./TaskList";
import { apiFetch } from "@/lib/client-api";
import { connected, disconnected, roomJoined } from "@/store/socketSlice";
import { makeTask, makeUser, PROJECT_ID, WORKSPACE_ID } from "@/test/factories";
import { renderWithStore } from "@/test/render";

vi.mock("@/lib/client-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-api")>()),
  apiFetch: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});

describe("TaskList catch-up", () => {
  it("removes a task deleted while disconnected once the room is re-joined", async () => {
    const kept = makeTask("Kept");
    const gone = makeTask("Deleted elsewhere");
    vi.mocked(apiFetch).mockResolvedValue({ tasks: [kept, gone] });

    const { store } = renderWithStore(
      <TaskList workspaceId={WORKSPACE_ID} projectId={PROJECT_ID} members={[]} initialTasks={[kept, gone]} />,
    );
    act(() => {
      store.dispatch(connected());
      store.dispatch(roomJoined({ projectId: PROJECT_ID, onlineUserIds: [] }));
    });
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    expect(apiFetch).toHaveBeenCalledWith(`/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/tasks`);

    // Offline: someone deletes a task, and this tab misses the task:deleted.
    act(() => {
      store.dispatch(disconnected({ willReconnect: true }));
    });
    vi.mocked(apiFetch).mockResolvedValue({ tasks: [kept] });
    act(() => {
      store.dispatch(connected());
      store.dispatch(roomJoined({ projectId: PROJECT_ID, onlineUserIds: [] }));
    });

    await waitFor(() => expect(screen.queryByText("Deleted elsewhere")).toBeNull());
    expect(screen.getByText("Kept")).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });
});

describe("TaskList people and dates", () => {
  it("shows who each task is for, who created it, and what is overdue", () => {
    const decor = makeUser("Decor");
    const gujoc = makeUser("Gujoc");
    const past = "2020-01-02T00:00:00.000Z";
    renderWithStore(
      <TaskList
        workspaceId={WORKSPACE_ID}
        projectId={PROJECT_ID}
        members={[decor, gujoc]}
        initialTasks={[
          makeTask("Late", { assignee: gujoc._id, createdBy: decor._id, dueDate: past }),
          makeTask("Late but done", { status: "done", dueDate: past }),
          makeTask("Someone who left", { assignee: "gone" }),
        ]}
      />,
    );
    const [newest, done, oldest] = screen.getAllByRole("listitem").map((li) => li.textContent);
    // Newest first, so the order is reversed.
    expect(oldest).toContain("Overdue, was due 2 Jan 2020");
    expect(oldest).toContain("Assigned to Gujoc");
    expect(oldest).toContain("Created by Decor");
    expect(done).toContain("Not assigned");
    expect(done).not.toContain("Overdue");
    expect(newest).toContain("Assigned to unknown member");
    expect(screen.getByText(/2 to do, 0 in progress, 1 done/).textContent).toContain("1 overdue");
  });
});
