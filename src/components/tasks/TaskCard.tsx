"use client";

import { memo } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { formatDueDate, isOverdue } from "./dueDate";
import { TaskStatusSelect } from "./TaskStatusSelect";
import type { Task } from "@/types/api";

// memo: a task update (its own broadcast or another user's) re-renders the
// list, but not every other card.
export const TaskCard = memo(function TaskCard({
  workspaceId,
  projectId,
  task,
  assigneeName,
  creatorName,
  today,
}: {
  workspaceId: string;
  projectId: string;
  task: Task;
  /** Undefined when the person isn't in the member list this page loaded. */
  assigneeName?: string;
  creatorName?: string;
  today: string | null;
}) {
  const overdue = isOverdue(task, today);

  return (
    <li className="panel flex items-start justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className={`font-medium break-words ${task.status === "done" ? "text-muted line-through" : ""}`}>
          {task.title}
        </p>
        {task.description && <p className="mt-0.5 text-sm break-words text-muted">{task.description}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          {task.assignee ? (
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <Avatar id={task.assignee} name={assigneeName ?? "?"} />
              <span>Assigned to {assigneeName ?? "unknown member"}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-5 rounded-full border border-dashed border-muted" />
              Not assigned
            </span>
          )}
          {task.dueDate && (
            <span className={overdue ? "font-medium text-red-700 dark:text-red-400" : ""}>
              {overdue ? "Overdue, was due" : "Due"} {formatDueDate(task.dueDate)}
            </span>
          )}
          {creatorName && <span>Created by {creatorName}</span>}
        </div>
      </div>
      <TaskStatusSelect
        workspaceId={workspaceId}
        projectId={projectId}
        taskId={task._id}
        taskTitle={task.title}
        status={task.status}
      />
    </li>
  );
});
