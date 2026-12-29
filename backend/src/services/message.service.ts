import { prisma } from "../config/db";
import type { Message } from "../generated/prisma/client";
import type { ProjectRef } from "./project.service";
import type { ListMessagesQuery } from "../validators/message.validators";

// Matches the column's length in prisma/schema.prisma.
const MESSAGE_MAX_LENGTH = 2000;

// The one wire shape for a message, used by both the REST history endpoint
// and the `message:new` socket event. Built explicitly so no other sender
// field (e.g. email) ever leaks into a broadcast.
export interface MessageDto {
  _id: string;
  project: string;
  /** null for the AI's own messages. */
  sender: { _id: string; name: string } | null;
  text: string;
  createdAt: string;
  /** Only on the AI's messages: the "@agent" message it answers, and who wrote that. */
  agentReplyTo?: { _id: string; name: string };
}

const withSender = { sender: { select: { id: true, name: true } } } as const;

function toDto(m: Message & { sender: { id: string; name: string } }): MessageDto {
  return {
    _id: m.id,
    project: m.projectId,
    sender: m.agentReplyToId ? null : { _id: m.sender.id, name: m.sender.name },
    text: m.text,
    createdAt: m.createdAt.toISOString(),
    ...(m.agentReplyToId ? { agentReplyTo: { _id: m.agentReplyToId, name: m.sender.name } } : {}),
  };
}

export async function createMessage(project: ProjectRef, senderId: string, text: string): Promise<MessageDto> {
  const message = await prisma.message.create({
    data: { projectId: project.id, workspaceId: project.workspaceId, senderId, text },
    include: withSender,
  });
  return toDto(message);
}

/** The AI's answer to `question`, asked by `askerId`. */
export async function createAgentReply(
  project: ProjectRef,
  question: MessageDto,
  askerId: string,
  text: string,
): Promise<MessageDto> {
  const message = await prisma.message.create({
    data: {
      projectId: project.id,
      workspaceId: project.workspaceId,
      senderId: askerId,
      agentReplyToId: question._id,
      text: text.slice(0, MESSAGE_MAX_LENGTH),
    },
    include: withSender,
  });
  return toDto(message);
}

/** The newest `limit` "@agent" questions and answers since `since`, oldest first. */
export async function listAgentExchanges(
  projectId: string,
  since: Date,
  limit: number,
): Promise<{ askedBy: string; question: string; answer: string }[]> {
  const replies = await prisma.message.findMany({
    where: { projectId, agentReplyToId: { not: null }, createdAt: { gte: since } },
    orderBy: { id: "desc" },
    take: limit,
    select: { text: true, sender: { select: { name: true } }, agentReplyTo: { select: { text: true } } },
  });
  return replies
    .reverse()
    .map(({ text, sender, agentReplyTo }) => ({ askedBy: sender.name, question: agentReplyTo!.text, answer: text }));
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
