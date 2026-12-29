import { z } from "zod";

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The browser's IANA zone (e.g. "Asia/Dhaka"): "overdue" depends on what day it is for the person asking. */
export const timeZoneSchema = z.string().max(64).refine(isTimeZone, "must be a valid time zone").default("UTC");

export const askAgentSchema = z.object({
  question: z.string().trim().min(1, "question is required").max(500, "question is too long"),
  // The last few turns, kept by the page. Only the asker sees the answer, so a
  // made-up history can fool nobody but them.
  history: z
    .array(
      z.object({
        question: z.string().max(500),
        answer: z.string().max(4000),
        outcome: z.string().max(3000).optional(),
      }),
    )
    .max(5)
    .default([]),
  timeZone: timeZoneSchema,
});

export type AskAgentInput = z.infer<typeof askAgentSchema>;
