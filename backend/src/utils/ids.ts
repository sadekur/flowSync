import { z } from "zod";

// Row ids are lowercase UUIDs (v7, see prisma/schema.prisma). Lowercase only:
// ids name socket rooms and cache keys, so each row must have one spelling.
const ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Check before querying: Postgres rejects a malformed uuid with an error, not "no rows". */
export function isId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

export const idSchema = z.string().trim().regex(ID_PATTERN, "must be a valid id");
