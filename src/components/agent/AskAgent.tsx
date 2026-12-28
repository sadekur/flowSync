"use client";

import { useState, type FormEvent } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import type { AgentAnswer } from "@/types/api";

function errorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "Something went wrong";
  // Production hides the details of every 5xx.
  return err.message === "Internal Server Error" ? "The AI assistant isn't available right now." : err.message;
}

/** `list_tasks (overdueOnly)`: the tool that ran, with the filters it used. */
function describeStep({ tool, input }: AgentAnswer["steps"][number]): string {
  const filters = Object.entries(input)
    .filter(([, value]) => value !== false)
    .map(([key, value]) => (value === true ? key : `${key}: ${String(value)}`));
  return filters.length > 0 ? `${tool} (${filters.join(", ")})` : tool;
}

// Asks the read-only agent one question about this project. Each question
// stands alone: earlier ones aren't sent along.
export function AskAgent({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AgentAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setResult(null);
    setPending(true);

    try {
      setResult(
        await apiFetch<AgentAnswer>(`/api/workspaces/${workspaceId}/projects/${projectId}/ask`, {
          method: "POST",
          body: JSON.stringify({ question, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Ask AI</h2>
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          aria-label="Question about this project"
          placeholder="What's overdue in this project?"
          maxLength={500}
          required
          className="flex-1 rounded-md border border-black/15 px-3 py-1.5 text-sm dark:border-white/15 dark:bg-transparent"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-black/15 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-white/15"
        >
          {pending ? "Thinking…" : "Ask"}
        </button>
      </form>
      <div aria-live="polite">
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {result && (
          <div className="rounded-lg border border-black/10 px-4 py-3 dark:border-white/10">
            <p className="text-sm whitespace-pre-wrap">{result.answer}</p>
            {result.steps.length > 0 && (
              <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                Tools used: {result.steps.map(describeStep).join(" → ")}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
