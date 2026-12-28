import { prisma } from "../config/db";
import type { Notification, NotificationType, Project, Task } from "../generated/prisma/client";
import type { ProjectRef } from "./project.service";
import { getWorkspaceMemberIds } from "./workspace.service";
import type { MessageDto } from "./message.service";
import { emitNotification } from "../sockets/emitter";

// The one wire shape for a notification, used by both GET /api/notifications
// and the `notification:new` socket event. Built explicitly so only the
// actor's name (never email etc.) can leak to the recipient.
export interface NotificationDto {
  _id: string;
  type: NotificationType;
  read: boolean;
  actor: { _id: string; name: string } | null;
  workspace: string;
  project: string;
  task?: string;
  message?: string;
  preview: string;
  createdAt: string;
}

const withActor = { actor: { select: { id: true, name: true } } } as const;

function toDto(n: Notification & { actor: { id: string; name: string } }): NotificationDto {
  return {
    _id: n.id,
    type: n.type,
    read: n.read,
    actor: { _id: n.actor.id, name: n.actor.name },
    workspace: n.workspaceId,
    project: n.projectId,
    ...(n.taskId ? { task: n.taskId } : {}),
    ...(n.messageId ? { message: n.messageId } : {}),
    preview: n.preview,
    createdAt: n.createdAt.toISOString(),
  };
}

/** Notifies the assignee that a task was assigned to them. No-op if there is no
 *  assignee or the actor assigned it to themselves. */
export async function notifyTaskAssigned(project: Project, task: Task, actorId: string): Promise<void> {
  await notifyAssignee(project, task, actorId, "task_assigned");
}

/** Notifies the assignee that a task assigned to them changed. A changed
 *  assignee reads as a fresh assignment; otherwise it's an update. */
export async function notifyTaskUpdated(
  project: Project,
  task: Task,
  actorId: string,
  previousAssigneeId: string | null,
): Promise<void> {
  await notifyAssignee(
    project,
    task,
    actorId,
    previousAssigneeId === task.assigneeId ? "task_updated" : "task_assigned",
  );
}

/** Persists one notification and pushes it to the assignee's sockets. */
async function notifyAssignee(project: Project, task: Task, actorId: string, type: NotificationType): Promise<void> {
  if (!task.assigneeId || task.assigneeId === actorId) return;
  const row = await prisma.notification.create({
    data: {
      recipientId: task.assigneeId,
      actorId,
      type,
      workspaceId: project.workspaceId,
      projectId: project.id,
      taskId: task.id,
      preview: task.title,
    },
    include: withActor,
  });
  emitNotification(row.recipientId, toDto(row));
}

/** Notifies every workspace member except the sender that a message was posted. */
export async function notifyNewMessage(project: ProjectRef, message: MessageDto, senderId: string): Promise<void> {
  // Same cached member list the send's membership check just read.
  const members = await getWorkspaceMemberIds(project.workspaceId);
  if (!members) return;

  const recipients = members.filter((member) => member !== senderId);
  if (recipients.length === 0) return;

  const preview = message.text.length > 120 ? `${message.text.slice(0, 120)}…` : message.text;
  const rows = await prisma.notification.createManyAndReturn({
    data: recipients.map((recipientId) => ({
      recipientId,
      actorId: senderId,
      type: "message" as const,
      workspaceId: project.workspaceId,
      projectId: project.id,
      messageId: message._id,
      preview,
    })),
    include: withActor,
  });

  for (const row of rows) emitNotification(row.recipientId, toDto(row));
}

/** The recipient's newest 50 notifications, plus their true unread count. */
export async function listNotifications(
  userId: string,
): Promise<{ notifications: NotificationDto[]; unreadCount: number }> {
  const [rows, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { recipientId: userId },
      orderBy: { id: "desc" },
      take: 50,
      include: withActor,
    }),
    prisma.notification.count({ where: { recipientId: userId, read: false } }),
  ]);

  return { notifications: rows.map(toDto), unreadCount };
}

export async function markAllRead(userId: string): Promise<void> {
  await prisma.notification.updateMany({ where: { recipientId: userId, read: false }, data: { read: true } });
}
