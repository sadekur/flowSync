"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import { ProposalCard, proposalKey, summarizeProposal, type Decision, type Outcome } from "./ProposalCard";
import type { AgentAnswer } from "@/types/api";

/** Earlier turns sent with a question. The API accepts at most 5. */
const REMEMBERED_TURNS = 5;

interface Turn extends AgentAnswer {
  question: string;
  /** By index in `proposals`; undefined while it waits for the user. */
  outcomes: (Outcome | undefined)[];
}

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

/** What the agent gets to remember of a turn, within the API's length limits. */
function toHistory({ question, answer, proposals, outcomes }: Turn) {
  const outcome = proposals.map((proposal, i) => summarizeProposal(proposal, outcomes[i])).join("\n");
  return { question, answer: answer.slice(0, 4000), ...(outcome ? { outcome: outcome.slice(0, 3000) } : {}) };
}

// A conversation with the agent about the workspace, or a request to create,
// change or delete a task, which it can only propose. The conversation lives in
// this component only: a reload clears it.
export function AskAgent({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  // Show the newest turn; not on a decision, which would move the card away.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [turns.length, asking]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const asked = question.trim();
    if (!asked || asking !== null) return;
    setError(null);
    setQuestion("");
    setAsking(asked);

    try {
      const result = await apiFetch<AgentAnswer>(`/api/workspaces/${workspaceId}/projects/${projectId}/ask`, {
        method: "POST",
        body: JSON.stringify({
          question: asked,
          history: turns.slice(-REMEMBERED_TURNS).map(toHistory),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      const newKeys = new Set(result.proposals.map(proposalKey));
      setTurns((prev) => [
        // A corrected proposal takes the place of the one it corrects.
        ...prev.map((turn) => ({
          ...turn,
          outcomes: turn.proposals.map(
            (proposal, i) => turn.outcomes[i] ?? (newKeys.has(proposalKey(proposal)) ? ("replaced" as const) : undefined),
          ),
        })),
        { ...result, question: asked, outcomes: [] },
      ]);
    } catch (err) {
      setError(errorMessage(err));
      // Give the question back, unless they're already typing another.
      setQuestion((current) => current || asked);
    } finally {
      setAsking(null);
    }
  }

  function recordDecision(turnIndex: number, proposalIndex: number, decision: Decision): void {
    setTurns((prev) =>
      prev.map((turn, i) => {
        if (i !== turnIndex) return turn;
        const outcomes = [...turn.outcomes];
        outcomes[proposalIndex] = decision;
        return { ...turn, outcomes };
      }),
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Ask AI</h2>
        {turns.length > 0 && (
          <button type="button" onClick={() => setTurns([])} disabled={asking !== null} className="btn py-1">
            Start over
          </button>
        )}
      </div>
      {(turns.length > 0 || asking !== null) && (
        <div
          ref={logRef}
          role="log"
          aria-label="Conversation with the AI"
          tabIndex={0}
          className="flex max-h-[32rem] flex-col gap-4 overflow-y-auto"
        >
          {turns.map((turn, turnIndex) => (
            <div key={turnIndex} className="flex flex-col gap-2">
              <Question text={turn.question} />
              <div className="panel px-4 py-3">
                <p className="text-sm break-words whitespace-pre-wrap">{turn.answer}</p>
                {turn.steps.length > 0 && (
                  <p className="mt-2 text-xs text-muted">Tools used: {turn.steps.map(describeStep).join(" → ")}</p>
                )}
              </div>
              {turn.proposals.map((proposal, index) => (
                <ProposalCard
                  key={index}
                  workspaceId={workspaceId}
                  openProjectId={projectId}
                  proposal={proposal}
                  replaced={turn.outcomes[index] === "replaced"}
                  onDecision={(decision) => recordDecision(turnIndex, index, decision)}
                />
              ))}
            </div>
          ))}
          {asking !== null && <Question text={asking} />}
        </div>
      )}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          aria-label="Question or request for the AI"
          aria-describedby="ask-ai-notice"
          placeholder={turns.length > 0 ? "Reply or ask something new" : "What's overdue? Or: create a task…"}
          maxLength={500}
          required
          className="min-w-0 flex-1 field"
        />
        <button type="submit" disabled={asking !== null} className="btn">
          {asking !== null ? "Thinking…" : "Ask"}
        </button>
      </form>
      {/* On the free Gemini tier, Google may use what it receives to improve its products. */}
      <p id="ask-ai-notice" className="text-xs text-muted">
        Your question, this workspace&apos;s tasks and its members&apos; names can be sent to Google Gemini. Google may
        use them to improve its products, so don&apos;t include private information.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

function Question({ text }: { text: string }) {
  return (
    <p className="max-w-[85%] self-end rounded-lg bg-accent-soft px-3 py-2 text-sm break-words whitespace-pre-wrap">
      {text}
    </p>
  );
}
