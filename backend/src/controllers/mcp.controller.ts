import { toNodeHandler } from "@modelcontextprotocol/node";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { Request, Response } from "express";
import { todayIn } from "../agent/limits";
import type { AgentContext } from "../agent/tools";
import { mcpHandler } from "../mcp/server";
import { ApiError } from "../middleware/errorHandler";
import * as mcpKeyService from "../services/mcpKey.service";
import { isRateLimited } from "../utils/rateLimit";
import { createMcpKeySchema } from "../validators/mcp.validators";

export async function listKeys(req: Request, res: Response): Promise<void> {
  res.status(200).json({ mcpKeys: await mcpKeyService.listMcpKeys(req.workspace!.id, req.userId as string) });
}

export async function createKey(req: Request, res: Response): Promise<void> {
  const input = createMcpKeySchema.parse(req.body);
  const created = await mcpKeyService.createMcpKey(req.workspace!.id, req.userId as string, input);
  res.status(201).set("Cache-Control", "no-store").json(created);
}

export async function deleteKey(req: Request, res: Response): Promise<void> {
  await mcpKeyService.deleteMcpKey(req.workspace!.id, req.userId as string, req.params.keyId);
  res.status(204).end();
}

const REQUEST_LIMIT = 120;
const REQUEST_WINDOW_SECONDS = 60;

const handleMcp = toNodeHandler(mcpHandler);

/** The MCP endpoint. Opened by an access key only, never by the login cookies, so it needs no CSRF check. */
export async function serve(req: Request, res: Response): Promise<void> {
  const key = /^Bearer (\S+)$/i.exec(req.get("authorization") ?? "")?.[1];
  const mcpKey = key ? await mcpKeyService.findMcpKey(key) : null;
  if (!key || !mcpKey) {
    res.set("WWW-Authenticate", 'Bearer realm="flowsync"');
    throw new ApiError(401, "Invalid or expired access key. Make one on the workspace page in FlowSync.");
  }
  const { userId, workspaceId, timeZone } = mcpKey;
  if (await isRateLimited(`ratelimit:mcp:${userId}`, REQUEST_LIMIT, REQUEST_WINDOW_SECONDS)) {
    throw new ApiError(429, "Too many requests. Try again in a minute.");
  }

  // `inChat` also switches the propose_* tools off inside runTool().
  const context: AgentContext = { workspaceId, projectId: null, userId, today: todayIn(timeZone), inChat: true };
  const auth: AuthInfo = { token: key, clientId: mcpKey.id, scopes: [], extra: { context } };
  await handleMcp(Object.assign(req, { auth }), res, req.body);
}
