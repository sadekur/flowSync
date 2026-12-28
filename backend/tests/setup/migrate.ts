import { execFileSync } from "node:child_process";
import { testDatabaseUrl } from "./database";

// Runs once before the backend tests: brings the test database up to date
// with the real migrations, so they're tested too.
export default function setup(): void {
  const url = testDatabaseUrl();
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    // Both set, so prisma.config.ts can't pick up .env's database instead.
    env: { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url },
    stdio: ["ignore", "ignore", "inherit"],
    shell: process.platform === "win32",
  });
}
