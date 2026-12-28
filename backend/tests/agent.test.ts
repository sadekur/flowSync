import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startTestServer, resetData, type TestServer } from "./helpers/server";
import { createFixture, type Fixture } from "./helpers/api";
import { env } from "../src/config/env";

// The real SDK talks to this local stand-in for the Claude API, which plays
// back scripted replies and records what it was sent.
let server: TestServer;
let claude: Server;
let replies: { status?: number; body: unknown }[] = [];
let requests: any[] = [];

const message = (stop_reason: string, content: unknown[]) => ({
  body: {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-6",
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
});
const says = (text: string) => message("end_turn", [{ type: "text", text }]);
const calls = (input: unknown, name = "list_tasks") =>
  message("tool_use", [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "tool_use", id: "toolu_1", name, input },
  ]);
/** The tool_result blocks in the last message of request `n`. */
const toolResults = (n: number) => requests[n].messages.at(-1).content;

beforeAll(async () => {
  server = await startTestServer();
  claude = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push(JSON.parse(body));
      const reply = replies.shift() ?? { status: 400, body: { error: { message: "no scripted reply" } } };
      res.writeHead(reply.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => claude.listen(0, "127.0.0.1", resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(claude.address() as AddressInfo).port}`;
});
afterAll(async () => {
  claude.closeAllConnections();
  await new Promise((resolve) => claude.close(resolve));
  await server.close();
});
beforeEach(async () => {
  await resetData();
  replies = [];
  requests = [];
  env.ANTHROPIC_API_KEY = "test-key";
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function addTasks(f: Fixture): Promise<void> {
  const tasks = [
    { title: "Late", dueDate: day(-3), assignee: f.member.id },
    { title: "Late but done", dueDate: day(-3), status: "done" },
    { title: "Due today", dueDate: day(0) },
    { title: "No date", assignee: f.owner.id },
  ];
  for (const task of tasks) {
    expect((await f.owner.client.post(`${f.projectPath}/tasks`, task)).status).toBe(201);
  }
}

describe("POST …/ask", () => {
  it("runs the tool Claude asks for, sends back the result, and returns the answer", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    replies = [calls({ overdueOnly: true }), says("One task is overdue: Late.")];

    const res = await f.member.client.post(`${f.projectPath}/ask`, { question: "What's overdue?" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      answer: "One task is overdue: Late.",
      steps: [{ tool: "list_tasks", input: { overdueOnly: true } }],
    });
    expect(requests).toHaveLength(2);
    expect(requests[0].messages[0].content).toContain(`Today is ${day(0)}.`);
    // The reply is replayed unedited, thinking block included.
    expect(requests[1].messages[1].content).toHaveLength(2);
    expect(toolResults(1)[0].tool_use_id).toBe("toolu_1");
    expect(JSON.parse(toolResults(1)[0].content)).toEqual({
      total: 1,
      tasks: [
        {
          title: "Late",
          description: null,
          status: "todo",
          assignee: "Member",
          assignedToMe: true,
          dueDate: day(-3),
          overdue: true,
        },
      ],
    });
    expect(JSON.stringify(requests)).not.toContain("@example.com");
  });

  it("filters by status and by the person asking", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    replies = [calls({ status: "done" }), calls({ assignedToMeOnly: true }), says("ok")];

    await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });

    const titles = (n: number) => JSON.parse(toolResults(n)[0].content).tasks.map((t: any) => t.title);
    expect(titles(1)).toEqual(["Late but done"]);
    expect(titles(2)).toEqual(["No date"]);
  });

  it("can't be steered to another project or an unknown tool", async () => {
    const f = await createFixture(server.url);
    replies = [calls({ projectId: "other" }), calls({}, "delete_task"), says("Sorry.")];

    const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });

    expect(res.status).toBe(200);
    expect(toolResults(1)[0].is_error).toBe(true);
    expect(toolResults(2)[0]).toMatchObject({ is_error: true, content: expect.stringContaining("Unknown tool") });
  });

  it("stops after five turns", async () => {
    const f = await createFixture(server.url);
    replies = Array.from({ length: 10 }, () => calls({}));
    expect((await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" })).status).toBe(503);
    expect(requests).toHaveLength(5);
  });

  it("handles a refusal, a cut-off reply and an API error", async () => {
    const f = await createFixture(server.url);
    const ask = () => f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });

    replies = [message("refusal", [])];
    expect((await ask()).body.answer).toMatch(/can't help/);

    // The half-written tool call must not run.
    replies = [message("max_tokens", [{ type: "tool_use", id: "toolu_1", name: "list_tasks", input: {} }])];
    expect((await ask()).status).toBe(503);
    expect(requests).toHaveLength(2);

    replies = [{ status: 401, body: { type: "error", error: { type: "authentication_error", message: "secret detail" } } }];
    const failed = await ask();
    expect(failed.status).toBe(503);
    expect(failed.body.error).not.toContain("secret detail");
  });

  it("is for members only, with CSRF and valid input, and never reaches Claude otherwise", async () => {
    const f = await createFixture(server.url);
    const path = `${f.projectPath}/ask`;
    expect((await f.outsider.client.post(path, { question: "?" })).status).toBe(403);
    expect((await f.owner.client.post(path, { question: "?" }, { csrf: false })).status).toBe(403);
    expect((await f.owner.client.post(path, { question: " " })).status).toBe(400);
    expect((await f.owner.client.post(path, { question: "?", timeZone: "Mars/Base" })).status).toBe(400);
    env.ANTHROPIC_API_KEY = undefined;
    expect((await f.owner.client.post(path, { question: "?" })).status).toBe(503);
    expect(requests).toHaveLength(0);
  });

  it("limits each person to 20 questions an hour", async () => {
    const f = await createFixture(server.url);
    replies = Array.from({ length: 21 }, () => says("ok"));
    const ask = (user: Fixture["owner"]) => user.client.post(`${f.projectPath}/ask`, { question: "?" });
    for (let i = 0; i < 20; i++) expect((await ask(f.owner)).status).toBe(200);
    expect((await ask(f.owner)).status).toBe(429);
    expect((await ask(f.member)).status).toBe(200);
  });
});
