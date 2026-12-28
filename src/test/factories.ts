import type { Message, Notification, Task, User } from "@/types/api";

// UUIDv7-shaped ids that sort in creation order (the slices order by _id).
let counter = 0;
export function testId(): string {
  counter += 1;
  return `01900000-0000-7000-8000-${counter.toString(16).padStart(12, "0")}`;
}

export const PROJECT_ID = "01900000-0000-7000-a000-00000000000a";
export const WORKSPACE_ID = "01900000-0000-7000-a000-00000000000b";

export function makeUser(name: string, overrides: Partial<User> = {}): User {
  return {
    _id: testId(),
    name,
    email: `${name.toLowerCase()}@example.com`,
    tokenVersion: 0,
    emailVerifiedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeMessage(sender: { _id: string; name: string } | null, text: string, overrides: Partial<Message> = {}): Message {
  return {
    _id: testId(),
    project: PROJECT_ID,
    sender,
    text,
    createdAt: "2026-01-01T12:00:00.000Z",
    ...overrides,
  };
}

export function makeTask(title: string, overrides: Partial<Task> = {}): Task {
  return {
    _id: testId(),
    project: PROJECT_ID,
    workspace: WORKSPACE_ID,
    title,
    status: "todo",
    createdBy: "cccccccccccccccccccccccc",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeNotification(preview: string, overrides: Partial<Notification> = {}): Notification {
  return {
    _id: testId(),
    type: "task_assigned",
    read: false,
    actor: { _id: "dddddddddddddddddddddddd", name: "Dana" },
    workspace: WORKSPACE_ID,
    project: PROJECT_ID,
    preview,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}
