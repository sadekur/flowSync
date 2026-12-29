"use client";

import { memo } from "react";
import { formatDueDate, isOverdue } from "./dueDate";
import { TaskAssigneeSelect } from "./TaskAssigneeSelect";
import { TaskStatusSelect } from "./TaskStatusSelect";
import type { Task, User } from "@/types/api";

// memo: a task update (its own broadcast or another user's) re-renders the
// list, but not every other card.
export const TaskCard = memo(function TaskCard({
  workspaceId,
  projectId,
  task,
  members,
  today,
}: {
  workspaceId: string;
  projectId: string;
  task: Task;
  members: User[];
  today: string | null;
}) {
  const creatorName = members.find((member) => member._id === task.createdBy)?.name;
  const overdue = isOverdue(task, today);

  return (
    <li className="panel flex items-start justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className={`font-medium break-words ${task.status === "done" ? "text-muted line-through" : ""}`}>
          {task.title}
        </p>
        {task.description && <p className="mt-0.5 text-sm break-words text-muted">{task.description}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          <TaskAssigneeSelect
            workspaceId={workspaceId}
            projectId={projectId}
            taskId={task._id}
            taskTitle={task.title}
            assignee={task.assignee}
            members={members}
          />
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
