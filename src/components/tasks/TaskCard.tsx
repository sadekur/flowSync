"use client";

import { memo } from "react";
import { TaskStatusSelect } from "./TaskStatusSelect";
import type { Task } from "@/types/api";

// memo: a task update (its own broadcast or another user's) re-renders the
// list, but not every other card.
export const TaskCard = memo(function TaskCard({
  workspaceId,
  projectId,
  task,
}: {
  workspaceId: string;
  projectId: string;
  task: Task;
}) {
  return (
    <li className="flex items-center justify-between gap-4 rounded-lg border border-black/10 px-4 py-3 dark:border-white/10">
      <div>
        <p className="font-medium">{task.title}</p>
        {task.description && <p className="text-sm text-zinc-600 dark:text-zinc-400">{task.description}</p>}
        {/* A whole day stored as midnight UTC, so no time zone conversion. */}
        {task.dueDate && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Due {task.dueDate.slice(0, 10)}</p>
        )}
      </div>
      <TaskStatusSelect
        workspaceId={workspaceId}
        projectId={projectId}
        taskId={task._id}
        status={task.status}
      />
    </li>
  );
});
