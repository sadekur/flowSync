import crypto from "node:crypto";
import { prisma } from "../config/db";
import type { McpKey } from "../generated/prisma/client";
import { ApiError } from "../middleware/errorHandler";
import { isId } from "../utils/ids";
import { hashToken } from "../utils/tokens";
import type { CreateMcpKeyInput } from "../validators/mcp.validators";

// Access keys for AI apps that connect over MCP. One key opens one workspace,
// as the person who made it, for reading only.

/** Makes a leaked key easy to recognise, for people and secret scanners. */
const KEY_PREFIX = "flowsync_mcp_";
const KEY_TTL_DAYS = 90;
const MAX_KEYS = 10;
/** `lastUsedAt` is only a hint for people, so it isn't written on every call. */
const LAST_USED_STEP_MS = 60_000;

export interface McpKeyDto {
  _id: string;
  name: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

function toMcpKeyDto(key: McpKey): McpKeyDto {
  return {
    _id: key.id,
    name: key.name,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    expiresAt: key.expiresAt.toISOString(),
    createdAt: key.createdAt.toISOString(),
  };
}

/** The person's own keys for this workspace, newest first. Nobody sees anyone else's. */
export async function listMcpKeys(workspaceId: string, userId: string): Promise<McpKeyDto[]> {
  const keys = await prisma.mcpKey.findMany({
    where: { workspaceId, userId, expiresAt: { gt: new Date() } },
    orderBy: { id: "desc" },
  });
  return keys.map(toMcpKeyDto);
}

/** `key` is the only time the key itself is ever returned. */
export async function createMcpKey(
  workspaceId: string,
  userId: string,
  { name, timeZone }: CreateMcpKeyInput,
): Promise<{ key: string; mcpKey: McpKeyDto }> {
  await prisma.mcpKey.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  if ((await prisma.mcpKey.count({ where: { workspaceId, userId } })) >= MAX_KEYS) {
    throw new ApiError(409, `You already have ${MAX_KEYS} access keys here. Delete one you don't use.`);
  }

  const key = KEY_PREFIX + crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + KEY_TTL_DAYS * 24 * 60 * 60 * 1000);
  const row = await prisma.mcpKey.create({
    data: { workspaceId, userId, name, timeZone, keyHash: hashToken(key), expiresAt },
  });
  return { key, mcpKey: toMcpKeyDto(row) };
}

export async function deleteMcpKey(workspaceId: string, userId: string, keyId: unknown): Promise<void> {
  const { count } = isId(keyId)
    ? await prisma.mcpKey.deleteMany({ where: { id: keyId, workspaceId, userId } })
    : { count: 0 };
  if (count === 0) throw new ApiError(404, "Access key not found");
}

/** The key's row if it's still good. Removing a member deletes their keys, so a row also proves membership. */
export async function findMcpKey(key: string): Promise<McpKey | null> {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const row = await prisma.mcpKey.findUnique({ where: { keyHash: hashToken(key) } });
  const now = new Date();
  if (!row || row.expiresAt <= now) return null;

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_STEP_MS) {
    // updateMany: no error if the key was deleted a moment ago.
    await prisma.mcpKey.updateMany({ where: { id: row.id }, data: { lastUsedAt: now } });
  }
  return row;
}
