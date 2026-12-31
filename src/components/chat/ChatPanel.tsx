"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useAppDispatch, useAppSelector, useAppStore } from "@/store/hooks";
import {
  messagesHydrated,
  messagesReceived,
  olderMessagesLoaded,
  selectAllMessages,
  sendMessage,
} from "@/store/messagesSlice";
import { typingStart, typingStop } from "@/store/presenceSlice";
import { mentionsAgent } from "@/lib/agentMention";
import { AgentMark, MessageBubble } from "./MessageBubble";
import type { Message, MessagePage, User } from "@/types/api";

const MAX_LENGTH = 2000;
// Caps the reconnect catch-up at 5 × 50 messages; anything beyond that is
// still reachable by reloading the page.
const MAX_CATCH_UP_PAGES = 5;
// The server gives the AI 30 s, and always posts something. If nothing came by
// now, the reply was lost (e.g. a server restart).
const AGENT_WAIT_MS = 40_000;

/** Whether an "@agent" message is still waiting for its reply. */
function useAgentThinking(messages: Message[]): boolean {
  const [now, setNow] = useState<number | null>(null); // null while server-rendering
  const answered = new Set(messages.map((message) => message.agentReplyTo?._id));
  const askedAt = messages
    .filter((message) => message.sender && !answered.has(message._id) && mentionsAgent(message.text))
    .map((message) => Date.parse(message.createdAt));
  const newest = askedAt.length > 0 ? Math.max(...askedAt) : null;

  useEffect(() => {
    if (newest === null) return;
    const left = newest + AGENT_WAIT_MS - Date.now();
    const timers = [setTimeout(() => setNow(Date.now()), 0)];
    if (left > 0) timers.push(setTimeout(() => setNow(Date.now()), left + 50));
    return () => timers.forEach(clearTimeout);
  }, [newest]);

  return newest !== null && now !== null && now < newest + AGENT_WAIT_MS;
}

export function ChatPanel({
  workspaceId,
  projectId,
  currentUserId,
  members,
  initialMessages,
  initialHasOlder,
}: {
  workspaceId: string;
  // The project's id, not its slug — must match `message.project` on incoming events.
  projectId: string;
  currentUserId: string;
  members: User[];
  initialMessages: Message[];
  initialHasOlder: boolean;
}) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const basePath = `/api/workspaces/${workspaceId}/projects/${projectId}/messages`;

  // Until the hydrate effect has run, render the server-fetched page directly
  // so the first paint isn't an empty chat.
  const storeReady = useAppSelector((s) => s.messages.projectId === projectId);
  const storeMessages = useAppSelector(selectAllMessages);
  const storeHasOlder = useAppSelector((s) => s.messages.hasOlder);
  const messages = storeReady ? storeMessages : initialMessages;
  const hasOlder = storeReady ? storeHasOlder : initialHasOlder;

  const connected = useAppSelector((s) => s.socket.status === "connected");
  const inRoom = useAppSelector((s) => s.socket.joinedProjectId === projectId);

  // Who is typing, resolved to display names. The slice carries raw user ids
  // (the wire format); the page already fetched member names for the task
  // assignee dropdown, so no extra request is needed.
  const typingUserIds = useAppSelector((s) => s.presence.typingUserIds);
  const membersById = useMemo(() => new Map(members.map((member) => [member._id, member])), [members]);
  const typingNames = useMemo(
    () =>
      typingUserIds
        .filter((id) => id !== currentUserId)
        .map((id) => membersById.get(id)?.name)
        .filter((name): name is string => Boolean(name)),
    [typingUserIds, currentUserId, membersById],
  );
  const typingLabel =
    typingNames.length === 0
      ? ""
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : typingNames.length <= 3
          ? `${typingNames.join(", ")} are typing…`
          : "Several people are typing…";

  const agentThinking = useAgentThinking(messages);

  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  useEffect(() => {
    dispatch(messagesHydrated({ projectId, messages: initialMessages, hasOlder: initialHasOlder }));
  }, [dispatch, projectId, initialMessages, initialHasOlder]);

  // Every (re)join of the room — including the first — fetches whatever was
  // posted while this tab wasn't in it: between the server render and the
  // first join, or during a disconnect. Live events only cover the time in
  // the room.
  useEffect(() => {
    if (!inRoom) return;
    let cancelled = false;

    async function catchUp(): Promise<void> {
      for (let page = 0; page < MAX_CATCH_UP_PAGES; page++) {
        const state = store.getState().messages;
        if (cancelled || state.projectId !== projectId) return;

        const newestId = state.ids.at(-1);
        if (!newestId) {
          // Empty chat so far: the latest page is everything we're missing.
          const res = await apiFetch<MessagePage>(`${basePath}?limit=50`);
          if (!cancelled) dispatch(olderMessagesLoaded({ projectId, messages: res.messages, hasOlder: res.hasMore }));
          return;
        }

        const res = await apiFetch<MessagePage>(`${basePath}?after=${newestId}&limit=50`);
        if (cancelled) return;
        dispatch(messagesReceived({ projectId, messages: res.messages }));
        if (!res.hasMore) return;
      }
    }

    // Best effort — a failed catch-up just leaves a gap until the next reload.
    catchUp().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [inRoom, projectId, basePath, dispatch, store]);

  // If the page unmounts mid-typing (navigation), tell peers to clear the
  // indicator right away instead of waiting out their expiry timer.
  useEffect(() => {
    return () => {
      dispatch(typingStop({ projectId }));
    };
  }, [dispatch, projectId]);

  // Stick to the bottom when a new message arrives, unless the user has
  // scrolled up to read history. Always follow your own messages.
  const listRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const lastMessage = messages.at(-1);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || !lastMessage) return;
    if (nearBottomRef.current || lastMessage.sender?._id === currentUserId) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastMessage, currentUserId, agentThinking]);

  function handleScroll(): void {
    const el = listRef.current;
    if (el) nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  async function loadOlder(): Promise<void> {
    const oldestId = messages[0]?._id;
    if (!oldestId) return;
    setLoadingOlder(true);
    try {
      const res = await apiFetch<MessagePage>(`${basePath}?before=${oldestId}`);
      dispatch(olderMessagesLoaded({ projectId, messages: res.messages, hasOlder: res.hasMore }));
    } catch (err) {
      setSendError(err instanceof ApiError ? err.message : "Couldn't load older messages");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;

    setSendError(null);
    setSending(true);
    const result = await dispatch(sendMessage({ projectId, text: trimmed }));
    setSending(false);

    if (result.ok) {
      setText("");
      dispatch(typingStop({ projectId }));
    } else {
      // Keep the draft so nothing typed is lost.
      setSendError(result.error);
    }
  }

  function handleChange(nextText: string): void {
    setText(nextText);
    // The middleware throttles these into at most one emit per ~2.5 s and
    // sends a `typing:stop` after the keystrokes stop.
    dispatch(nextText.trim() ? typingStart({ projectId }) : typingStop({ projectId }));
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Chat</h2>

      <div
        ref={listRef}
        onScroll={handleScroll}
        className="panel h-96 overflow-y-auto px-4 py-3"
      >
        {hasOlder && (
          <div className="mb-3 flex justify-center">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingOlder}
              className="text-xs text-muted underline disabled:opacity-50"
            >
              {loadingOlder ? "Loading…" : "Load older messages"}
            </button>
          </div>
        )}
        <ul className="flex flex-col gap-3">
          {messages.map((message) => (
            <MessageBubble key={message._id} message={message} isOwn={message.sender?._id === currentUserId} />
          ))}
        </ul>
        {agentThinking && (
          <p role="status" className="mt-3 flex items-center gap-1.5 text-xs text-muted">
            <AgentMark /> AI is thinking…
          </p>
        )}
        {messages.length === 0 && <p className="text-sm text-muted">No messages yet. Say hello!</p>}
      </div>

      {/* Fixed-height line so the typing indicator never shifts the layout. */}
      <p aria-live="polite" className="min-h-4 text-xs italic text-muted">
        {typingLabel}
      </p>

      <form onSubmit={handleSubmit} className="flex flex-wrap items-start gap-2">
        <input
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={connected ? "Message, or @agent and a question" : "Connecting…"}
          maxLength={MAX_LENGTH}
          aria-label="Message"
          className="min-w-0 flex-1 field"
        />
        <button
          type="submit"
          disabled={sending || !connected || text.trim().length === 0}
          className="btn"
        >
          Send
        </button>
        {mentionsAgent(text) && (
          <p className="w-full text-xs text-muted">
            Messages to @agent, this workspace&apos;s tasks and its members&apos; names can be sent to Google Gemini.
            Google may use them to improve its products, so don&apos;t include private information.
          </p>
        )}
        {sendError && <p className="w-full text-sm text-red-600 dark:text-red-400">{sendError}</p>}
      </form>
    </section>
  );
}
