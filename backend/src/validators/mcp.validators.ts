import { z } from "zod";
import { timeZoneSchema } from "./agent.validators";

export const createMcpKeySchema = z.object({
  name: z.string().trim().min(1, "name is required").max(60, "name is too long"),
  timeZone: timeZoneSchema,
});

export type CreateMcpKeyInput = z.infer<typeof createMcpKeySchema>;
