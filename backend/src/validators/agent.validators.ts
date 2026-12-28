import { z } from "zod";

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const askAgentSchema = z.object({
  question: z.string().trim().min(1, "question is required").max(500, "question is too long"),
  // The browser's IANA zone (e.g. "Asia/Dhaka"): "overdue" depends on what day
  // it is for the person asking.
  timeZone: z.string().max(64).refine(isTimeZone, "must be a valid time zone").default("UTC"),
});

export type AskAgentInput = z.infer<typeof askAgentSchema>;
