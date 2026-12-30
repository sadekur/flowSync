import { prisma } from "../config/db";
import { Prisma } from "../generated/prisma/client";
import { logger } from "../utils/logger";
import { embed, EMBEDDING_MODEL, MAX_TEXTS } from "./embeddings";
import { toolInputError } from "./lookup";

// Search by meaning (the "retrieval" in RAG): every text has a vector, and the
// closest vectors to the question's are the best matches.
//
// Vectors are made here, just before a search, for the texts that are new or
// have changed. So no task or chat code has to know about them, nothing runs in
// the background, and the free quota is only used when somebody searches.

const MAX_RESULTS = 8;

export interface SearchHit {
  /** Exactly one of these is set. The message is the AI's reply. */
  taskId: string | null;
  messageId: string | null;
  /** 1 is the same meaning. Unrelated texts still get around 0.5. */
  similarity: number;
}

interface Source {
  id: string;
  taskId: string | null;
  messageId: string | null;
  text: string;
  textHash: string;
}

/**
 * The workspace's texts that have no up-to-date vector: tasks, and "@agent"
 * questions with their answers. Other chat messages are never read here, since
 * these texts are sent to Google.
 */
async function findOutdated(workspaceId: string): Promise<{ sources: Source[]; total: number }> {
  const hash = Prisma.sql`md5(${EMBEDDING_MODEL}::text || E'\\n' || s.text)`;
  const rows = await prisma.$queryRaw<(Source & { total: number })[]>`
    WITH source AS (
      SELECT id, id AS "taskId", NULL::uuid AS "messageId",
             title || E'\\n' || coalesce(description, '') AS text
      FROM "Task" WHERE "workspaceId" = ${workspaceId}::uuid
      UNION ALL
      SELECT reply.id, NULL::uuid, reply.id, question.text || E'\\n' || reply.text
      FROM "Message" reply JOIN "Message" question ON question.id = reply."agentReplyToId"
      WHERE reply."workspaceId" = ${workspaceId}::uuid
    )
    SELECT s.*, ${hash} AS "textHash", (count(*) OVER ())::int AS total
    FROM source s LEFT JOIN "SearchVector" v ON v.id = s.id
    WHERE v.id IS NULL OR v."textHash" <> ${hash}
    ORDER BY s.id DESC
    LIMIT ${MAX_TEXTS}`;
  return { sources: rows, total: rows[0]?.total ?? 0 };
}

/** Brings up to 100 vectors up to date. Returns how many texts are still without one. */
async function updateVectors(workspaceId: string): Promise<number> {
  const { sources, total } = await findOutdated(workspaceId);
  if (sources.length === 0) return 0;
  try {
    const vectors = await embed(sources.map(({ text }) => text), "document");
    const rows = sources.map(
      ({ id, taskId, messageId, textHash }, i) =>
        Prisma.sql`(${id}::uuid, ${workspaceId}::uuid, ${taskId}::uuid, ${messageId}::uuid, ${textHash}, ${toSql(vectors[i]!)})`,
    );
    await prisma.$executeRaw`
      INSERT INTO "SearchVector" (id, "workspaceId", "taskId", "messageId", "textHash", embedding)
      VALUES ${Prisma.join(rows)}
      ON CONFLICT (id) DO UPDATE SET "textHash" = excluded."textHash", embedding = excluded.embedding`;
    logger.info(`agent search: ${sources.length} vectors made, ${total - sources.length} still missing`);
    return total - sources.length;
  } catch (err) {
    // What already has a vector can still be searched.
    logger.error("agent search: making vectors failed", err);
    return total;
  }
}

const toSql = (vector: number[]): Prisma.Sql => Prisma.sql`${JSON.stringify(vector)}::vector`;

/** The closest tasks and "@agent" exchanges in the workspace, best first. */
export async function searchByMeaning(
  query: string,
  workspaceId: string,
): Promise<{ hits: SearchHit[]; notSearched: number }> {
  const [queryVector, notSearched] = await Promise.all([
    embed([query], "query").catch((err: unknown) => {
      logger.error("agent search failed", err);
      throw toolInputError("Search isn't available right now. Use list_tasks instead, or tell the user.");
    }),
    updateVectors(workspaceId),
  ]);
  const distance = Prisma.sql`embedding <=> ${toSql(queryVector[0]!)}`;
  // No vector index: comparing with every text of one workspace is exact, and
  // fast enough for thousands of them.
  const hits = await prisma.$queryRaw<SearchHit[]>`
    SELECT "taskId", "messageId", 1 - (${distance}) AS similarity
    FROM "SearchVector" WHERE "workspaceId" = ${workspaceId}::uuid
    ORDER BY ${distance} LIMIT ${MAX_RESULTS}`;
  return { hits, notSearched };
}
