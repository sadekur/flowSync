import type { Request, Response } from "express";
import { runAgent } from "../agent/loop";
import { ApiError } from "../middleware/errorHandler";
import { isRateLimited } from "../utils/rateLimit";
import { askAgentSchema } from "../validators/agent.validators";

// The whole app shares one free Gemini quota and anyone can sign up, so there is
// a limit per person and one for everybody together.
const USER_LIMIT = 20;
const USER_WINDOW_SECONDS = 60 * 60;
const APP_LIMIT = 200;
const APP_WINDOW_SECONDS = 24 * 60 * 60;

export async function ask(req: Request, res: Response): Promise<void> {
  const { question, history, timeZone } = askAgentSchema.parse(req.body);
  const userId = req.userId as string;

  if (await isRateLimited(`ratelimit:agent:${userId}`, USER_LIMIT, USER_WINDOW_SECONDS)) {
    throw new ApiError(429, "You've asked a lot of questions. Try again in an hour.");
  }
  if (await isRateLimited("ratelimit:agent-app", APP_LIMIT, APP_WINDOW_SECONDS)) {
    throw new ApiError(429, "The AI assistant has reached its limit for today. Try again tomorrow.");
  }

  // en-CA formats dates as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  const context = { workspaceId: req.workspace!.id, projectId: req.project!.id, userId, today };
  res.status(200).json(await runAgent(question, context, history));
}
