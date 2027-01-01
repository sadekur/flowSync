import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/config/db";
import { createFixture, type Fixture, type TestUser } from "./helpers/api";
import { resetData, startTestServer, type TestServer } from "./helpers/server";

// A real MCP client against the real endpoint, as an AI app would connect.
let server: TestServer;
let f: Fixture;
let keysPath: string;

beforeAll(async () => {
  server = await startTestServer();
});
afterAll(() => server.close());
beforeEach(async () => {
  await resetData();
  f = await createFixture(server.url);
  keysPath = `/api/workspaces/${f.workspace._id}/mcp-keys`;
});

async function createKey(user: TestUser, name = "Laptop"): Promise<{ key: string; id: string }> {
  const res = await user.client.post(keysPath, { name, timeZone: "Asia/Dhaka" });
  expect(res.status).toBe(201);
  return { key: res.body.key, id: res.body.mcpKey._id };
}

async function connect(key: string, mode: "auto" | "legacy" = "auto"): Promise<Client> {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${server.url}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  );
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result: any = await client.callTool({ name, arguments: args });
  return { isError: Boolean(result.isError), text: result.content[0].text as string };
}

const post = (headers: Record<string, string> = {}) =>
  fetch(`${server.url}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

describe("the MCP endpoint", () => {
  it.each(["auto", "legacy"] as const)("offers only reading tools (%s protocol)", async (mode) => {
    const client = await connect((await createKey(f.member)).key, mode);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual(["list_members", "list_projects", "list_tasks", "search"]);
    expect(tools.every(({ annotations }) => annotations?.readOnlyHint)).toBe(true);
    await client.close();
  });

  it("answers as the key's owner, without ids or emails", async () => {
    await f.owner.client.post(`${f.projectPath}/tasks`, { title: "Fix login", assignee: f.member.id, dueDate: "2020-01-01" });
    const client = await connect((await createKey(f.member)).key);

    const tasks = await call(client, "list_tasks", { project: "test project", assignedToMeOnly: true });
    expect(JSON.parse(tasks.text)).toMatchObject({ total: 1, tasks: [{ title: "Fix login", overdue: true, assignedToMe: true }] });
    const members = await call(client, "list_members");
    expect(JSON.parse(members.text).members).toContainEqual({
      name: "Member",
      isOwner: false,
      isAsker: true,
      unfinishedTasksInWorkspace: 1,
    });
    const projects = await call(client, "list_projects");
    expect(JSON.parse(projects.text).projects[0]).not.toHaveProperty("isOpen");
    for (const { text } of [tasks, members, projects]) {
      expect(text).not.toContain("@example.com");
      expect(text).not.toContain(f.member.id);
      expect(text).not.toContain(f.project._id);
    }
    await client.close();
  });

  it("stays inside the key's workspace", async () => {
    const other = await f.outsider.client.post("/api/workspaces", { name: "Other" });
    await f.outsider.client.post(`/api/workspaces/${other.body.workspace._id}/projects`, { name: "Secret" });
    const client = await connect((await createKey(f.member)).key);

    expect((await call(client, "list_projects")).text).not.toContain("Secret");
    const result = await call(client, "list_tasks", { project: "Secret" });
    expect(result).toEqual({ isError: true, text: expect.stringContaining('No project in this workspace is called "Secret"') });
    await client.close();
  });

  it("has no tool that changes anything", async () => {
    const client = await connect((await createKey(f.member)).key);
    const attempt = client.callTool({ name: "propose_new_task", arguments: { title: "x" } });
    await expect(attempt.then((result: any) => (result.isError ? Promise.reject(new Error("refused")) : result))).rejects.toThrow();
    expect(await prisma.task.count()).toBe(0);
    await client.close();
  });

  it("refuses a missing, wrong or expired key, and the login cookies", async () => {
    const { key, id } = await createKey(f.member);
    expect((await post({ authorization: `Bearer ${key}` })).status).toBe(200);

    const missing = await post();
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain("Bearer");
    expect((await post({ authorization: `Bearer ${key}x` })).status).toBe(401);
    expect((await post({ cookie: f.member.client.cookieHeader })).status).toBe(401);

    await prisma.mcpKey.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await post({ authorization: `Bearer ${key}` })).status).toBe(401);
  });

  it("stops working when its owner leaves the workspace", async () => {
    const { key } = await createKey(f.member);
    await f.owner.client.delete(`/api/workspaces/${f.workspace._id}/members/${f.member.id}`);
    expect((await post({ authorization: `Bearer ${key}` })).status).toBe(401);
    expect(await prisma.mcpKey.count()).toBe(0);
  });

  it("limits requests per minute", async () => {
    const { key } = await createKey(f.member);
    const statuses = await Promise.all(
      Array.from({ length: 121 }, () => post({ authorization: `Bearer ${key}` }).then(({ status }) => status)),
    );
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
  });
});

describe("access keys", () => {
  it("shows a key once, stores only its hash, and records its use", async () => {
    const { key, id } = await createKey(f.member);
    expect(key).toMatch(/^flowsync_mcp_[\w-]{43}$/);
    expect(JSON.stringify(await prisma.mcpKey.findMany())).not.toContain(key);

    const before = await f.member.client.get(keysPath);
    expect(before.body.mcpKeys).toMatchObject([{ _id: id, name: "Laptop", lastUsedAt: null }]);
    expect(JSON.stringify(before.body)).not.toMatch(/flowsync_mcp_|keyHash/);
    await post({ authorization: `Bearer ${key}` });
    expect((await f.member.client.get(keysPath)).body.mcpKeys[0].lastUsedAt).not.toBeNull();
  });

  it("are private to the person who made them", async () => {
    const { key, id } = await createKey(f.member);
    expect((await f.owner.client.get(keysPath)).body.mcpKeys).toEqual([]);
    expect((await f.owner.client.delete(`${keysPath}/${id}`)).status).toBe(404);
    expect((await f.outsider.client.get(keysPath)).status).toBe(403);
    expect((await f.outsider.client.post(keysPath, { name: "x" })).status).toBe(403);

    expect((await f.member.client.delete(`${keysPath}/${id}`)).status).toBe(204);
    expect((await post({ authorization: `Bearer ${key}` })).status).toBe(401);
  });

  it("need the CSRF token and a name, and stop at 10", async () => {
    expect((await f.member.client.post(keysPath, { name: "x" }, { csrf: false })).status).toBe(403);
    expect((await f.member.client.post(keysPath, { name: " " })).status).toBe(400);
    expect((await f.member.client.post(keysPath, { name: "x", timeZone: "Mars/Base" })).status).toBe(400);
    for (let i = 0; i < 10; i++) await createKey(f.member, `Key ${i}`);
    expect((await f.member.client.post(keysPath, { name: "One more" })).status).toBe(409);
  });
});
