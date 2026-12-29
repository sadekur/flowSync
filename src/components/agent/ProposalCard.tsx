"use client";

import { useState } from "react";
import { STATUS_LABELS } from "@/components/tasks/TaskStatusSelect";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useAppDispatch } from "@/store/hooks";
import { taskUpserted } from "@/store/tasksSlice";
import type { Task, TaskProposal } from "@/types/api";

// With the weekday, so a wrong "Friday" is easy to spot before approving.
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

type Values = TaskProposal["input"];

function describe(field: keyof Values, values: Values, names: TaskProposal["names"]): string {
  const value = values[field];
  if (!value) return field === "assignee" ? "No one" : "None";
  if (field === "assignee") return names[value] ?? "Unknown member";
  if (field === "dueDate") return dateFormat.format(new Date(value));
  if (field === "status") return STATUS_LABELS[value as Task["status"]];
  return value;
}

const FIELDS: [keyof Values, string][] = [
  ["title", "Title"],
  ["description", "Description"],
  ["assignee", "Assigned to"],
  ["dueDate", "Due"],
  ["status", "Status"],
];

/**
 * A task the agent prepared. It shows everything that will be saved, from the
 * data itself and not the agent's words. Approve sends it to the normal task
 * route, as the user.
 */
export function ProposalCard({
  workspaceId,
  projectId,
  proposal: { task, input, names },
}: {
  workspaceId: string;
  projectId: string;
  proposal: TaskProposal;
}) {
  const dispatch = useAppDispatch();
  const [state, setState] = useState<"waiting" | "saving" | "saved" | "cancelled">("waiting");
  const [error, setError] = useState<string | null>(null);

  async function approve(): Promise<void> {
    setState("saving");
    setError(null);
    const tasksPath = `/api/workspaces/${workspaceId}/projects/${projectId}/tasks`;
    try {
      const saved = await apiFetch<{ task: Task }>(task ? `${tasksPath}/${task._id}` : tasksPath, {
        method: task ? "PATCH" : "POST",
        body: JSON.stringify(input),
      });
      // The matching broadcast is deduped by _id in the reducer.
      dispatch(taskUpserted({ projectId, task: saved.task }));
      setState("saved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save this. Try again.");
      setState("waiting");
    }
  }

  return (
    <div role="group" aria-label={task ? `Change to ${task.title}` : `New task ${input.title}`} className="panel mt-2 px-4 py-3 text-sm">
      <p className="font-medium break-words">{task ? `Change “${task.title}”` : "New task"}</p>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {FIELDS.filter(([field]) => input[field] !== undefined).map(([field, label]) => (
          <div key={field} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="break-words whitespace-pre-wrap">
              {task && (
                <>
                  <del className="text-muted">{describe(field, task, names)}</del>{" "}
                </>
              )}
              {describe(field, input, names)}
            </dd>
          </div>
        ))}
      </dl>
      {state === "saved" && (
        <p className="mt-3 text-green-700 dark:text-green-400">{task ? "Change saved." : "Task created."}</p>
      )}
      {state === "cancelled" && <p className="mt-3 text-muted">Cancelled. Nothing was saved.</p>}
      {(state === "waiting" || state === "saving") && (
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={approve} disabled={state === "saving"} className="btn-primary py-1.5">
            {state === "saving" ? "Saving…" : "Approve"}
          </button>
          <button type="button" onClick={() => setState("cancelled")} disabled={state === "saving"} className="btn py-1.5">
            Cancel
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
