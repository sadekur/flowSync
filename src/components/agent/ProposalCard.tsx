"use client";

import { useState } from "react";
import { STATUS_LABELS } from "@/components/tasks/TaskStatusSelect";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useAppDispatch } from "@/store/hooks";
import { taskRemoved, taskUpserted } from "@/store/tasksSlice";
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

export type Decision = "done" | "cancelled";
/** `replaced`: the agent proposed the same thing again, corrected. */
export type Outcome = Decision | "replaced";

const OUTCOME_TEXT = {
  done: "approved and saved",
  cancelled: "cancelled by the user",
  replaced: "replaced by a newer proposal",
  waiting: "not approved yet",
};

/** Two proposals with the same key are about the same task, so only the newer one should be approvable. */
export function proposalKey({ action, project, task, input }: TaskProposal): string {
  return `${action} ${project._id} ${task?._id ?? input.title?.toLowerCase()}`;
}

/** One line for the agent's memory: what it proposed and what the user decided. */
export function summarizeProposal({ action, project, task, input, names }: TaskProposal, outcome?: Outcome): string {
  const what = {
    create: `New task "${input.title}"`,
    change: `Change to "${task?.title}"`,
    delete: `Delete of "${task?.title}"`,
  }[action];
  const values = FIELDS.filter(([field]) => input[field] !== undefined && !(action === "create" && field === "title"))
    .map(([field, label]) => `${label}: ${describe(field, input, names).slice(0, 200)}`)
    .join(", ");
  return `${what} in project "${project.name}"${values && ` (${values})`}: ${OUTCOME_TEXT[outcome ?? "waiting"]}.`;
}

/**
 * Something the agent prepared: a new task, a change or a delete. The card shows
 * everything that will happen, from the data itself and not the agent's words.
 * Approving sends it to the normal task route, as the user.
 */
export function ProposalCard({
  workspaceId,
  openProjectId,
  proposal,
  replaced = false,
  onDecision,
}: {
  workspaceId: string;
  openProjectId: string;
  proposal: TaskProposal;
  replaced?: boolean;
  onDecision: (decision: Decision) => void;
}) {
  const { action, project, task, input, names } = proposal;
  const dispatch = useAppDispatch();
  const [ownState, setState] = useState<"waiting" | "saving" | Decision>("waiting");
  const [error, setError] = useState<string | null>(null);
  // Not while saving: that request is already on its way.
  const state = replaced && ownState === "waiting" ? "replaced" : ownState;
  const deleting = action === "delete";

  async function send(): Promise<void> {
    const tasksPath = `/api/workspaces/${workspaceId}/projects/${project._id}/tasks`;
    // The store ignores tasks of a project that isn't open, and the matching
    // broadcast is deduped by _id.
    if (task && deleting) {
      await apiFetch(`${tasksPath}/${task._id}`, { method: "DELETE" });
      dispatch(taskRemoved({ projectId: project._id, taskId: task._id }));
      return;
    }
    const saved = await apiFetch<{ task: Task }>(task ? `${tasksPath}/${task._id}` : tasksPath, {
      method: task ? "PATCH" : "POST",
      body: JSON.stringify(input),
    });
    dispatch(taskUpserted({ projectId: project._id, task: saved.task }));
  }

  function decide(decision: Decision): void {
    setState(decision);
    onDecision(decision);
  }

  async function approve(): Promise<void> {
    setState("saving");
    setError(null);
    try {
      await send();
      decide("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save this. Try again.");
      setState("waiting");
    }
  }

  const heading = { create: "New task", change: `Change “${task?.title}”`, delete: `Delete “${task?.title}”?` }[action];
  // A delete shows the task as it is.
  const shown: Values = deleting && task ? task : input;
  const fields = FIELDS.filter(([field]) => shown[field] !== undefined && !(deleting && field === "title"));

  return (
    <div
      role="group"
      aria-label={action === "create" ? `New task ${input.title}` : heading}
      className={`panel px-4 py-3 text-sm ${deleting ? "border-red-400 dark:border-red-700" : ""}`}
    >
      <p className="font-medium break-words">{heading}</p>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {project._id !== openProjectId && (
          <>
            <dt className="text-muted">Project</dt>
            <dd className="font-medium break-words">{project.name}</dd>
          </>
        )}
        {fields.map(([field, label]) => (
          <div key={field} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="break-words whitespace-pre-wrap">
              {action === "change" && task && (
                <>
                  <del className="text-muted">{describe(field, task, names)}</del>{" "}
                </>
              )}
              {describe(field, shown, names)}
            </dd>
          </div>
        ))}
      </dl>
      {deleting && (state === "waiting" || state === "saving") && (
        <p className="mt-2 text-red-700 dark:text-red-400">This can’t be undone.</p>
      )}
      {state === "done" && (
        <p className="mt-3 text-green-700 dark:text-green-400">
          {{ create: "Task created.", change: "Change saved.", delete: "Task deleted." }[action]}
        </p>
      )}
      {state === "cancelled" && (
        <p className="mt-3 text-muted">Cancelled. Nothing was {deleting ? "deleted" : "saved"}.</p>
      )}
      {state === "replaced" && <p className="mt-3 text-muted">Replaced by the newer one below.</p>}
      {(state === "waiting" || state === "saving") && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={approve}
            disabled={state === "saving"}
            className={`btn-primary py-1.5 ${deleting ? "border-red-700 bg-red-700 text-white" : ""}`}
          >
            {deleting ? (state === "saving" ? "Deleting…" : "Delete") : state === "saving" ? "Saving…" : "Approve"}
          </button>
          <button type="button" onClick={() => decide("cancelled")} disabled={state === "saving"} className="btn py-1.5">
            Cancel
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
