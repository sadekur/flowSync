"use client";

import { Avatar } from "@/components/ui/Avatar";
import { useTaskUpdate, type TaskRef } from "./useTaskUpdate";
import type { User } from "@/types/api";

export function TaskAssigneeSelect({
  taskTitle,
  assignee,
  members,
  ...ref
}: TaskRef & { taskTitle: string; assignee?: string; members: User[] }) {
  // "" is nobody.
  const { value, pending, error, save } = useTaskUpdate(ref, assignee ?? "", "Couldn't change who this is assigned to");
  const person = members.find((member) => member._id === value);

  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      {value ? (
        <Avatar id={value} name={person?.name ?? "?"} />
      ) : (
        <span aria-hidden className="size-5 rounded-full border border-dashed border-muted" />
      )}
      <span>Assigned to</span>
      <select
        value={value}
        onChange={(e) => save(e.target.value, { assignee: e.target.value || null })}
        disabled={pending}
        aria-label={`Person assigned to ${taskTitle}`}
        className={`field max-w-44 px-1.5 py-0.5 ${value ? "font-medium text-foreground" : "text-muted"}`}
      >
        <option value="">No one yet</option>
        {/* Someone who left the workspace, or joined after this page loaded. */}
        {value && !person && (
          <option value={value} disabled>
            Unknown member
          </option>
        )}
        {members.map((member) => (
          <option key={member._id} value={member._id}>
            {member.name}
          </option>
        ))}
      </select>
      {error && <span className="w-full text-xs text-red-600 dark:text-red-400">{error}</span>}
    </span>
  );
}
