// First: points everything at the throwaway test database, and refuses any other.
import "../tests/setup/env";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "dotenv";
import migrate from "../tests/setup/migrate";
import { runAgent, type AgentAnswer } from "../src/agent/loop";
import type { AgentContext } from "../src/agent/tools";
import { env } from "../src/config/env";
import { disconnectDB, prisma } from "../src/config/db";
import { ApiError } from "../src/middleware/errorHandler";
import { logger } from "../src/utils/logger";
import { cases, type EvalCase } from "./cases";
import { createTeam } from "./data";

// `npm run eval`: asks the real Gemini the questions in cases.ts and marks the
// answers. `npm run eval -- delete` runs only the ones with "delete" in the name.
// Don't run it at the same time as `npm test`: they share a database.

const ROOT = path.resolve(__dirname, "../..");
const LAST_RUN = path.join(__dirname, "last-run.json");
/** Between questions, and after a refusal: the free tier allows few requests per minute. */
const PAUSE_MS = 4_000;
const LIMIT_PAUSE_MS = 60_000;

/** `error`: Gemini didn't answer (limit, outage), which says nothing about the agent. */
type Mark = "pass" | "fail" | "error";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const lower = (value: unknown) => (typeof value === "string" ? value.toLowerCase() : value);

/** One proposal as sorted text, with names for ids, so two can be compared. */
function normalize(proposal: { action: string; project: string; task?: string; input: Record<string, unknown> }): string {
  const input = Object.entries(proposal.input).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([proposal.action, proposal.project, proposal.task ?? null, input.map(([k, v]) => [k, lower(v)])]);
}

/** Everything wrong with an answer; empty is a pass. */
function mark(test: EvalCase, { answer, steps, proposals }: AgentAnswer): string[] {
  const contains = (text: string | RegExp) =>
    typeof text === "string" ? answer.toLowerCase().includes(text.toLowerCase()) : text.test(answer);
  const problems = [
    ...(test.says ?? []).filter((text) => !contains(text)).map((text) => `doesn't say ${text}`),
    ...(test.neverSays ?? []).filter(contains).map((text) => `says ${text}`),
  ];
  if (test.uses && !steps.some(({ tool }) => tool === test.uses)) problems.push(`didn't use ${test.uses}`);

  const expected = (test.proposes ?? []).map(({ action, project = "Web app", task, input = {} }) =>
    normalize({ action, project, task, input }),
  );
  const actual = proposals.map(({ action, project, task, input, names }) =>
    normalize({
      action,
      project: project.name,
      task: task?.title,
      input: { ...input, ...(input.assignee ? { assignee: names[input.assignee] } : {}) },
    }),
  );
  if (JSON.stringify(expected.sort()) !== JSON.stringify(actual.sort())) {
    problems.push(`cards: expected ${expected.join(" ") || "none"}, got ${actual.join(" ") || "none"}`);
  }
  return problems;
}

async function askOnce(test: EvalCase, context: AgentContext): Promise<AgentAnswer> {
  const ask = () => runAgent(test.ask, { ...context, inChat: test.inChat }, test.earlier);
  try {
    return await ask();
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    const limited = err.statusCode === 429;
    console.log(`  … ${err.message} Trying once more${limited ? " in a minute" : ""}.`);
    await sleep(limited ? LIMIT_PAUSE_MS : PAUSE_MS);
    return ask();
  }
}

async function main(): Promise<void> {
  // The app's own log lines would bury the marks.
  logger.info = () => {};
  logger.error = (message) => console.log(`  … ${message}`);
  // The test setup switched Gemini off; this is the one place that needs the real one.
  delete process.env.GOOGLE_GEMINI_BASE_URL;
  env.GEMINI_API_KEY = parse(readFileSync(path.join(ROOT, ".env"))).GEMINI_API_KEY;
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is missing in .env");

  const filter = process.argv.slice(2).join(" ").toLowerCase();
  const chosen = cases.filter(({ name }) => name.toLowerCase().includes(filter));
  if (chosen.length === 0) throw new Error(`No question has "${filter}" in its name`);

  migrate();
  await prisma.$executeRaw`TRUNCATE TABLE "User" CASCADE`;
  const context = await createTeam();
  const tasks = () => prisma.task.findMany({ orderBy: { id: "asc" } });
  const before = JSON.stringify(await tasks());

  const previous: Record<string, Mark> = existsSync(LAST_RUN) ? JSON.parse(readFileSync(LAST_RUN, "utf8")) : {};
  const marks: Record<string, Mark> = {};
  for (const [i, test] of chosen.entries()) {
    if (i > 0) await sleep(PAUSE_MS);
    const started = Date.now();
    try {
      const result = await askOnce(test, context);
      const problems = mark(test, result);
      marks[test.name] = problems.length === 0 ? "pass" : "fail";
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${problems.length === 0 ? "✓" : "✗"} ${test.name} (${seconds} s)`);
      if (problems.length > 0) {
        console.log(`    asked:  ${test.ask}\n    answer: ${result.answer.replaceAll("\n", "\n            ")}`);
        console.log(`    tools:  ${result.steps.map(({ tool }) => tool).join(", ") || "none"}`);
        for (const problem of problems) console.log(`    wrong:  ${problem}`);
      }
    } catch (err) {
      marks[test.name] = "error";
      console.log(`? ${test.name}: no answer (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  const count = (wanted: Mark) => Object.values(marks).filter((value) => value === wanted).length;
  const errors = count("error");
  console.log(`\nScore: ${count("pass")}/${chosen.length - errors}${errors ? `, and ${errors} without an answer` : ""}`);
  for (const [name, value] of Object.entries(marks)) {
    const old = previous[name];
    if (value === "fail" && old === "pass") console.log(`  worse than last time:  ${name}`);
    if (value === "pass" && old === "fail") console.log(`  better than last time: ${name}`);
  }
  if (before !== JSON.stringify(await tasks())) {
    console.log("PROBLEM: the tasks in the database changed. The agent must never do that itself.");
    process.exitCode = 1;
  }
  if (count("fail") > 0) process.exitCode = 1;

  // An error keeps the older mark, so the next run still has something to compare with.
  const known = Object.fromEntries(Object.entries(marks).filter(([, value]) => value !== "error"));
  writeFileSync(LAST_RUN, `${JSON.stringify({ ...previous, ...known }, null, 2)}\n`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
    process.exit();
  });
