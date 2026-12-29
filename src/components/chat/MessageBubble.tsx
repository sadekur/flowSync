"use client";

import { memo } from "react";
import { Avatar } from "@/components/ui/Avatar";
import type { Message } from "@/types/api";

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

// memo: a new message re-renders the list, but not every existing bubble.
// Text is rendered as a React text node (escaped), never as HTML.
export const MessageBubble = memo(function MessageBubble({ message, isOwn }: { message: Message; isOwn: boolean }) {
  const askedBy = message.agentReplyTo?.name;
  return (
    <li className={`flex flex-col gap-1 ${isOwn ? "items-end" : "items-start"}`}>
      <div className="flex items-center gap-1.5">
        {!isOwn && message.sender && <Avatar id={message.sender._id} name={message.sender.name} />}
        {askedBy !== undefined && <AgentMark />}
        <span className="text-xs text-muted">
          {askedBy !== undefined ? `AI, to ${askedBy}` : isOwn ? "You" : (message.sender?.name ?? "Deleted user")} ·{" "}
          <time dateTime={message.createdAt} suppressHydrationWarning>
            {timeFormat.format(new Date(message.createdAt))}
          </time>
        </span>
      </div>
      <p
        className={`max-w-[80%] whitespace-pre-wrap break-words rounded-lg px-3 py-1.5 text-sm ${
          isOwn ? "bg-accent text-accent-ink" : askedBy !== undefined ? "bg-accent-soft" : "bg-background"
        }`}
      >
        {message.text}
      </p>
    </li>
  );
});

/** Square, so the AI is never taken for one of the round people. */
export function AgentMark() {
  return (
    <span
      aria-hidden
      className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-accent text-[10px] font-semibold text-accent-ink"
    >
      AI
    </span>
  );
}
