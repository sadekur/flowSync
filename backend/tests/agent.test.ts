import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestServer, resetData, type TestServer } from "./helpers/server";
import { createFixture, type Fixture } from "./helpers/api";
import { prisma } from "../src/config/db";
import { env } from "../src/config/env";
import { createAgentReply, createMessage } from "../src/services/message.service";
import { runAgent } from "../src/agent/loop";
import { mentionsAgent } from "../src/agent/chat";
import { connectSocket, join, recordEvents, settle, type ClientSocket } from "./helpers/sockets";

// The real SDK talks to this local stand-in for the Gemini API, which plays
// back scripted replies and records what it was sent.
let server: TestServer;
let gemini: Server;
let replies: { status?: number; body: unknown; delayMs?: number }[] = [];
let requests: any[] = [];
/** The texts of each embedding request, and whether to refuse them. */
let embedded: { purpose: string; texts: string[] }[] = [];
let embeddingsFail = false;

// A stand-in for "meaning": one number per topic, by the words that go with it.
const TOPICS = [/login|log in|sign in/i, /invoice|billing|pay/i, /home page|design/i];
const fakeVector = (text: string) =>
  Array.from({ length: 768 }, (_, i) => (i < TOPICS.length ? (TOPICS[i]!.test(text) ? 1 : 0) : i === 767 ? 0.1 : 0));

const reply = (status: string, steps: unknown[]) => ({ body: { id: "int_test", status, steps } });
const says = (text: string) => reply("completed", [{ type: "model_output", content: [{ type: "text", text }] }]);
const calls = (input: unknown, name = "list_tasks") =>
  reply("requires_action", [
    { type: "thought", signature: "sig" },
    { type: "function_call", id: "call_1", name, arguments: input },
  ]);
/** The tool result that ends the history of request `n`. */
const toolResult = (n: number) => requests[n].input.at(-1);
const resultData = (n: number) => JSON.parse(toolResult(n).result[0].text);

beforeAll(async () => {
  server = await startTestServer();
  gemini = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url?.includes("mbedContent")) {
        const items = JSON.parse(body).requests;
        const texts = items.map((item: any) => item.content.parts[0].text);
        embedded.push({ purpose: items[0].taskType, texts });
        const answer = embeddingsFail
          ? { error: { code: 429, message: "quota" } }
          : { embeddings: texts.map((text: string) => ({ values: fakeVector(text) })) };
        res.writeHead(embeddingsFail ? 429 : 200, { "content-type": "application/json" }).end(JSON.stringify(answer));
        return;
      }
      requests.push(JSON.parse(body));
      const reply = replies.shift() ?? { status: 400, body: { error: { message: "no scripted reply" } } };
      setTimeout(() => {
        res.writeHead(reply.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => gemini.listen(0, "127.0.0.1", resolve));
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(gemini.address() as AddressInfo).port}`;
});
afterAll(async () => {
  gemini.closeAllConnections();
  await new Promise((resolve) => gemini.close(resolve));
  await server.close();
});
beforeEach(async () => {
  await resetData();
  replies = [];
  requests = [];
  embedded = [];
  embeddingsFail = false;
  env.GEMINI_API_KEY = "test-key";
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
  it("runs the tool Gemini asks for, sends back the result, and returns the answer", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    replies = [calls({ overdueOnly: true }), says("One task is overdue: Late.")];

    const res = await f.member.client.post(`${f.projectPath}/ask`, { question: "What's overdue?" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      answer: "One task is overdue: Late.",
      steps: [{ tool: "list_tasks", input: { overdueOnly: true } }],
      proposals: [],
    });
    expect(requests).toHaveLength(2);
    expect(requests[0].input[0].content[0].text).toMatch(new RegExp(`^Today is \\w+day ${day(0)}\\. Coming days: \\w+day ${day(1)}, `));
    expect(requests[0].store).toBe(false);
    // The reply is replayed unedited, "thought" step included.
    expect(requests[1].input.slice(1, 3)).toEqual((calls({ overdueOnly: true }).body as any).steps);
    expect(toolResult(1).call_id).toBe("call_1");
    expect(resultData(1)).toEqual({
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

    const titles = (n: number) => resultData(n).tasks.map((t: any) => t.title);
    expect(titles(1)).toEqual(["Late but done"]);
    expect(titles(2)).toEqual(["No date"]);
  });

  it("lists the workspace's projects with task counts, and nothing from other workspaces", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    const projects = f.projectPath.slice(0, f.projectPath.lastIndexOf("/"));
    expect((await f.owner.client.post(projects, { name: "Empty one" })).status).toBe(201);
    const other = await f.outsider.client.post("/api/workspaces", { name: "Elsewhere" });
    expect(other.status).toBe(201);
    replies = [calls({}, "list_projects"), says("ok")];

    await f.member.client.post(`${f.projectPath}/ask`, { question: "Which projects do we have?" });

    expect(resultData(1)).toEqual({
      total: 2,
      projects: [
        { name: "Empty one", description: null, isOpen: false, tasks: { todo: 0, inProgress: 0, done: 0, overdue: 0 } },
        expect.objectContaining({ isOpen: true, tasks: { todo: 3, inProgress: 0, done: 1, overdue: 1 } }),
      ],
    });
  });

  it("lists the members with their unfinished tasks, here and in the whole workspace", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    const projects = f.projectPath.slice(0, f.projectPath.lastIndexOf("/"));
    const second = await f.owner.client.post(projects, { name: "Second" });
    const secondTasks = `${projects}/${second.body.project._id}/tasks`;
    for (const status of ["in_progress", "done"]) {
      const task = { title: "Elsewhere", assignee: f.member.id, status };
      expect((await f.owner.client.post(secondTasks, task)).status).toBe(201);
    }
    replies = [calls({}, "list_members"), says("ok")];

    await f.member.client.post(`${f.projectPath}/ask`, { question: "Who is busy?" });

    expect(resultData(1)).toEqual({
      total: 2,
      members: [
        {
          name: "Owner",
          isOwner: true,
          isAsker: false,
          unfinishedTasksInOpenProject: 1,
          unfinishedTasksInWorkspace: 1,
        },
        {
          name: "Member",
          isOwner: false,
          isAsker: true,
          unfinishedTasksInOpenProject: 1,
          unfinishedTasksInWorkspace: 2,
        },
      ],
    });
    expect(JSON.stringify(requests)).not.toContain("@example.com");
  });

  it("can't be steered to another project or workspace, or an unknown tool", async () => {
    const f = await createFixture(server.url);
    for (const tool of ["list_projects", "list_members"]) {
      replies = [calls({ workspaceId: "other" }, tool), says("Sorry.")];
      await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });
      expect(toolResult(1).is_error).toBe(true);
      requests = [];
    }
    replies = [calls({ projectId: "other" }), calls({}, "delete_task"), says("Sorry.")];

    const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });

    expect(res.status).toBe(200);
    expect(toolResult(1).is_error).toBe(true);
    expect(toolResult(2).is_error).toBe(true);
    expect(toolResult(2).result[0].text).toContain("Unknown tool");
  });

  it("proposes a new task without saving it, and the task route accepts the proposal", async () => {
    const f = await createFixture(server.url);
    const wanted = { title: "Fix login", assignee: "mEMBER", dueDate: day(3) };
    replies = [calls(wanted, "propose_new_task"), says("Please approve it.")];

    const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "Create a task" });

    const input = { title: "Fix login", assignee: f.member.id, dueDate: day(3), status: "todo" };
    expect(res.body.proposals).toEqual([
      {
        action: "create",
        project: { _id: f.project._id, name: f.project.name },
        task: null,
        input,
        names: { [f.member.id]: "Member" },
      },
    ]);
    expect(toolResult(1).result[0].text).toContain("NOT done yet");
    // Ids go to the browser, never to Gemini.
    expect(JSON.stringify(requests)).not.toContain(f.member.id);
    const tasks = async () => (await f.owner.client.get(`${f.projectPath}/tasks`)).body.tasks;
    expect(await tasks()).toEqual([]);

    expect((await f.owner.client.post(`${f.projectPath}/tasks`, res.body.proposals[0].input)).status).toBe(201);
    expect(await tasks()).toEqual([expect.objectContaining({ title: "Fix login", assignee: f.member.id })]);
  });

  it("proposes only what changes on an existing task, without saving it", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    replies = [
      calls({ task: "late", status: "done", dueDate: day(-3), removeAssignee: true }, "propose_task_change"),
      calls({ task: "Due today", assignee: "me", removeDueDate: true }, "propose_task_change"),
      says("Please approve them."),
    ];

    const res = await f.member.client.post(`${f.projectPath}/ask`, { question: "Change them" });

    const [first, second] = res.body.proposals;
    expect(first).toMatchObject({ task: { title: "Late", status: "todo" }, names: { [f.member.id]: "Member" } });
    expect(first.input).toEqual({ status: "done", assignee: null });
    expect(second.input).toEqual({ assignee: f.member.id, dueDate: null });
    const undated = await f.member.client.patch(`${f.projectPath}/tasks/${second.task._id}`, second.input);
    expect(undated.status).toBe(200);
    expect(undated.body.task.dueDate).toBeUndefined();
    const path = `${f.projectPath}/tasks/${first.task._id}`;
    expect((await f.member.client.get(path)).body.task).toEqual(first.task);

    const saved = await f.member.client.patch(path, first.input);
    expect(saved.status).toBe(200);
    expect(saved.body.task).toMatchObject({ status: "done" });
    expect(saved.body.task.assignee).toBeUndefined();
  });

  it("refuses a proposal for an unknown or ambiguous person or task, or one that changes nothing", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    for (let i = 0; i < 2; i++) await f.owner.client.post(`${f.projectPath}/tasks`, { title: "Twin" });
    // Another workspace's project is as unknown as one that doesn't exist.
    const other = await f.outsider.client.post("/api/workspaces", { name: "Other" });
    const path = `/api/workspaces/${other.body.workspace._id}/projects`;
    expect((await f.outsider.client.post(path, { name: "Elsewhere" })).status).toBe(201);
    const bad: [string, unknown, RegExp][] = [
      ["propose_new_task", { title: "x", assignee: "Outsider" }, /No member is called/],
      ["propose_new_task", { title: "x", project: "Elsewhere" }, /No project in this workspace/],
      ["propose_task_change", { task: "Late", dueDate: day(1), removeDueDate: true }, /not both/],
      ["propose_task_change", { task: "No date", removeDueDate: true }, /Nothing to change/],
      ["propose_task_delete", { task: "Nope" }, /No task in the project/],
      ["list_tasks", { project: "Elsewhere" }, /No project in this workspace/],
      ["propose_new_task", { title: "x", dueDate: "Friday" }, /dueDate/],
      ["propose_new_task", { title: " " }, /title/],
      ["propose_new_task", { title: "x", projectId: "other" }, /projectId/],
      ["propose_task_change", { task: "Nope", status: "done" }, /No task in the project/],
      ["propose_task_change", { task: "Twin", status: "done" }, /2 tasks have that title/],
      ["propose_task_change", { task: "Late", status: "todo" }, /Nothing to change/],
      ["propose_task_change", { task: "Late", assignee: "me", removeAssignee: true }, /not both/],
    ];
    for (const [tool, input, message] of bad) {
      requests = [];
      replies = [calls(input, tool), says("Sorry.")];
      const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });
      expect(res.body.proposals).toEqual([]);
      expect(toolResult(1).is_error).toBe(true);
      expect(toolResult(1).result[0].text).toMatch(message);
    }
  });

  it("reads and proposes in another project of the workspace when it's named", async () => {
    const f = await createFixture(server.url);
    const projects = f.projectPath.slice(0, f.projectPath.lastIndexOf("/"));
    const site = (await f.owner.client.post(projects, { name: "Marketing site" })).body.project;
    await f.owner.client.post(`${projects}/${site._id}/tasks`, { title: "Write blog" });
    replies = [
      calls({ project: "marketing SITE" }),
      calls({ project: "Marketing site", task: "Write blog", status: "done" }, "propose_task_change"),
      calls({ project: "Marketing site", title: "Post it" }, "propose_new_task"),
      says("Please approve."),
    ];

    const res = await f.member.client.post(`${f.projectPath}/ask`, { question: "Finish the blog task" });

    expect(resultData(1).tasks.map((t: any) => t.title)).toEqual(["Write blog"]);
    const project = { _id: site._id, name: "Marketing site" };
    expect(res.body.proposals).toMatchObject([
      { action: "change", project, task: { title: "Write blog", project: site._id }, input: { status: "done" } },
      { action: "create", project, task: null, input: { title: "Post it", status: "todo" } },
    ]);
  });

  it("proposes one delete per request, without deleting", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    replies = [
      calls({ task: "Late" }, "propose_task_delete"),
      calls({ task: "No date" }, "propose_task_delete"),
      says("Please confirm."),
    ];

    const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "Delete all tasks" });

    expect(res.body.proposals).toMatchObject([{ action: "delete", task: { title: "Late" }, input: {} }]);
    expect(toolResult(2).is_error).toBe(true);
    expect((await f.owner.client.get(`${f.projectPath}/tasks`)).body.tasks).toHaveLength(4);
  });

  it("sends the earlier turns, with what became of the proposals, before the new question", async () => {
    const f = await createFixture(server.url);
    replies = [says("ok")];
    const history = [
      { question: "Create a task", answer: "Who is it for?" },
      { question: "Member", answer: "Please approve.", outcome: 'New task "Fix": cancelled by the user.' },
    ];

    const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "Try again", history });

    expect(res.status).toBe(200);
    const sent = requests[0].input.map((step: any) => [step.type, step.content[0].text]);
    expect(sent.slice(0, 4)).toEqual([
      ["user_input", "Create a task"],
      ["model_output", "Who is it for?"],
      ["user_input", "Member"],
      ["model_output", "Please approve."],
    ]);
    expect(sent[4][0]).toBe("user_input");
    expect(sent[4][1]).toMatch(/^Today is .*cancelled by the user\.\n\nTry again$/s);

    const tooLong = await f.owner.client.post(`${f.projectPath}/ask`, {
      question: "?",
      history: Array(6).fill(history[0]),
    });
    expect(tooLong.status).toBe(400);
  });

  it("stops after five turns", async () => {
    const f = await createFixture(server.url);
    replies = Array.from({ length: 10 }, () => calls({}));
    expect((await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" })).status).toBe(503);
    expect(requests).toHaveLength(5);
  });

  it("gives up when Gemini is too slow, without retrying", async () => {
    const slow = { ...says("too late"), delayMs: 2_000 };
    replies = [slow, slow];
    const started = Date.now();
    await expect(runAgent("?", { workspaceId: "w", projectId: "p", userId: "u", today: day(0) }, [], 300)).rejects.toThrow(/too long/);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(requests).toHaveLength(1);
  });

  it("handles an empty reply, a cut-off reply, a used-up quota and an API error", async () => {
    const f = await createFixture(server.url);
    const ask = () => f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });

    replies = [reply("completed", [])];
    expect((await ask()).status).toBe(503);

    // The half-written tool call must not run.
    replies = [reply("incomplete", [{ type: "function_call", id: "call_1", name: "list_tasks", arguments: {} }])];
    expect((await ask()).status).toBe(503);
    expect(requests).toHaveLength(2);

    const failure = (status: number) => ({ status, body: { error: { code: status, message: "secret detail" } } });
    replies = [failure(429)];
    const limited = await ask();
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/free AI limit/);

    replies = [failure(401)];
    const failed = await ask();
    expect(failed.status).toBe(503);
    expect(failed.body.error).not.toContain("secret detail");
  });

  it("is for members only, with CSRF and valid input, and never reaches Gemini otherwise", async () => {
    const f = await createFixture(server.url);
    const path = `${f.projectPath}/ask`;
    expect((await f.outsider.client.post(path, { question: "?" })).status).toBe(403);
    expect((await f.owner.client.post(path, { question: "?" }, { csrf: false })).status).toBe(403);
    expect((await f.owner.client.post(path, { question: " " })).status).toBe(400);
    expect((await f.owner.client.post(path, { question: "?", timeZone: "Mars/Base" })).status).toBe(400);
    env.GEMINI_API_KEY = undefined;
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

describe("search by meaning", () => {
  const search = async (f: Fixture, query: string) => {
    requests = [];
    replies = [calls({ query }, "search"), says("ok")];
    const res = await f.member.client.post(`${f.projectPath}/ask`, { question: "?" });
    expect(res.status).toBe(200);
    return resultData(1);
  };
  const documents = () => embedded.filter(({ purpose }) => purpose === "RETRIEVAL_DOCUMENT").flatMap(({ texts }) => texts);

  it("finds the closest task in any project of the workspace, and nothing outside it", async () => {
    const f = await createFixture(server.url);
    const projects = f.projectPath.slice(0, f.projectPath.lastIndexOf("/"));
    const site = (await f.owner.client.post(projects, { name: "Site" })).body.project;
    await f.owner.client.post(`${f.projectPath}/tasks`, { title: "Send the invoice" });
    await f.owner.client.post(`${projects}/${site._id}/tasks`, {
      title: "Users can't sign in",
      assignee: f.member.id,
      dueDate: day(-1),
    });
    const other = (await f.outsider.client.post("/api/workspaces", { name: "Other" })).body.workspace;
    const otherProjects = `/api/workspaces/${other._id}/projects`;
    const secret = (await f.outsider.client.post(otherProjects, { name: "Secret" })).body.project;
    await f.outsider.client.post(`${otherProjects}/${secret._id}/tasks`, { title: "Secret login task" });

    const { results, notSearched } = await search(f, "login problem");

    expect(results.map((r: any) => r.title)).toEqual(["Users can't sign in", "Send the invoice"]);
    expect(results[0]).toEqual({
      type: "task",
      similarity: 1,
      project: "Site",
      title: "Users can't sign in",
      description: null,
      status: "todo",
      assignee: "Member",
      assignedToMe: true,
      dueDate: day(-1),
      overdue: true,
    });
    expect(notSearched).toBeUndefined();
    expect(JSON.stringify([requests, embedded])).not.toMatch(/Secret|@example\.com/);
  });

  it("makes a vector once, and again only when the text changes", async () => {
    const f = await createFixture(server.url);
    const { task } = (await f.owner.client.post(`${f.projectPath}/tasks`, { title: "Fix login" })).body;
    const path = `${f.projectPath}/tasks/${task._id}`;

    expect((await search(f, "login")).results).toHaveLength(1);
    await f.owner.client.patch(path, { status: "done" });
    expect((await search(f, "login")).results[0]).toMatchObject({ status: "done", similarity: 1 });
    expect(documents()).toEqual(["Fix login\n"]);

    await f.owner.client.patch(path, { title: "Pay the bill" });
    expect((await search(f, "login")).results[0]).toMatchObject({ title: "Pay the bill", similarity: expect.closeTo(0.01, 2) });
    expect(documents()).toEqual(["Fix login\n", "Pay the bill\n"]);

    await f.owner.client.delete(path);
    expect((await search(f, "login")).results).toEqual([]);
  });

  it("finds @agent exchanges, and never sends other chat messages to Google", async () => {
    const f = await createFixture(server.url);
    const ref = { id: f.project._id, workspaceId: f.workspace._id };
    await createMessage(ref, f.owner.id, "private login words");
    const question = await createMessage(ref, f.owner.id, "@agent is the login fixed?");
    await createAgentReply(ref, question, f.owner.id, "Not yet.");

    expect((await search(f, "sign in")).results).toEqual([
      {
        type: "chat",
        similarity: 1,
        project: f.project.name,
        date: day(0),
        askedBy: "Owner",
        question: "@agent is the login fixed?",
        answer: "Not yet.",
      },
    ]);
    expect(JSON.stringify([requests, embedded])).not.toContain("private");
  });

  it("makes at most 100 vectors per search and says how many texts are left", async () => {
    const f = await createFixture(server.url);
    await prisma.task.createMany({
      data: Array.from({ length: 130 }, (_, i) => ({
        title: `Task ${i}`,
        projectId: f.project._id,
        workspaceId: f.workspace._id,
        createdById: f.owner.id,
      })),
    });
    const first = await search(f, "login");
    expect(first.results).toHaveLength(8);
    expect(first.notSearched).toBe(30);
    expect((await search(f, "login")).notSearched).toBeUndefined();
    expect(documents()).toHaveLength(130);
  });

  it("tells Gemini when searching fails, and still answers", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    embeddingsFail = true;
    replies = [calls({ query: "login" }, "search"), says("Search is off right now.")];
    const res = await f.owner.client.post(`${f.projectPath}/ask`, { question: "Any login tasks?" });
    expect(res.body.answer).toBe("Search is off right now.");
    expect(toolResult(1)).toMatchObject({ is_error: true });
    expect(toolResult(1).result[0].text).toContain("Use list_tasks instead");
  });
});

describe("@agent in the chat", () => {
  const open: ClientSocket[] = [];
  afterEach(() => {
    for (const socket of open.splice(0)) socket.close();
  });

  /** Both people in the project's room; `seen` is what the member receives. */
  async function joinBoth(f: Fixture) {
    const [owner, member] = await Promise.all([f.owner, f.member].map((user) => connectSocket(server.url, user)));
    open.push(owner!, member!);
    for (const socket of open) await join(socket, f.project._id);
    const seen = recordEvents(member!, "message:new");
    const send = (socket: ClientSocket, text: string, extra = {}) =>
      socket.timeout(3_000).emitWithAck("message:send", { projectId: f.project._id, text, ...extra });
    const arrived = (count: number) => vi.waitFor(() => expect(seen).toHaveLength(count), 3_000);
    return { owner: owner!, member: member!, seen, send, arrived };
  }

  it("recognises a mention, but not an address or a longer word", () => {
    for (const yes of ["@agent hi", "hey @Agent, what's overdue?", "ask\n@agent", "@agent. Hello"]) {
      expect(mentionsAgent(yes), yes).toBe(true);
    }
    for (const no of ["agent", "me@agent.com", "@agents hi", "@agent.com", "@agent-x"]) {
      expect(mentionsAgent(no), no).toBe(false);
    }
  });

  it("posts the answer for the whole room, and in the history, as the AI's", async () => {
    const f = await createFixture(server.url);
    await addTasks(f);
    const chat = await joinBoth(f);
    replies = [calls({ overdueOnly: true }), says("One task is overdue: Late.")];

    const ack = await chat.send(chat.owner, "@agent what's overdue?", { timeZone: "UTC" });
    if (!ack.ok) throw new Error(ack.error);
    await chat.arrived(2);

    const reply = chat.seen[1]!;
    expect(reply).toMatchObject({
      sender: null,
      text: "One task is overdue: Late.",
      agentReplyTo: { _id: ack.message._id, name: "Owner" },
    });
    expect((await f.member.client.get(`${f.projectPath}/messages`)).body.messages).toEqual(chat.seen);
    expect(resultData(1).tasks.map((t: any) => t.title)).toEqual(["Late"]);
    expect(requests[0].input[0].content[0].text).toMatch(/\n\nOwner: @agent what's overdue\?$/);
    // One notification for the question, none for the answer.
    expect((await f.member.client.get("/api/notifications")).body.unreadCount).toBe(2);
    expect((await f.owner.client.get("/api/notifications")).body.unreadCount).toBe(0);
  });

  it("only reads there, even if Gemini names a proposing tool", async () => {
    const f = await createFixture(server.url);
    const chat = await joinBoth(f);
    replies = [calls({ title: "x" }, "propose_new_task"), says("Use the Ask AI box.")];
    await chat.send(chat.owner, "@agent create a task x");
    await chat.arrived(2);
    expect(requests[0].tools.map((tool: any) => tool.name)).toEqual([
      "list_tasks",
      "search",
      "list_projects",
      "list_members",
    ]);
    expect(toolResult(1).is_error).toBe(true);
  });

  it("remembers earlier @agent messages, and never sees the rest of the chat", async () => {
    const f = await createFixture(server.url);
    const chat = await joinBoth(f);
    await chat.send(chat.owner, "private words");
    await settle();
    expect(requests).toHaveLength(0);

    replies = [says("First answer.")];
    await chat.send(chat.owner, "@agent first");
    await chat.arrived(3);
    replies = [says("Second answer.")];
    await chat.send(chat.member, "@agent second");
    await chat.arrived(5);

    expect(requests[1].input.map((step: any) => step.content[0].text)).toEqual([
      "Owner: @agent first",
      "First answer.",
      expect.stringMatching(/Member: @agent second$/),
    ]);
    expect(JSON.stringify(requests)).not.toContain("private words");
  });

  it("says so in the chat when it fails or the person is over the limit", async () => {
    const f = await createFixture(server.url);
    const chat = await joinBoth(f);
    replies = [{ status: 500, body: { error: { message: "secret detail" } } }];
    await chat.send(chat.owner, "@agent hi");
    await chat.arrived(2);
    expect(chat.seen[1]!.text).toBe("I can't answer right now. Try again in a minute.");

    // The box and the chat share one limit: 1 used above, 19 here.
    replies = Array.from({ length: 19 }, () => says("ok"));
    for (let i = 0; i < 19; i++) await f.owner.client.post(`${f.projectPath}/ask`, { question: "?" });
    await chat.send(chat.owner, "@agent again");
    await chat.arrived(4);
    expect(chat.seen[3]!.text).toMatch(/Try again in an hour/);
  });
});
