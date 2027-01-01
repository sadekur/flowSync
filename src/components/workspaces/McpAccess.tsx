"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { API_URL, apiFetch, ApiError } from "@/lib/client-api";
import type { McpKey } from "@/types/api";

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/** What to paste into the AI app. The website and the API share an address, except in development. */
function setupTexts(key: string): { label: string; text: string }[] {
  const url = `${API_URL || window.location.origin}/api/mcp`;
  const config = { mcpServers: { flowsync: { url, headers: { Authorization: `Bearer ${key}` } } } };
  return [
    {
      label: "Claude Code: run this in a terminal",
      // User scope: the default only works in the folder where the command was run.
      text: `claude mcp add --scope user --transport http flowsync ${url} --header "Authorization: Bearer ${key}"`,
    },
    { label: "Cursor: put this in ~/.cursor/mcp.json", text: JSON.stringify(config, null, 2) },
  ];
}

// Access keys for AI apps that read this workspace over MCP. Everybody manages
// their own. A new key is only in this component's state: leaving the page loses it.
export function McpAccess({ workspaceId, mcpKeys }: { workspaceId: string; mcpKeys: McpKey[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ key: string; mcpKey: McpKey } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const basePath = `/api/workspaces/${workspaceId}/mcp-keys`;

  async function run(what: string, action: () => Promise<void>): Promise<void> {
    setError(null);
    setBusy(what);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  function handleCreate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run("create", async () => {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      setCreated(await apiFetch(basePath, { method: "POST", body: JSON.stringify({ name: name.trim(), timeZone }) }));
      setCopied(null);
      setName("");
    });
  }

  const deleteKey = (mcpKey: McpKey) =>
    run(mcpKey._id, async () => {
      await apiFetch(`${basePath}/${mcpKey._id}`, { method: "DELETE" });
      if (created?.mcpKey._id === mcpKey._id) setCreated(null);
    });

  async function copy(label: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setError("Couldn't copy. Select the text and copy it yourself.");
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="font-medium">Connect an AI app (MCP)</h2>
        <p className="text-sm text-muted">
          Ask Claude Code, Cursor or another AI app about this workspace. It can read projects, tasks, members&apos;
          names and earlier @agent answers, but can&apos;t change anything. What it reads goes to that app&apos;s AI
          company.
        </p>
      </div>

      <form onSubmit={handleCreate} className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Name for the access key"
          placeholder="Claude on my laptop"
          maxLength={60}
          required
          className="min-w-0 flex-1 field"
        />
        <button type="submit" disabled={busy === "create"} className="btn">
          {busy === "create" ? "Creating…" : "Create access key"}
        </button>
      </form>

      {created && (
        <div role="status" className="panel flex flex-col gap-3 px-4 py-3">
          <p className="text-sm font-medium">
            Copy this now. For safety, the key in it won&apos;t be shown again. Keep it private, like a password.
          </p>
          {setupTexts(created.key).map(({ label, text }) => (
            <div key={label} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted">{label}</p>
                <button
                  type="button"
                  onClick={() => void copy(label, text)}
                  aria-label={`Copy for ${label.split(":")[0]}`}
                  className="btn px-2.5 py-1 text-xs"
                >
                  {copied === label ? "Copied" : "Copy"}
                </button>
              </div>
              <pre className="rounded-md bg-accent-soft px-3 py-2 text-xs break-all whitespace-pre-wrap">{text}</pre>
            </div>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {mcpKeys.length > 0 && (
        <ul aria-label="Your access keys" className="flex flex-col panel divide-y divide-line">
          {mcpKeys.map((mcpKey) => (
            <li key={mcpKey._id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm">{mcpKey.name}</p>
                <p className="text-xs text-muted">
                  {mcpKey.lastUsedAt ? `Last used ${formatDate(mcpKey.lastUsedAt)}` : "Never used"}, expires{" "}
                  {formatDate(mcpKey.expiresAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void deleteKey(mcpKey)}
                disabled={busy === mcpKey._id}
                aria-label={`Delete the access key ${mcpKey.name}`}
                className="btn px-2.5 py-1 text-xs"
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
