# AI agent

**Implemented** (reading; task changes that the user approves; `@agent` in the project chat). Requires auth + workspace membership + `X-CSRF-Token`.

## `POST /api/workspaces/:workspaceId/projects/:projectId/ask`

Asks the AI agent one question about the open project's tasks or the workspace's projects and members, or asks it to create, change or delete a task in any project of the workspace. **This endpoint never changes a task**: it returns proposals, and the user approves each one. The server stores no conversation: the page sends the earlier turns along.

Body: `{ "question": string, "history"?: Turn[], "timeZone"?: string }`

- `question`: 1 to 500 characters.
- `history`: the earlier turns the agent should remember, oldest first, at most 5. A turn is `{ "question": string, "answer": string, "outcome"?: string }`; `outcome` says what was proposed and what the user decided. Limits: 500, 4000 and 3000 characters.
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
  "action": "create",
  "project": { "_id": "<project id>", "name": "foundation project" },
  "task": null,
  "input": { "title": "Fix login", "assignee": "<user id>", "dueDate": "2027-01-01", "status": "todo" },
  "names": { "<user id>": "gujoc" }
}
```

- `action`: `"create"`, `"change"` or `"delete"`.
- `project`: where the task is or will be. Not always the project in the URL.
- `task`: the task to change or delete, as it is now (same shape as in `tasks.md`), or `null` for a new one.
- `input`: the body for the task route. For a change it holds only the fields that differ; `assignee: null` takes the task away from whoever has it, and `dueDate: null` removes the date. Empty for a delete.
- `names`: names for the user ids in `task` and `input`.

On **Approve** the browser sends `input` to `POST …/tasks` (new) or `PATCH …/tasks/:taskId` (change), or calls `DELETE …/tasks/:taskId`, as the user, under `project._id`. Those routes do their usual checks, broadcast and notifications. On **Cancel** nothing is sent. Proposals aren't stored: they're gone after a reload.

- **400** invalid body
- **403** not a member, or missing CSRF header
- **404** no such project in this workspace
- **429** over 20 questions an hour for this user, 200 a day for the whole app, or Google's free quota is used up
- **503** `GEMINI_API_KEY` isn't set, the Gemini API failed or timed out (30 s), or the agent didn't finish within 5 turns. In production every 5xx body says only `Internal Server Error`.

## Tools

| Tool | Inputs (optional unless noted) | Returns |
|---|---|---|
| `list_tasks` | `project` (a name; default the open one), `status`, `overdueOnly`, `assignedToMeOnly` | `total`, and up to 100 `tasks` with title, description (first 300 characters), status, assignee name, `assignedToMe`, due date, `overdue` |
| `search` | `query` (required) | up to 8 `results`, closest in meaning first: tasks of any project in the workspace (the fields of `list_tasks`, plus `project`), and earlier `@agent` questions with their answers (`project`, `date`, `askedBy`, `question`, `answer`); each with `type` and `similarity`. `notSearched` counts texts that have no vector yet |
| `list_projects` | none | `total`, and up to 100 `projects` of the workspace with name, description (first 300 characters), `isOpen`, and task counts: `todo`, `inProgress`, `done`, `overdue` |
| `list_members` | none | `total`, and up to 100 `members` of the workspace with name, `isOwner`, `isAsker`, and unfinished tasks in the open project and in the whole workspace |
| `propose_new_task` | `title` (required), `description`, `assignee` (a member's name, or "me"), `dueDate`, `status`, `project` | adds a proposal; tells the AI it is not saved |
| `propose_task_change` | `task` (required, its current title), `newTitle`, `description`, `assignee`, `removeAssignee`, `dueDate`, `removeDueDate`, `status`, `project` | the same |
| `propose_task_delete` | `task` (required, its current title), `project` | the same; one per question |

The proposing tools refuse a name or title that matches nobody, nothing or more than one, and a change that changes nothing.

Tools take no workspace, project or user id. The server fixes all three from the checked request. A project is named, and looked up in that workspace only.

## How `search` works

1. Tasks (title and description) and `@agent` exchanges each have a **vector** in the `SearchVector` table: 768 numbers for their meaning, made by `gemini-embedding-001`.
2. A search first makes the vectors that are missing or whose text has changed, at most 100 per search.
3. The query gets a vector too, and pgvector returns the closest ones in the workspace.
4. The agent reads those texts and answers from them.

There is always a closest match, so the agent has to judge whether it fits. If the embedding API fails, the agent is told to use `list_tasks` instead.

## `@agent` in the project chat

A chat message (`message:send`) that contains `@agent` as its own word is also sent to the agent. The answer arrives seconds later as a normal `message:new`, saved in the history, with `sender: null` and `agentReplyTo` (see `messages.md`).

- It only gets the reading tools (`list_*` and `search`): everyone reads the chat, so an approval there wouldn't say whose it is. For changes it points to the Ask AI box.
- It remembers the last 5 `@agent` messages of the past hour in that project, with their answers. It never sees other chat messages.
- The limits above are shared with the Ask AI box. Over a limit, or when Gemini fails, it says so in the chat.
- No notification is sent for the answer.

## What is sent to Google

The question, the remembered turns, today's date and the week ahead, and what the tools return (task and project text, and member names). From the chat, only messages with `@agent`, with their writer's name. The first search also sends every task in the workspace, and every `@agent` exchange, to make the vectors. Never account emails, ids, other chat messages or tokens. **On the free tier Google may use this content to improve its products**, so don't put anything confidential in tasks while using a free key. The Ask AI box always says so, and the chat does while a message with `@agent` is being typed.
