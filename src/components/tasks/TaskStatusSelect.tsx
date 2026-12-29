"use client";

import type { ChangeEvent } from "react";
import { useTaskUpdate, type TaskRef } from "./useTaskUpdate";
import type { TaskStatus } from "@/types/api";

export const STATUS_LABELS: Record<TaskStatus, string> = {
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
  taskTitle,
  status,
  ...ref
}: TaskRef & { taskTitle: string; status: TaskStatus }) {
  const { value, pending, error, save } = useTaskUpdate(ref, status, "Couldn't update status");

  function handleChange(event: ChangeEvent<HTMLSelectElement>): void {
    const next = event.target.value as TaskStatus;
    void save(next, { status: next });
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
