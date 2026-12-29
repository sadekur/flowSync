# AI agent

**Implemented** (step 1: reading; step 2: task changes that the user approves). Requires auth + workspace membership + `X-CSRF-Token`.

## `POST /api/workspaces/:workspaceId/projects/:projectId/ask`

Asks the AI agent one question about the open project's tasks or the workspace's projects and members, or asks it to create or change a task in the open project. **This endpoint never changes a task**: it returns proposals, and the user approves each one. Each question stands alone: no earlier ones are remembered.

Body: `{ "question": string, "timeZone"?: string }`

- `question`: 1 to 500 characters.
- `timeZone`: the browser's IANA zone (`"Asia/Dhaka"`), so "overdue" follows the asker's calendar day. Default `"UTC"`.

**200**

```json
{
  "answer": "One task is overdue: Fix login (Rahim, due 2026-12-20).",
  "steps": [{ "tool": "list_tasks", "input": { "overdueOnly": true } }],
  "proposals": []
}
```

`answer` is plain text. `steps` lists the tools the agent ran, in order; it can be empty. `proposals` lists the task changes waiting for approval (at most 10); it is empty for a plain question.

### Proposals

```json
{
  "task": null,
  "input": { "title": "Fix login", "assignee": "<user id>", "dueDate": "2027-01-01", "status": "todo" },
  "names": { "<user id>": "gujoc" }
}
```

- `task`: the task to change, as it is now (same shape as in `tasks.md`), or `null` for a new one.
- `input`: the body for the task route. For a change it holds only the fields that differ; `assignee: null` takes the task away from whoever has it.
- `names`: names for the user ids in `task` and `input`.

On **Approve** the browser sends `input` to `POST …/tasks` (new) or `PATCH …/tasks/:taskId` (change), as the user. Those routes do their usual checks, broadcast and notifications. On **Cancel** nothing is sent. Proposals aren't stored: they're gone after a reload or the next question.

- **400** invalid body
- **403** not a member, or missing CSRF header
- **404** no such project in this workspace
- **429** over 20 questions an hour for this user, 200 a day for the whole app, or Google's free quota is used up
- **503** `GEMINI_API_KEY` isn't set, the Gemini API failed or timed out (30 s), or the agent didn't finish within 5 turns. In production every 5xx body says only `Internal Server Error`.

## Tools

| Tool | Inputs (optional unless noted) | Returns |
|---|---|---|
| `list_tasks` | `status`, `overdueOnly`, `assignedToMeOnly` | `total`, and up to 100 `tasks` with title, description (first 300 characters), status, assignee name, `assignedToMe`, due date, `overdue` |
| `list_projects` | none | `total`, and up to 100 `projects` of the workspace with name, description (first 300 characters), `isOpen`, and task counts: `todo`, `inProgress`, `done`, `overdue` |
| `list_members` | none | `total`, and up to 100 `members` of the workspace with name, `isOwner`, `isAsker`, and unfinished tasks in the open project and in the whole workspace |
| `propose_new_task` | `title` (required), `description`, `assignee` (a member's name, or "me"), `dueDate`, `status` | adds a proposal; tells the AI it is not saved |
| `propose_task_change` | `task` (required, its current title), `newTitle`, `description`, `assignee`, `removeAssignee`, `dueDate`, `status` | the same |

The proposing tools refuse a name or title that matches nobody, nothing or more than one, and a change that changes nothing. They can't delete a task or clear a due date.

Tools take no workspace, project or user id. The server fixes all three from the checked request. Tasks of other projects are only counted, never listed.

## What is sent to Google

The question, today's date and the week ahead, and what the tools return (task and project text, and member names). Never account emails, ids, chat messages or tokens. **On the free tier Google may use this content to improve its products**, so don't put anything confidential in tasks while using a free key.
