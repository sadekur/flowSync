"use client";

import { useState, type ChangeEvent } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useAppDispatch } from "@/store/hooks";
import { taskUpserted } from "@/store/tasksSlice";
import type { Task, TaskStatus } from "@/types/api";

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
};

const STATUS_COLORS: Record<TaskStatus, string> = {
  todo: "bg-background",
  in_progress: "border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100",
  done: "border-green-300 bg-green-100 text-green-950 dark:border-green-700 dark:bg-green-950 dark:text-green-100",
};

export function TaskStatusSelect({
  workspaceId,
  projectId,
  taskId,
  taskTitle,
  status,
}: {
  workspaceId: string;
  projectId: string;
  taskId: string;
  taskTitle: string;
  status: TaskStatus;
}) {
  const dispatch = useAppDispatch();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Optimistic value while the PATCH is in flight, so the change shows
  // immediately instead of snapping back until the store updates. Once the
  // request settles it's cleared, and the store (REST response + broadcast)
  // is again the single source of truth — including another user's change.
  const [optimistic, setOptimistic] = useState<TaskStatus | null>(null);
  const value = optimistic ?? status;

  async function handleChange(event: ChangeEvent<HTMLSelectElement>): Promise<void> {
    const next = event.target.value as TaskStatus;
    setOptimistic(next);
    setError(null);
    setPending(true);

    try {
      const { task } = await apiFetch<{ task: Task }>(
        `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
      );
      // The same change also arrives as a task:updated broadcast; upserting by
      // _id makes the duplicate harmless.
      dispatch(taskUpserted({ projectId, task }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't update status");
    } finally {
      setOptimistic(null);
      setPending(false);
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <select
        value={value}
        onChange={handleChange}
        disabled={pending}
        aria-label={`Status of ${taskTitle}`}
        className={`rounded-md border border-line px-2 py-1 text-sm ${STATUS_COLORS[value]}`}
      >
        {Object.entries(STATUS_LABELS).map(([optionValue, label]) => (
          <option key={optionValue} value={optionValue} className="bg-surface text-foreground">
            {label}
          </option>
        ))}
      </select>
      {error && <span className="text-xs text-red-600 dark:text-red-400">{error}</span>}
    </div>
  );
}
