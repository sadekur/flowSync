import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
    expect(oldest).toContain("Created by Decor");
    expect(done).not.toContain("Overdue");
    expect(newest).toContain("Someone who left");
    const assigned = screen
      .getAllByRole<HTMLSelectElement>("combobox", { name: /^Person assigned to/ })
      .map((select) => select.selectedOptions[0]?.textContent);
    expect(assigned).toEqual(["Unknown member", "No one yet", "Gujoc"]);
    expect(screen.getByText(/2 to do, 0 in progress, 1 done/).textContent).toContain("1 overdue");
  });
});

describe("TaskList assigning", () => {
  it("gives a task to someone, then takes it away again", async () => {
    const decor = makeUser("Decor");
    // Like the API, which leaves `assignee` out when there is none.
    const task = makeTask("Hero page");
    renderWithStore(
      <TaskList workspaceId={WORKSPACE_ID} projectId={PROJECT_ID} members={[decor]} initialTasks={[task]} />,
    );
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Person assigned to Hero page" });
    const path = `/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/tasks/${task._id}`;

    vi.mocked(apiFetch).mockResolvedValue({ task: { ...task, assignee: decor._id } });
    await userEvent.selectOptions(select, "Decor");
    expect(apiFetch).toHaveBeenLastCalledWith(path, {
      method: "PATCH",
      body: JSON.stringify({ assignee: decor._id }),
    });
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.value).toBe(decor._id);

    vi.mocked(apiFetch).mockResolvedValue({ task });
    await userEvent.selectOptions(select, "No one yet");
    expect(apiFetch).toHaveBeenLastCalledWith(path, { method: "PATCH", body: JSON.stringify({ assignee: null }) });
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.value).toBe("");
  });
});
