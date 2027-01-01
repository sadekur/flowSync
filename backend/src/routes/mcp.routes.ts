import { Router } from "express";
import * as mcpController from "../controllers/mcp.controller";
import { requireCsrf } from "../middleware/csrf";
import { loadWorkspace, requireWorkspaceMember } from "../middleware/membership";
import { requireAuth } from "../middleware/requireAuth";
import { asyncHandler } from "../utils/asyncHandler";

export const mcpRouter = Router();

mcpRouter.all("/mcp", asyncHandler(mcpController.serve));

// The access keys, managed in our own page by any member, each their own.
const KEYS = "/workspaces/:workspaceId/mcp-keys";
const member = [asyncHandler(loadWorkspace), requireWorkspaceMember];

mcpRouter.get(KEYS, requireAuth, ...member, asyncHandler(mcpController.listKeys));
mcpRouter.post(KEYS, requireAuth, requireCsrf, ...member, asyncHandler(mcpController.createKey));
mcpRouter.delete(`${KEYS}/:keyId`, requireAuth, requireCsrf, ...member, asyncHandler(mcpController.deleteKey));
