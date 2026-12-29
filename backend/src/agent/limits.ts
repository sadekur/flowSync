import { isRateLimited } from "../utils/rateLimit";

// The whole app shares one free Gemini quota and anyone can sign up, so there is
// a limit per person and one for everybody together. The Ask AI box and
// "@agent" in the chat count together.
const USER_LIMIT = 20;
const USER_WINDOW_SECONDS = 60 * 60;
const APP_LIMIT = 200;
const APP_WINDOW_SECONDS = 24 * 60 * 60;

/** Counts one question. Returns what to tell the user if it's over a limit, else null. */
export async function countQuestion(userId: string): Promise<string | null> {
  if (await isRateLimited(`ratelimit:agent:${userId}`, USER_LIMIT, USER_WINDOW_SECONDS)) {
    return "You've asked a lot of questions. Try again in an hour.";
  }
  if (await isRateLimited("ratelimit:agent-app", APP_LIMIT, APP_WINDOW_SECONDS)) {
    return "The AI assistant has reached its limit for today. Try again tomorrow.";
  }
  return null;
}

/** The current date where the asker is, YYYY-MM-DD (the en-CA format). */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}
