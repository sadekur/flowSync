# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Project

FlowSync — a real-time team collaboration platform (auth, workspaces/projects, tasks, chat, presence, notifications) built as a learning project for Socket.IO, Redis, and PostgreSQL (MongoDB until 2026-12-28) on a Next.js + Express stack. It is being built one guideline step at a time (see `PLANNING.md`), pausing for review after each step — don't jump ahead to future steps unless asked.

Read these before making non-trivial changes:
- `PLANNING.md` — MVP scope and the 13 build steps (current step lives in `PROGRESS.md`)
- `DECISIONS.md` — the *why* behind architecture/security choices, recorded per step as it's built
- `PROGRESS.md` — what's done, what's next
- `docs/api/*.md` — per-endpoint API docs (add one per new route)

When you complete a step or make an architectural/security decision, update `PROGRESS.md` and `DECISIONS.md` accordingly, and add an API doc under `docs/api/` for any new endpoint — this is the established pattern, not optional cleanup.

A terse kickoff like "start" means: begin the next step listed under "Next Steps" in `PROGRESS.md`, and work out the plan for it from `PLANNING.md`. Before starting a new step, check that `docs/api/` still matches the implementation (routes, controllers, validators, services, middleware, socket handlers) and fix any drift first.

## Repo layout

Flat single-package repo — the Next.js app *is* the repo root, not a `frontend/` subfolder (Next.js requires its config co-located with the app).

```
flowSync/
├── package.json                # single manifest for both frontend and backend
├── .env / .env.example         # single env file for both apps (backend-only vars + NEXT_PUBLIC_* side by side)
├── tsconfig.json                # the ONLY tsconfig.json in the repo — it's Next's, excludes backend/
├── next.config.ts, postcss.config.mjs, eslint.config.mjs
├── src/, public/                # the Next.js app (App Router)
├── backend/src/                 # Express + Socket.IO API — no config file of its own (see below)
│   ├── config/                  # env.ts (dotenv+zod), db.ts (Prisma client), redis.ts (ioredis)
│   ├── generated/prisma/        # generated Prisma client (gitignored; `postinstall` creates it)
│   ├── controllers/, routes/, services/, middleware/, validators/, utils/, types/
│   └── sockets/handlers/        # Socket.IO event handlers (added from Step 6 onward)
├── backend/tests/               # Vitest: setup/env.ts (test DB guard), helpers/ (server, api client, sockets), *.test.ts
├── src/test/                    # frontend test helpers: fakeSocket.ts, factories.ts, render.tsx (component tests sit next to the code as *.test.tsx)
├── vitest.config.mts            # two projects: backend (node, files serial) + frontend (jsdom)
├── vercel.json                  # Vercel Services: `web` (Next.js) + `api` (Express, entry backend/src/vercel.ts), both root "."
├── Dockerfile, docker-compose.yml, deploy/   # self-hosting: one image, Nginx (TLS + headers) in front, Postgres, Redis
├── prisma/, prisma.config.ts    # schema.prisma, migrations (committed SQL), Prisma CLI config
└── docs/api/                    # one .md per REST endpoint
```

**The backend has three entry points, all built on `createHttpServer()` (`backend/src/httpServer.ts`), so they wire the app identically:**
- `server.ts` connects, then listens on `PORT`. Used by dev, `start:backend` and Docker.
- `vercel.ts` exports the `http.Server` for Vercel Functions and connects at module load.
- `backend/tests/helpers/server.ts` is the test harness.

Change the wiring in `httpServer.ts`, not in an entry.

`backend/` has **no `tsconfig.json`, no `package.json`**. `npm run build:backend` / `typecheck:backend` invoke `tsc` directly with compiler options as CLI flags, against a file list from `find backend/src -name '*.ts'` (see `package.json` scripts) — `find` is used instead of a shell glob because the POSIX `sh` npm scripts run under doesn't support `**`.

## Commands

Run from the repo root.

| Command | Purpose |
|---|---|
| `npm run dev:frontend` | Next.js dev server |
| `npm run dev:backend` | Express + Socket.IO dev server (`tsx watch backend/src/server.ts`) |
| `npm run build:frontend` | Production Next.js build |
| `npm run build:backend` | Compiles `backend/src/**/*.ts` → `backend/dist` (gitignored) |
| `npm run start:frontend` | Start built Next.js app |
| `npm run start:backend` | Run compiled backend (`node backend/dist/server.js`) |
| `npm run lint:frontend` | ESLint on `src/` only (backend is excluded — different runtime, see `eslint.config.mjs`) |
| `npm run typecheck:backend` | Same discovery/flags as `build:backend`, with `--noEmit` |
| `npm test` | Every test (Vitest, ~30 s). `test:backend` / `test:frontend` run one project, `test:watch` watches |
| `npm run eval` | The AI's exam (`backend/evals/`): real Gemini, made-up data in the test database, ~5 min. `npm run eval -- delete` runs the questions with "delete" in the name |
| `npm test -- backend/tests/auth.test.ts -t "duplicate email"` | One file, or one test by name |

**On Windows, `build:backend` / `typecheck:backend` need a POSIX script shell.** npm defaults to `cmd.exe` there, and those scripts then fail with `'f' is not recognized`. Run them as `npm run typecheck:backend --script-shell="$(which bash)"` from the Bash tool, or set it once with `npm config set script-shell "C:\Program Files\Git\bin\bash.exe"`.

There is no `lint:backend` or `typecheck:frontend`. For the frontend (and its `*.test.tsx`), use `npx tsc --noEmit -p tsconfig.json`. `typecheck:backend` covers only `backend/src`, not `backend/tests`.

**Deploying (Vercel project `sadekurs-projects/flowsync`, linked in `.vercel/`, connected to GitHub):**
- **Production deploys only from the `release` branch.** Run `git push origin master:release`, and production updates by itself.
- Every other branch is excluded by `git.deploymentEnabled: {"**": false, "release": true}` in `vercel.json`, so the auto-commit pushes to `master` never deploy.
- Never check out `release` and edit there: the auto-commit tool would deploy every save.
- Manual CLI deploys still work as a fallback:
- Use `npx vercel@65.12.1 …`, not the older global CLI, which predates Services.
- `vercel build --prod` reproduces the cloud build locally, and is the quickest check that `vercel.json` and the API entry still bundle.
- Then deploy with `vercel deploy --prod`.

Vercel's builder type-checks from the entry file, so any global `.d.ts` must be reachable from it (see the `/// <reference>` in `app.ts`). Production is live at https://flowsync-eight.vercel.app, with everything pinned to `bom1` (Mumbai) via `"regions"`. That's next to the Upstash Redis; keep new resources in that region. The one exception is Postgres (see `DECISIONS.md`): Neon has no Mumbai region, so it's in Singapore (`sin1`), and every query pays that round trip; avoid chains of sequential queries. Production env vars live in Vercel (`vercel env ls`): `DATABASE_URL` / `DATABASE_URL_UNPOOLED` (Neon Marketplace integration `flowsync-postgres`, free plan; production and preview share the one database, so a preview deploy also migrates production's), `MONGO_URI` (only for the pre-Postgres version), `REDIS_URL` (Upstash Marketplace integration, free plan), and the JWT secrets as Secrets. `CORS_ORIGIN`, `COOKIE_DOMAIN` and `NEXT_PUBLIC_*` stay **unset** there: the deploy is same-origin.

**Tests never use `.env`'s database.** `backend/tests/setup/env.ts` points the backend at a local `flowsync_test` Postgres database and Redis DB 15, wiping both before each test. It refuses to run against anything non-local, a database not named `*_test`, or Redis DB 0 (override with `TEST_DATABASE_URL` / `TEST_REDIS_URL`). `setup/migrate.ts` applies the real migrations first. Backend tests start the real app via `backend/tests/helpers/server.ts`. Use `createFixture()` (owner + member + outsider sharing one workspace/project) and `helpers/sockets.ts` instead of hand-rolling cookies or socket headers. Frontend tests mock `socket.io-client` with `src/test/fakeSocket.ts` and `@/lib/client-api`'s `apiFetch`, around a real `makeStore()`. Under `NODE_ENV=test` (set only by that setup file), bcrypt uses cost 4.

Backend dev requires Redis running locally on port 6379 and a reachable PostgreSQL with pgvector (`DATABASE_URL`, setup in `README.md`; on this machine the apt package on port 5433, while the snap one on 5432 belongs to other projects); `connectRedis()`/`connectDB()` in `backend/src/server.ts` fail fast and loudly on startup if either is unreachable. Where that Redis comes from depends on the dev machine:
- **Linux:** the `redis-server` systemd service (apt package). Check it with `systemctl is-active redis-server`, CLI `redis-cli`.
- **Windows:** **Memurai**, a Redis-compatible Windows service that auto-starts; CLI `"C:\Program Files\Memurai\memurai-cli.exe"`. If it's missing (e.g. after a Windows reinstall), install the MSI elevated: `winget install Memurai.MemuraiDeveloper --silent` fails with installer error 1603 without admin rights.

**How a step is verified:**
- `npm test`. Add tests for new behaviour alongside the code.
- Where it matters, a live run against the real dev backend (curl / scripted `socket.io-client`). Prefix throwaway users with something like `s7test-` so cleanup can match them exactly.
- A **browser check after every implementation** (the user's standing request), at least confirming the app still loads with no new console errors.

Browser automation must not register or log in accounts, so check the pages that need no login directly. Leave the logged-in pass to the user and mark it pending in `PROGRESS.md`.

**Dev and production use separate databases.** `DATABASE_URL` in `.env` is a local PostgreSQL; production's is set in Vercel. The local one also holds the human user's own workspaces/projects: when live-verifying a step, create throwaway users/data and delete only those afterwards.

**The old MongoDB Atlas database is kept, unused by this code.** It holds the user's data from before the migration (copied into production's Postgres on 2026-12-28, but not into the local one). Production moved to Postgres on 2026-12-28. Don't write to Atlas; `MONGO_URI` stays in Vercel only so a rollback to the old version works, until the user says to remove it.

## Architecture

```
Browser → Next.js (Server + Client Components) → Express API + Socket.IO → Redis (presence/cache/pub-sub) → PostgreSQL (persistent data)
```

- **PostgreSQL** — permanent data via Prisma 7 (`prisma/schema.prisma`, client in `config/db.ts`). Import types and enums from `backend/src/generated/prisma/client`.
  - Ids are lowercase UUIDv7: time-ordered, which message paging and the Redux sort order rely on. Check `isId()` / `idSchema` (`utils/ids.ts`) before querying with a client-supplied id, because Postgres errors on a malformed uuid.
  - Rows never go to a client directly. `utils/dto.ts` maps them to the wire format, which keeps `_id`, `project`, `assignee`, ….
  - `passwordHash` is omitted from every query by default; only `login` opts in.
  - Schema change: edit `schema.prisma`, run `npm run db:migrate -- --name <what>`, commit the SQL. Never edit an applied migration.
- **Redis** (`ioredis`, `lazyConnect: true`): presence, rate limiting, cache-aside, and the Socket.IO Redis adapter, which runs on its own `pubClient`/`subClient` in `config/redis.ts`. Presence lives *only* in Redis, never Postgres. All shared state is in Redis, never process memory, so any number of backend instances can run side by side (`PORT=4001 npx tsx backend/src/server.ts` starts a second one locally).
- **Caching** uses `cacheAside` / `invalidateCache` / `cacheKeys` from `backend/src/utils/cache.ts`. Cached values are plain JSON DTOs, never Prisma rows. The service that does a database write deletes every key it made stale, right after the write. If you add a write that changes workspace membership, a workspace list, or a project's existence, invalidate the matching keys. The socket membership check (`sockets/membership.ts`) reads from this cache, so a missed invalidation is a security bug, not just stale UI. REST loaders (`loadWorkspace` etc.) deliberately stay uncached.
- **Socket.IO** — real-time layer for chat, task updates, typing, presence, notifications; authenticated off the same httpOnly session cookie as the REST API. Server: `backend/src/sockets/` (`index.ts` wiring + exact-Origin check, `auth.ts` handshake auth, `handlers/*` per feature, `types.ts` event types, hand-mirrored in `src/types/socket.ts`). Client: `src/store/socketMiddleware.ts`. Event contract: `docs/api/sockets.md`. Rooms are keyed by id (`project:{_id}`), never slug.
- **Email** goes through `sendMail()` in `backend/src/utils/mailer.ts`:
  - **Transport:** nodemailer over `SMTP_URL`. Dev uses the Mailtrap sandbox, which catches everything and delivers nothing. Production uses Brevo's relay, and `MAIL_FROM` must be a sender verified in Brevo.
  - **Tests:** mail is captured in `testOutbox`; read links from there.
  - **Templates** live in `utils/emails.ts`.
  - **Links** are built from `appUrl` (`config/env.ts`), never from the request's `Host`.
  - **Emailed tokens** (reset, verification) are stored only as sha256 (the `AuthToken` table), with a `purpose` that every redeem filters on. They are issued and redeemed through the helpers in `auth.service.ts` (the row delete decides which of two racing redeems wins) and sent in the URL fragment (`#token=`), which pages read with `src/lib/useHashToken.ts`.
  - **Email verification** is a banner (`EmailVerificationBanner`), never a lockout: don't gate API access on `emailVerifiedAt`.
- **AI agent** (`backend/src/agent/`): `loop.ts` is the handwritten Gemini tool loop (`@google/genai`, Interactions API), `tools.ts` the tools. Tools get the workspace, project and user from `AgentContext` (the checked request), never from the model's input, and return only what an answer needs. No tool writes: the `list_*` tools and `search` read, and the `propose_*` tools (`proposals.ts`) return a proposal that the browser sends to the normal task routes once the user clicks Approve (`ProposalCard.tsx`). Keep it that way: the only thing `agent/` may write is its own chat reply (`chat.ts`, for `@agent` messages, where only the reading tools are available) and the search vectors (`search.ts`, table `SearchVector`: made lazily just before a search, rebuildable, raw SQL because Prisma can't handle the `vector` type). Names from the model become ids in `lookup.ts`, inside the asker's workspace. Tests script a fake Gemini API over HTTP (`backend/tests/agent.test.ts`); never call the real one from tests. Whether the real model behaves is checked by `npm run eval` instead (not at the same time as `npm test`: same database). Run it after changing a prompt, a tool description or the model, and add a case to `backend/evals/cases.ts` for every new tool or mistake found.
- **MCP** (`backend/src/mcp/server.ts`, `/api/mcp`): the agent's reading tools for other AI apps, run through the same `runTool()`, with `projectId: null` in `AgentContext`. Opened by a per-person, per-workspace access key (`McpKey`, hash only), never by cookies. Keep it read-only. A new reading tool in `agent/tools.ts` must be added there by hand. Tests use a real MCP client (`backend/tests/mcp.test.ts`).
- **`http.createServer(app)`** is used in `server.ts` instead of `app.listen()` directly specifically so Socket.IO can attach to the same server later without touching that file.

### Backend request pipeline

`app.ts` mounts every router at `/api`. Each route is a chain of reusable middleware ahead of a thin controller → service:

`requireAuth` (verifies access-token cookie, sets `req.userId`) → `requireCsrf` (mutations only) → `asyncHandler(loadWorkspace | loadProject | loadTask)` (attaches the doc to `req`, 404 if missing) → `requireWorkspaceMember` / `requireWorkspaceOwner` → `asyncHandler(controller)` → `services/*`.

- Throw `ApiError(status, message)` (from `middleware/errorHandler.ts`) for expected failures; zod validators' `ZodError`s are turned into `400` with per-field `issues` by the same handler. Wrap every async handler/middleware in `asyncHandler`.
- Workspace/project URL params accept **either an id or a slug** — `idOrSlugFilter` in `middleware/membership.ts` resolves both, so routes and controllers don't care which the frontend linked to. Slugs are generated once at creation (`utils/slug.ts`) and never change on rename.
- `req.workspace` / `req.project` / `req.task` / `req.userId` are typed via `backend/src/types/express.d.ts`.
- Cascading deletes are the database's job (`onDelete: Cascade` in `schema.prisma`). When you add a model that references a workspace, project or task, declare the relation with it, and index the foreign key.

### Socket event pipeline

Socket handlers don't go through Express middleware, so each mutating handler repeats the same guards itself (see `sockets/handlers/message.handlers.ts`):

zod `safeParse` the payload → `isRateLimited(key, limit, windowSeconds)` (`utils/rateLimit.ts`, Redis-backed, per user across all sockets) → `findProjectForMember(projectId, userId)` (`sockets/membership.ts`, the socket version of `loadProject` + `requireWorkspaceMember`) → service call → `socket.nsp.to(projectRoom(id)).emit(...)` → `ack({ ok, ... })` wrapped in `safeAck`.

- Membership is re-checked on **every write**, not only at `project:join`, so a user removed from the workspace can't keep posting from a room they're still in.
- "Doesn't exist" and "not a member" get the same response (`Project not found`), so ids can't be probed.
- Broadcasts use namespace-level emit, so the sender's own tabs receive the event too. The client dedupes against the ack by `_id`.
- Socket handlers accept ids only, not slugs.
- Not every real-time event starts on a socket. Task create/update/delete are REST writes. `task.controller.ts` and `notification.service.ts` broadcast them through `sockets/emitter.ts` (`emitTaskCreated`, `emitNotification`, …). That module holds `io`, which `server.ts` registers with `setIo()` once the socket server exists, and it is `null` before then and after shutdown, so the broadcast is silently skipped. `task:*` payloads are the same `TaskDto` as the REST response. Notifications go to the per-user room `userRoom(id)`, which every socket joins at connection (`sockets/index.ts`), not to a project room.
- Services return explicit DTOs (e.g. `MessageDto`). Frontend copies of these shapes live in `src/types/api.ts` and `src/types/socket.ts` and are kept in sync by hand. Update both sides together.

### Frontend ↔ API

- **Server Components** read via `src/lib/server-fetch.ts` / `src/lib/session.ts`, which forward the incoming request's cookies to the Express API.
- **Client Components** call `apiFetch` in `src/lib/client-api.ts`: talks to `NEXT_PUBLIC_API_URL` directly with `credentials: "include"` and copies the `csrfToken` cookie into `X-CSRF-Token` on every non-GET — the client side of the double-submit check in `backend/src/middleware/csrf.ts`. After a mutation, pages refresh via `router.refresh()`.
- Redux store is created per request via `makeStore()` (`src/store/index.ts`), never a module singleton — a singleton would leak one user's state to another in the shared Next.js server process.
- **Dev is cross-origin, deploys are same-origin.** In dev, Next runs on :3000 and the API on :4000, using `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_SOCKET_URL`, `CORS_ORIGIN` and `COOKIE_DOMAIN=localhost`. On Vercel and docker-compose, one origin routes `/api` and `/socket.io` to the backend. There, all four are unset, the browser calls relative URLs, and cookies are host-only. Server Components still need an absolute URL, so `server-fetch.ts` uses `BACKEND_INTERNAL_URL` (the Vercel service binding or `http://api:4000`), falling back to `NEXT_PUBLIC_API_URL`. The socket Origin check (`isAllowedOrigin`) accepts `CORS_ORIGIN` *or* same-origin.
- The Socket.IO client is **WebSocket-only** (`transports: ["websocket"]`), because Vercel Functions can't serve long-polling. On Vercel, sockets also drop at the function's max duration, and the reconnect / re-join / catch-up path handles it.

### Security model (enforced incrementally as each piece is built — see `DECISIONS.md` for full rationale)

- Auth: JWT access (~15m) + refresh (~7d) as `httpOnly` + `Secure` + `SameSite=Strict` cookies only — never in a JSON body or `localStorage`. Redux only ever holds the decoded user profile, never a raw token.
- State-changing REST routes need CSRF protection beyond `SameSite=Strict` (custom header, e.g. `X-CSRF-Token` double-submit).
- `helmet` CSP (`default-src 'self'`, `frame-ancestors 'none'`, no `unsafe-inline`/`unsafe-eval`) + equivalent headers repeated at Nginx in prod (Step 13) as defense in depth.
- CORS allowlists exactly `CORS_ORIGIN`, `credentials: true`, never a wildcard.
- Secrets stay backend-`.env`-only; only `NEXT_PUBLIC_*` vars reach the frontend bundle — never put a secret-shaped value in one.
- File storage (post-MVP): bucket stays private; all upload/download proxies through the backend or uses short-lived pre-signed URLs. Never expose bucket credentials to the client.

### Frontend conventions (from Step 5 onward)

- Route segments are Server Components fetching with the forwarded httpOnly cookie; a thin `StoreHydrator` client boundary seeds Redux from server-fetched props.
- Redux Toolkit owns auth/UI/real-time-synced entities; `createEntityAdapter` normalizes tasks/messages/notifications by id.
- A single `socketMiddleware` is the only code that touches the Socket.IO client, translating server events into dispatched actions.
- List-item presentational components (`TaskCard`, `MessageBubble`, etc.) are `React.memo`-wrapped so socket-driven updates don't cascade into full-list re-renders.

## Conventions specific to this repo

- One root `package.json`, one root `.env`/`.env.example`, one `tsconfig.json` for the whole repo — do not create a second one anywhere (including inside `backend/`).
- `next.config.ts` and `backend/src/config/env.ts` each independently load the root `.env` via `dotenv` with `quiet: true` (suppresses dotenv's promotional console tip; verified benign against the public npm registry hash) — keep both loaders if you touch either file.
- `backend/src/config/env.ts` validates `process.env` with a `zod` schema and calls `process.exit(1)` with a per-field message on failure — extend this schema (not ad-hoc `process.env` reads) when adding new required env vars, and update `.env.example` in the same change.
- Every file change in this repo is auto-committed and pushed to `github.com/sadekur/flowSync` by a tool outside this session — this is expected/intentional, not something to investigate or undo.
