import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { env } from "./env";
import { logger } from "../utils/logger";

// The one database client. It owns a connection pool that opens connections
// on demand, so queries work whether or not connectDB() has finished.
export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: env.DATABASE_URL,
    // pg waits forever by default; fail a request instead of hanging it.
    connectionTimeoutMillis: 5_000,
  }),
  // Never read the hash by accident: login opts in explicitly.
  omit: { user: { passwordHash: true } },
});

/** Throws unless the database answers a query. */
export async function pingDB(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

/** Proves the database is reachable, so a bad DATABASE_URL fails at startup. */
export async function connectDB(): Promise<void> {
  await pingDB();
  logger.info("PostgreSQL connected");
}

export async function disconnectDB(): Promise<void> {
  await prisma.$disconnect();
}
