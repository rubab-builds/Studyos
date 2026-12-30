import { getDb, getSetting } from '../db.ts';
import { getAdapter, getProviderConfigInternal } from '../providers/index.ts';

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  pageNumber: number | null;
  sectionHeading: string | null;
  content: string;
  score: number;
  method: 'semantic' | 'hybrid' | 'lexical';
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

const STOPWORDS = new Set([
  'the', 'is', 'in', 'at', 'of', 'on', 'and', 'a', 'an', 'to', 'for', 'with', 'as', 'by', 'that', 'this',
  'it', 'from', 'or', 'be', 'are', 'was', 'were', 'has', 'have', 'had', 'not', 'but', 'what', 'how',
  'why', 'when', 'where', 'which', 'who', 'can', 'could', 'would', 'should', 'will', 'about', 'into',
  'explain', 'describe', 'tell', 'me', 'please', 'give', 'summarize', 'summary', 'notes',
]);

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function lexicalScore(queryTokens: string[], content: string, title: string): number {
  if (!queryTokens.length) return 0;
  const contentLower = content.toLowerCase();
  const titleLower = title.toLowerCase();
  let matched = 0;
  let termFreq = 0;
  for (const token of queryTokens) {
    if (titleLower.includes(token)) termFreq += 1.5;
    let idx = 0;
    let hits = 0;
    while ((idx = contentLower.indexOf(token, idx)) !== -1) {
      hits++;
      idx += token.length;
      if (hits >= 8) break;
    }
    if (hits > 0) {
      matched++;
      termFreq += Math.log1p(hits);
    }
  }
  const coverage = matched / queryTokens.length;
  return coverage * 0.65 + Math.min(1, termFreq / (queryTokens.length * 2.2)) * 0.35;
}

export function resolveEmbeddingProvider(): {
  providerId: string;
  modelId: string;
} | null {
  const taskModels = getSetting<{ embedding?: { providerId?: string; modelId?: string } }>('taskModels', {});
  const configured = taskModels.embedding;
  if (configured?.providerId) {
    const config = getProviderConfigInternal(configured.providerId);
    const adapter = config ? getAdapter(config.kind) : null;
    if (config && adapter?.embed && (config.isLocal ? Boolean(config.baseUrl) : Boolean(config.apiKey))) {
      return {
        providerId: config.id,
        modelId: configured.modelId || (config.kind === 'gemini' ? 'gemini-embedding-2' : 'text-embedding-3-small'),
      };
    }
  }

  // Fallback to Gemini embedding only if server Gemini key exists and inferenceMode is not strictly local
  const inferenceMode = getSetting<string>('inferenceMode', 'cloud');
  if (inferenceMode !== 'local') {
    const gemini = getProviderConfigInternal('gemini');
    if (gemini?.apiKey) {
      return { providerId: 'gemini', modelId: 'gemini-embedding-2' };
    }
  }
  return null;
}

export async function generateEmbeddings(
  texts: string[],
  providerOverride?: { providerId: string; modelId: string }
): Promise<{ vectors: number[][]; providerId: string; modelId: string } | null> {
  if (!texts.length) return null;
  const resolved = providerOverride ?? resolveEmbeddingProvider();
  if (!resolved) return null;
  const config = getProviderConfigInternal(resolved.providerId);
  if (!config) return null;
  const adapter = getAdapter(config.kind);
  if (!adapter.embed) return null;

  const vectors = await adapter.embed(config, resolved.modelId, texts);
  return {
    vectors,
    providerId: resolved.providerId,
    modelId: resolved.modelId,
  };
}

export async function retrieveRelevantChunks(params: {
  query: string;
  workspaceId?: string | null;
  documentIds?: string[];
  topK?: number;
  strictLocal?: boolean;
}): Promise<{ chunks: RetrievedChunk[]; mode: 'semantic' | 'hybrid' | 'lexical' }> {
  const db = getDb();
  const maxK = params.topK ?? getSetting<{ maxChunksPerQuery?: number }>('processing', {}).maxChunksPerQuery ?? 6;
  const limit = Math.max(1, Math.min(18, maxK));

  const conditions: string[] = ["d.status = 'ready'"];
  const args: Array<string> = [];

  if (params.documentIds && params.documentIds.length > 0) {
    const placeholders = params.documentIds.map(() => '?').join(',');
    conditions.push(`d.id IN (${placeholders})`);
    args.push(...params.documentIds);
  } else if (params.workspaceId) {
    conditions.push('d.workspace_id = ?');
    args.push(params.workspaceId);
  }

  const whereClause = conditions.join(' AND ');
  const rows = db
    .prepare(
      `SELECT c.id AS chunk_id, c.document_id, d.display_name AS document_name,
              c.page_number, c.section_heading, c.content,
              e.vector_json, e.provider_id, e.model_id
       FROM document_chunks c
       INNER JOIN documents d ON d.id = c.document_id
       LEFT JOIN embeddings e ON e.chunk_id = c.id
       WHERE ${whereClause}`
    )
    .all(...args) as Array<{
    chunk_id: string;
    document_id: string;
    document_name: string;
    page_number: number | null;
    section_heading: string | null;
    content: string;
    vector_json: string | null;
    provider_id: string | null;
    model_id: string | null;
  }>;

  if (!rows.length) {
    return { chunks: [], mode: 'lexical' };
  }

  const queryTokens = tokenize(params.query);

  // Attempt semantic query embedding only when matching embeddings exist and privacy rules allow it
  let queryVector: number[] | null = null;
  let embeddingModel: string | null = null;
  const hasAnyEmbedding = rows.some((r) => Boolean(r.vector_json));

  if (hasAnyEmbedding) {
    const embProvider = resolveEmbeddingProvider();
    if (embProvider) {
      const config = getProviderConfigInternal(embProvider.providerId);
      const allowEmbed = !params.strictLocal || Boolean(config?.isLocal);
      if (allowEmbed) {
        try {
          const result = await generateEmbeddings([params.query], embProvider);
          if (result?.vectors?.[0]?.length) {
            queryVector = result.vectors[0];
            embeddingModel = result.modelId;
          }
        } catch {
          // Fall back cleanly to lexical scoring if embedding API is temporarily unreachable
        }
      }
    }
  }

  let usedSemantic = false;
  let usedLexical = false;

  const scored: RetrievedChunk[] = rows.map((row) => {
    const lex = lexicalScore(queryTokens, row.content, row.document_name);
    let sem = 0;
    let hasCompatibleVector = false;

    if (queryVector && row.vector_json && (!embeddingModel || !row.model_id || row.model_id === embeddingModel)) {
      try {
        const vec = JSON.parse(row.vector_json) as number[];
        if (vec.length === queryVector.length) {
          sem = Math.max(0, cosineSimilarity(queryVector, vec));
          hasCompatibleVector = true;
          usedSemantic = true;
        }
      } catch {
        hasCompatibleVector = false;
      }
    }

    if (lex > 0) usedLexical = true;
    const score = hasCompatibleVector ? sem * 0.75 + lex * 0.25 : lex;
    return {
      chunkId: row.chunk_id,
      documentId: row.document_id,
      documentName: row.document_name,
      pageNumber: row.page_number,
      sectionHeading: row.section_heading,
      content: row.content,
      score,
      method: hasCompatibleVector ? (lex > 0 ? 'hybrid' : 'semantic') : 'lexical',
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const filtered = scored.filter((c) => c.score > 0.04).slice(0, limit);
  const finalChunks = filtered.length > 0 ? filtered : scored.slice(0, Math.min(limit, 3));

  const mode = usedSemantic && usedLexical ? 'hybrid' : usedSemantic ? 'semantic' : 'lexical';
  return { chunks: finalChunks, mode };
}
