"use client";

import { useState, type FormEvent } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useAppDispatch } from "@/store/hooks";
import { taskUpserted } from "@/store/tasksSlice";
import type { Task, User } from "@/types/api";

export function CreateTaskForm({
  workspaceId,
  projectId,
  members,
}: {
  workspaceId: string;
  projectId: string;
  members: User[];
}) {
  const dispatch = useAppDispatch();
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setPending(true);

    try {
      const { task } = await apiFetch<{ task: Task }>(
        `/api/workspaces/${workspaceId}/projects/${projectId}/tasks`,
        { method: "POST", body: JSON.stringify({ title, assignee: assignee || undefined, dueDate: dueDate || undefined }) },
      );
      // Show it straight away; the matching task:created broadcast is deduped
      // by _id in the reducer.
      dispatch(taskUpserted({ projectId, task }));
      setTitle("");
      setAssignee("");
      setDueDate("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="panel flex flex-col gap-3 p-4">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="New task title"
        aria-label="New task title"
        required
        className="field"
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-sm text-muted">
          Assign to
          <select
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            className="field max-w-44 py-1.5 text-foreground"
          >
            <option value="">No one yet</option>
            {members.map((member) => (
              <option key={member._id} value={member._id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-muted">
          Due
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="field py-1.5 text-foreground"
          />
        </label>
        <button type="submit" disabled={pending} className="btn-primary ml-auto py-1.5">
          Add task
        </button>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </form>
  );
}
