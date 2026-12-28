import path from "node:path";
import { config as loadEnv } from "dotenv";
import { defineConfig } from "prisma/config";

// Used by the Prisma CLI only (generate, migrate, studio). The app itself
// connects in backend/src/config/db.ts.
loadEnv({ path: path.resolve(__dirname, ".env"), quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    // Migrations need a direct connection; hosted Postgres often gives the app
    // a pooled one (Neon's Vercel integration sets both of these names).
    // Empty is fine for `prisma generate`, which never connects.
    url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "",
  },
});
