# AI agent

**Implemented** (step 1: read-only). Requires auth + workspace membership + `X-CSRF-Token`.

## `POST /api/workspaces/:workspaceId/projects/:projectId/ask`

Asks the AI agent one question, about the open project's tasks or the workspace's projects and members. Each question stands alone: no earlier ones are remembered.

Body: `{ "question": string, "timeZone"?: string }`

- `question`: 1 to 500 characters.
- `timeZone`: the browser's IANA zone (`"Asia/Dhaka"`), so "overdue" follows the asker's calendar day. Default `"UTC"`.

**200**

```json
{
  "answer": "One task is overdue: Fix login (Rahim, due 2026-12-20).",
  "steps": [{ "tool": "list_tasks", "input": { "overdueOnly": true } }]
}
```

`answer` is plain text. `steps` lists the tools the agent ran, in order; it can be empty.

- **400** invalid body
- **403** not a member, or missing CSRF header
- **404** no such project in this workspace
- **429** over 20 questions an hour for this user, 200 a day for the whole app, or Google's free quota is used up
- **503** `GEMINI_API_KEY` isn't set, the Gemini API failed or timed out (30 s), or the agent didn't finish within 5 turns. In production every 5xx body says only `Internal Server Error`.

## Tools

| Tool | Inputs (all optional) | Returns |
|---|---|---|
| `list_tasks` | `status`, `overdueOnly`, `assignedToMeOnly` | `total`, and up to 100 `tasks` with title, description (first 300 characters), status, assignee name, `assignedToMe`, due date, `overdue` |
| `list_projects` | none | `total`, and up to 100 `projects` of the workspace with name, description (first 300 characters), `isOpen`, and task counts: `todo`, `inProgress`, `done`, `overdue` |
| `list_members` | none | `total`, and up to 100 `members` of the workspace with name, `isOwner`, `isAsker`, and unfinished tasks in the open project and in the whole workspace |

Tools take no workspace, project or user id. The server fixes all three from the checked request. Tasks of other projects are only counted, never listed.

## What is sent to Google

The question, today's date, and what the tools return (task and project text, and member names). Never account emails, ids, chat messages or tokens. **On the free tier Google may use this content to improve its products**, so don't put anything confidential in tasks while using a free key.
