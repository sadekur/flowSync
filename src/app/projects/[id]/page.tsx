import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { serverFetch } from "@/lib/server-fetch";
import { AppHeader } from "@/components/layout/AppHeader";
import { StoreHydrator } from "@/store/StoreHydrator";
import { CreateTaskForm } from "@/components/tasks/CreateTaskForm";
import { TaskList } from "@/components/tasks/TaskList";
import { ProjectLiveStatus } from "@/components/projects/ProjectLiveStatus";
import { PresenceList } from "@/components/projects/PresenceList";
import { AskAgent } from "@/components/agent/AskAgent";
import { ChatPanel } from "@/components/chat/ChatPanel";
import type { MessagePage, Project, Task, User, Workspace } from "@/types/api";

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { id: projectId } = await params;
  const { workspace: workspaceId } = await searchParams;

  if (typeof workspaceId !== "string") {
    notFound();
  }

  const [projectRes, tasksRes, workspaceRes, messagesRes] = await Promise.all([
    serverFetch(`/api/workspaces/${workspaceId}/projects/${projectId}`),
    serverFetch(`/api/workspaces/${workspaceId}/projects/${projectId}/tasks`),
    serverFetch(`/api/workspaces/${workspaceId}`),
    serverFetch(`/api/workspaces/${workspaceId}/projects/${projectId}/messages`),
  ]);

  if (!projectRes.ok || !workspaceRes.ok) {
    notFound();
  }

  const { project } = (await projectRes.json()) as { project: Project };
  const { tasks } = tasksRes.ok ? ((await tasksRes.json()) as { tasks: Task[] }) : { tasks: [] };
  const { workspace } = (await workspaceRes.json()) as { workspace: Workspace };
  const messagePage: MessagePage = messagesRes.ok
    ? ((await messagesRes.json()) as MessagePage)
    : { messages: [], hasMore: false };

  // GET /api/workspaces/:id returns members populated with name/email
  // (see workspace.controller.ts) — filter out the theoretical string case
  // defensively since the shared `Workspace` type also covers unpopulated use.
  const members = workspace.members.filter((m): m is User => typeof m !== "string");

  return (
    <div className="flex flex-1 flex-col">
      <StoreHydrator user={user} />
      <AppHeader user={user} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6">
        <div>
          <nav className="mb-2 flex items-center justify-between gap-4 text-sm text-muted">
            <Link href="/dashboard" className="underline underline-offset-2 hover:text-foreground">
              ← {workspace.name}
            </Link>
            {/* Members and invites live on the workspace's page. */}
            <Link
              href={`/workspaces/${workspace.slug}`}
              className="btn py-1.5 text-foreground"
            >
              {(typeof workspace.owner === "string" ? workspace.owner : workspace.owner._id) === user._id
                ? `Members & invites (${members.length})`
                : `Members (${members.length})`}
            </Link>
          </nav>
          <div className="flex items-center justify-between gap-4">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">{project.name}</h1>
            {/* Canonical _id, not the URL slug — the socket room is keyed by id. */}
            <ProjectLiveStatus projectId={project._id} />
          </div>
          {project.description && (
            <p className="mt-1 text-sm text-muted">{project.description}</p>
          )}
          {/* Fixed height: the list only appears once the live connection is up. */}
          <div className="mt-3 min-h-5">
            <PresenceList projectId={project._id} members={members} currentUserId={user._id} />
          </div>
        </div>

        {/* Canonical _id, not the URL slug: the store and socket events are
            keyed by id (see DECISIONS.md). */}
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <section className="flex min-w-0 flex-col gap-4">
            <h2 className="text-lg font-semibold">Tasks</h2>
            <CreateTaskForm workspaceId={workspaceId} projectId={project._id} members={members} />
            <TaskList workspaceId={workspaceId} projectId={project._id} members={members} initialTasks={tasks} />
          </section>

          <div className="flex min-w-0 flex-col gap-8">
            <AskAgent key={project._id} workspaceId={workspaceId} projectId={project._id} />
            <ChatPanel
              workspaceId={workspaceId}
              projectId={project._id}
              currentUserId={user._id}
              members={members}
              initialMessages={messagePage.messages}
              initialHasOlder={messagePage.hasMore}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
