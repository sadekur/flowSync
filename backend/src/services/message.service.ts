import { prisma } from "../config/db";
import type { Message } from "../generated/prisma/client";
import type { ProjectRef } from "./project.service";
import type { ListMessagesQuery } from "../validators/message.validators";

// The one wire shape for a message, used by both the REST history endpoint
// and the `message:new` socket event. Built explicitly so no other sender
// field (e.g. email) ever leaks into a broadcast.
export interface MessageDto {
  _id: string;
  project: string;
  sender: { _id: string; name: string } | null;
  text: string;
  createdAt: string;
}

const withSender = { sender: { select: { id: true, name: true } } } as const;

function toDto(m: Message & { sender: { id: string; name: string } }): MessageDto {
  return {
    _id: m.id,
    project: m.projectId,
    sender: { _id: m.sender.id, name: m.sender.name },
    text: m.text,
    createdAt: m.createdAt.toISOString(),
  };
}

export async function createMessage(project: ProjectRef, senderId: string, text: string): Promise<MessageDto> {
  const message = await prisma.message.create({
    data: { projectId: project.id, workspaceId: project.workspaceId, senderId, text },
    include: withSender,
  });
  return toDto(message);
}

/**
 * One page of a project's messages, always returned oldest-first.
 * - no cursor / `before`: the newest `limit` messages (older than `before`)
 * - `after`: the oldest `limit` messages newer than `after`
 * `hasMore` says whether another page exists in the direction being read.
 */
export async function listMessages(
  projectId: string,
  query: ListMessagesQuery,
): Promise<{ messages: MessageDto[]; hasMore: boolean }> {
  const { before, after, limit } = query;

  // Ids are time-ordered, so they double as the paging cursor. Fetch one
  // extra row to learn whether there's another page.
  const rows = await prisma.message.findMany({
    where: { projectId, id: { lt: before, gt: after } },
    orderBy: { id: after ? "asc" : "desc" },
    take: limit + 1,
    include: withSender,
  });

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  if (!after) page.reverse();

  return { messages: page.map(toDto), hasMore };
}
