/** Whether a chat message asks the AI. Mirrors mentionsAgent in backend/src/agent/chat.ts. */
export function mentionsAgent(text: string): boolean {
  return /(^|\s)@agent(?![\w.@-]*\w)/i.test(text);
}
