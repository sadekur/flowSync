import type { Request, Response } from "express";
import { countQuestion, todayIn } from "../agent/limits";
import { runAgent } from "../agent/loop";
import { ApiError } from "../middleware/errorHandler";
import { askAgentSchema } from "../validators/agent.validators";

export async function ask(req: Request, res: Response): Promise<void> {
  const { question, history, timeZone } = askAgentSchema.parse(req.body);
  const userId = req.userId as string;

  const refusal = await countQuestion(userId);
  if (refusal) throw new ApiError(429, refusal);

  const context = {
    workspaceId: req.workspace!.id,
    projectId: req.project!.id,
    userId,
    today: todayIn(timeZone),
  };
  res.status(200).json(await runAgent(question, context, history));
}
