"use client";

import { useState, type FormEvent } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import { ProposalCard } from "./ProposalCard";
import type { AgentAnswer } from "@/types/api";

function errorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "Something went wrong";
  // Production hides the details of every 5xx.
  return err.message === "Internal Server Error" ? "The AI assistant isn't available right now." : err.message;
}

/** `list_tasks (overdueOnly)`: the tool that ran, with the filters it used. */
function describeStep({ tool, input }: AgentAnswer["steps"][number]): string {
  // A proposal's details are on its own card.
  if (tool.startsWith("propose_")) return tool;
  const filters = Object.entries(input)
    .filter(([, value]) => value !== false)
    .map(([key, value]) => (value === true ? key : `${key}: ${String(value)}`));
  return filters.length > 0 ? `${tool} (${filters.join(", ")})` : tool;
}

// Asks the agent one question about this project, or for a task to be created or
// changed, which it can only propose. Each question stands alone: earlier ones
// aren't sent along.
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
          aria-label="Question or request about this project"
          placeholder="What's overdue? Or: create a task…"
          maxLength={500}
          required
          className="min-w-0 flex-1 field"
        />
        <button
          type="submit"
          disabled={pending}
          className="btn"
        >
          {pending ? "Thinking…" : "Ask"}
        </button>
      </form>
      <div aria-live="polite">
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {result && (
          <div className="panel px-4 py-3">
            <p className="text-sm whitespace-pre-wrap">{result.answer}</p>
            {result.steps.length > 0 && (
              <p className="mt-2 text-xs text-muted">
                Tools used: {result.steps.map(describeStep).join(" → ")}
              </p>
            )}
          </div>
        )}
        {result?.proposals.map((proposal, index) => (
          <ProposalCard key={index} workspaceId={workspaceId} projectId={projectId} proposal={proposal} />
        ))}
      </div>
    </section>
  );
}
