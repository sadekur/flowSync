"use client";

import { useEffect, useMemo } from "react";
import { apiFetch } from "@/lib/client-api";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { selectAllTasks, tasksHydrated, tasksSynced, tasksSyncStarted } from "@/store/tasksSlice";
import { isOverdue, useToday } from "./dueDate";
import { TaskCard } from "./TaskCard";
import type { Task, User } from "@/types/api";

// The live task list for the open project. Seeded from a server-fetched page,
// then kept current by task:* broadcasts (via socketMiddleware) — mutations
// no longer need a router.refresh().
export function TaskList({
  workspaceId,
  projectId,
  members,
  initialTasks,
}: {
  workspaceId: string;
  // The project's id, not its slug — must match `task.project` on incoming events.
  projectId: string;
  members: User[];
  initialTasks: Task[];
}) {
  const dispatch = useAppDispatch();

  // Until the hydrate effect has run, render the server-fetched page directly
  // so the first paint isn't empty.
  const storeReady = useAppSelector((s) => s.tasks.projectId === projectId);
  const storeTasks = useAppSelector(selectAllTasks);
  const tasks = storeReady ? storeTasks : initialTasks;

  const inRoom = useAppSelector((s) => s.socket.joinedProjectId === projectId);

  useEffect(() => {
    dispatch(tasksHydrated({ projectId, tasks: initialTasks }));
  }, [dispatch, projectId, initialTasks]);

  // Catch-up on every (re)join: covers task changes (deletions included) made
  // between the server render and the join, or while this tab was
  // disconnected. Live events only cover time spent in the room.
  useEffect(() => {
    if (!inRoom) return;
    let cancelled = false;

    dispatch(tasksSyncStarted({ projectId }));
    apiFetch<{ tasks: Task[] }>(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`)
      .then((res) => {
        if (!cancelled) dispatch(tasksSynced({ projectId, tasks: res.tasks }));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [inRoom, workspaceId, projectId, dispatch]);

  const today = useToday();
  const names = useMemo(() => new Map(members.map((member) => [member._id, member.name])), [members]);

  const count = (status: Task["status"]) => tasks.filter((task) => task.status === status).length;
  const overdue = tasks.filter((task) => isOverdue(task, today)).length;

  if (tasks.length === 0) {
    return <p className="text-sm text-muted">No tasks yet. Add the first one above.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {count("todo")} to do, {count("in_progress")} in progress, {count("done")} done
        {overdue > 0 && <span className="font-medium text-red-700 dark:text-red-400">, {overdue} overdue</span>}
      </p>
      <ul className="flex flex-col gap-2">
        {tasks.map((task) => (
          <TaskCard
            key={task._id}
            workspaceId={workspaceId}
            projectId={projectId}
            task={task}
            assigneeName={task.assignee && names.get(task.assignee)}
            creatorName={names.get(task.createdBy)}
            today={today}
          />
        ))}
      </ul>
    </div>
  );
}
