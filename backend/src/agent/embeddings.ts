import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env";

// Turns text into a vector: a list of numbers for its meaning. Texts that mean
// similar things get similar numbers, even in different languages.

/** Part of each stored text's hash, so changing it makes every vector again. */
export const EMBEDDING_MODEL = "gemini-embedding-001";
/** Must match the column in prisma/schema.prisma. */
const DIMENSIONS = 768;
/** The API's limit for one request. */
export const MAX_TEXTS = 100;
const TIMEOUT_MS = 8_000;

/** `document` for texts to be found, `query` for what someone is looking for: the model compares the two. */
export async function embed(texts: string[], purpose: "document" | "query"): Promise<number[][]> {
  const client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  const request = client.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: texts,
    config: {
      taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
      outputDimensionality: DIMENSIONS,
    },
  });
  // Our own timer: see askGemini in loop.ts for why not an AbortSignal.
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Gemini embedding request timed out")), TIMEOUT_MS);
  });
  try {
    const { embeddings = [] } = await Promise.race([request, timeout]);
    const vectors = embeddings.map(({ values }) => values ?? []);
    if (vectors.length !== texts.length || vectors.some((vector) => vector.length !== DIMENSIONS)) {
      throw new Error(`Gemini returned ${vectors.length} usable embeddings for ${texts.length} texts`);
    }
    return vectors;
  } finally {
    clearTimeout(timer);
  }
}
