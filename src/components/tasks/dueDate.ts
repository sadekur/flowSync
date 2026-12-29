import { useSyncExternalStore } from "react";
import type { Task } from "@/types/api";

const noSubscription = () => () => {};
// en-CA formats dates as YYYY-MM-DD.
const localToday = () => new Date().toLocaleDateString("en-CA");

/** The viewer's date, YYYY-MM-DD. Null while server-rendering: the server doesn't know their time zone. */
export function useToday(): string | null {
  return useSyncExternalStore(noSubscription, localToday, () => null);
}

/** The same rule as the AI agent's list_tasks: due before today, and not done. */
export function isOverdue(task: Task, today: string | null): boolean {
  return today !== null && task.status !== "done" && task.dueDate !== undefined && task.dueDate.slice(0, 10) < today;
}

// Due dates are whole days stored as midnight UTC. A fixed locale and zone, so
// the server and the browser print the same text.
const format = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDueDate = (iso: string): string => format.format(new Date(iso));
