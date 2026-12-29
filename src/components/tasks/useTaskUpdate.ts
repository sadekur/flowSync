import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useAppDispatch } from "@/store/hooks";
import { taskUpserted } from "@/store/tasksSlice";
import type { Task } from "@/types/api";

export interface TaskRef {
  workspaceId: string;
  projectId: string;
  taskId: string;
}

/**
 * Saves one field of a task from a control on its card.
 *
 * `value` is what the control should show: the new value while the PATCH is in
 * flight, so the change shows immediately instead of snapping back until the
 * store updates. Once the request settles, the store (REST response +
 * broadcast) is again the single source of truth, including another user's
 * change.
 */
export function useTaskUpdate<T extends string>({ workspaceId, projectId, taskId }: TaskRef, stored: T, failure: string) {
  const dispatch = useAppDispatch();
  const [optimistic, setOptimistic] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(next: T, patch: Record<string, unknown>): Promise<void> {
    setOptimistic(next);
    setError(null);
    try {
      const { task } = await apiFetch<{ task: Task }>(
        `/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      );
      // The same change also arrives as a task:updated broadcast; the store
      // keys by _id, so the duplicate is harmless.
      dispatch(taskUpserted({ projectId, task }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : failure);
    } finally {
      setOptimistic(null);
    }
  }

  return { value: optimistic ?? stored, pending: optimistic !== null, error, save };
}
