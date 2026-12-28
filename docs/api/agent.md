# AI agent

**Implemented** (step 1: read-only). Requires auth + workspace membership + `X-CSRF-Token`.

## `POST /api/workspaces/:workspaceId/projects/:projectId/ask`

Asks the AI agent one question about one project. Each question stands alone: no earlier ones are remembered.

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
- **503** `GEMINI_API_KEY` isn't set, the Gemini API failed or timed out (90 s), or the agent didn't finish within 5 turns. In production every 5xx body says only `Internal Server Error`.

## Tools

| Tool | Inputs (all optional) | Returns |
|---|---|---|
| `list_tasks` | `status`, `overdueOnly`, `assignedToMeOnly` | `total`, and up to 100 `tasks` with title, description (first 300 characters), status, assignee name, `assignedToMe`, due date, `overdue` |

Tools take no project or user id. The server fixes both from the checked request.

## What is sent to Google

The question, today's date, and what the tools return (task text and assignee names). Never account emails, ids, chat messages or tokens. **On the free tier Google may use this content to improve its products**, so don't put anything confidential in tasks while using a free key.
