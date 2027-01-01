# MCP (AI apps)

**Implemented.** Lets an AI app such as Claude Code or Cursor read one workspace over the [Model Context Protocol](https://modelcontextprotocol.io). Read-only.

## `/api/mcp`

The MCP endpoint (Streamable HTTP, stateless). Opened by an access key: `Authorization: Bearer flowsync_mcp_…`. The login cookies don't open it, so it has no CSRF check. The key decides the person and the workspace; the app can't name either.

| Tool | Input | Returns |
|---|---|---|
| `list_projects` | none | every project, with task counts |
| `list_tasks` | `project` (required), `status`, `overdueOnly`, `assignedToMeOnly` | the project's tasks |
| `list_members` | none | names, and how many unfinished tasks each has |
| `search` | `query` | the closest tasks and `@agent` exchanges by meaning |

They are the reading tools of `agent.md`, run by the same code: no ids, no emails, no ordinary chat messages. What's "overdue" depends on the time zone saved with the key. A tool's problem (an unknown project, …) comes back as a result with `isError`.

- **401** no key, or a wrong, expired or deleted one
- **429** over 120 requests a minute for this person

`search` uses our Gemini key, so it counts towards the same 20 questions an hour as the Ask AI box; over that, the tool answers with an error. The other tools don't use Gemini.

## Access keys

Any member, for their own keys only. Cookie login; the writes need `X-CSRF-Token`. **403** not a member · **404** no such workspace.

- `GET /api/workspaces/:workspaceId/mcp-keys` → **200** `{ "mcpKeys": [{ _id, name, lastUsedAt, expiresAt, createdAt }] }`, newest first, without expired ones
- `POST /api/workspaces/:workspaceId/mcp-keys`, body `{ "name": string, "timeZone"?: string }` → **201** `{ "key": "flowsync_mcp_…", "mcpKey": {...} }`. The only time the key is returned. **409** already 10 keys here
- `DELETE /api/workspaces/:workspaceId/mcp-keys/:keyId` → **204** · **404** no such key of yours

A key lasts 90 days. It also stops working when its owner leaves the workspace or resets their password.
