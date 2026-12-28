import { Router } from "express";
import { pingDB } from "../config/db";
import { redis } from "../config/redis";
import { asyncHandler } from "../utils/asyncHandler";
import { logger } from "../utils/logger";

export const healthRouter = Router();

async function isUp(name: string, check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
    return true;
  } catch (err) {
    logger.error(`health check failed for ${name}`, err);
    return false;
  }
}

healthRouter.get(
  "/health",
  asyncHandler(async (_req, res) => {
    // Real round trips, not connection flags: on a fresh Vercel instance both
    // clients are still connecting, and these wait for that (Postgres for up
    // to the pool's connection timeout, see config/db.ts).
    const [postgresUp, redisUp] = await Promise.all([
      isUp("postgres", pingDB),
      isUp("redis", () => redis.ping()),
    ]);
    const healthy = postgresUp && redisUp;

    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "degraded",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      postgres: postgresUp ? "connected" : "disconnected",
      redis: redisUp ? "connected" : "disconnected",
    });
  }),
);
