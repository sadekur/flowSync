import { ApiError } from "../middleware/errorHandler";
import { createAgentReply, listAgentExchanges, type MessageDto } from "../services/message.service";
import type { ProjectRef } from "../services/project.service";
import { logger } from "../utils/logger";
import { countQuestion, todayIn } from "./limits";
import { runAgent } from "./loop";

// "@agent …" in a project's chat. The answer is posted in the chat for everyone,
// so the agent only gets its reading tools here: an Approve button in front of
// the whole team wouldn't say whose approval it is.

/** Earlier "@agent" messages it remembers: the newest few, and only recent ones. */
const REMEMBERED_EXCHANGES = 5;
const MEMORY_MS = 60 * 60 * 1000;

/** Mirrored in src/lib/agentMention.ts. Not inside a word, so an email address doesn't count. */
export function mentionsAgent(text: string): boolean {
  return /(^|\s)@agent(?![\w.@-]*\w)/i.test(text);
}

/** Answers one "@agent" message. Never throws, and always returns a reply unless saving it failed. */
export async function answerInChat(
  project: ProjectRef,
  message: MessageDto,
  userId: string,
  timeZone: string,
): Promise<MessageDto | null> {
  try {
    const text = await getAnswer(project, message, userId, timeZone);
    return await createAgentReply(project, message, userId, text);
  } catch (err) {
    // E.g. the project was deleted while the agent was thinking.
    logger.error("agent chat reply failed", err);
    return null;
  }
}

async function getAnswer(
  project: ProjectRef,
  message: MessageDto,
  userId: string,
  timeZone: string,
): Promise<string> {
  try {
    const refusal = await countQuestion(userId);
    if (refusal) return refusal;

    const earlier = await listAgentExchanges(project.id, new Date(Date.now() - MEMORY_MS), REMEMBERED_EXCHANGES);
    const context = {
      workspaceId: project.workspaceId,
      projectId: project.id,
      userId,
      today: todayIn(timeZone),
      inChat: true,
    };
    // With names: several people can talk to it in one chat.
    const { answer } = await runAgent(says(message.sender?.name, message.text), context, earlier.map((exchange) => ({
      question: says(exchange.askedBy, exchange.question),
      answer: exchange.answer,
    })));
    return answer;
  } catch (err) {
    if (err instanceof ApiError && err.statusCode === 429) return err.message;
    logger.error("agent chat answer failed", err);
    return "I can't answer right now. Try again in a minute.";
  }
}

const says = (name: string | undefined, text: string): string => `${name ?? "Someone"}: ${text}`;
