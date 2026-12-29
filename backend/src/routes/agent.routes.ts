import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { requireAuth } from "../middleware/requireAuth";
import { requireCsrf } from "../middleware/csrf";
import { loadProject, loadWorkspace, requireWorkspaceMember } from "../middleware/membership";
import * as agentController from "../controllers/agent.controller";

export const agentRouter = Router();

// The workspace and project are loaded and checked here, before Gemini is
// involved, so the agent can only ever read a workspace its asker belongs to.
agentRouter.post(
  "/workspaces/:workspaceId/projects/:projectId/ask",
  requireAuth,
  requireCsrf,
  asyncHandler(loadWorkspace),
  requireWorkspaceMember,
  asyncHandler(loadProject),
  asyncHandler(agentController.ask),
);
