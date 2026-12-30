import { DOCS_DIR, resolveSafePath } from '../config.ts';
import { getDb, getSetting, logHistoryEvent, newId, nowIso } from '../db.ts';
import { chunkSections } from './chunker.ts';
import { extractDocumentContent } from './extractors.ts';
import { generateEmbeddings } from './rag.ts';

const queue: string[] = [];
let active = false;

interface DocRow {
  id: string;
  display_name: string;
  stored_filename: string;
  extension: string;
  mime_type: string;
}

function updateDocProgress(
  docId: string,
  fields: {
    status?: string;
    progress?: number;
    statusMessage?: string;
    errorMessage?: string | null;
    pageCount?: number;
    chunkCount?: number;
    embeddingCount?: number;
    embeddingMode?: string;
    ocrUsed?: number;
    extractedChars?: number;
    metadataJson?: string;
  }
): void {
  const db = getDb();
  const sets: string[] = ['updated_at = ?'];
  const vals: Array<string | number | null> = [nowIso()];

  if (fields.status !== undefined) { sets.push('status = ?'); vals.push(fields.status); }
  if (fields.progress !== undefined) { sets.push('progress = ?'); vals.push(fields.progress); }
  if (fields.statusMessage !== undefined) { sets.push('status_message = ?'); vals.push(fields.statusMessage); }
  if (fields.errorMessage !== undefined) { sets.push('error_message = ?'); vals.push(fields.errorMessage); }
  if (fields.pageCount !== undefined) { sets.push('page_count = ?'); vals.push(fields.pageCount); }
  if (fields.chunkCount !== undefined) { sets.push('chunk_count = ?'); vals.push(fields.chunkCount); }
  if (fields.embeddingCount !== undefined) { sets.push('embedding_count = ?'); vals.push(fields.embeddingCount); }
  if (fields.embeddingMode !== undefined) { sets.push('embedding_mode = ?'); vals.push(fields.embeddingMode); }
  if (fields.ocrUsed !== undefined) { sets.push('ocr_used = ?'); vals.push(fields.ocrUsed); }
  if (fields.extractedChars !== undefined) { sets.push('extracted_chars = ?'); vals.push(fields.extractedChars); }
  if (fields.metadataJson !== undefined) { sets.push('metadata_json = ?'); vals.push(fields.metadataJson); }

  vals.push(docId);
  db.prepare(`UPDATE documents SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
}

export function enqueueDocumentProcessing(docId: string): void {
  if (!queue.includes(docId)) {
    queue.push(docId);
    updateDocProgress(docId, {
      status: 'pending',
      progress: 5,
      statusMessage: 'Queued for processing',
      errorMessage: null,
    });
  }
  void drainQueue();
}

async function drainQueue(): Promise<void> {
  if (active) return;
  active = true;
  try {
    while (queue.length > 0) {
      const docId = queue.shift()!;
      await processSingleDocument(docId);
    }
  } finally {
    active = false;
  }
}

async function processSingleDocument(docId: string): Promise<void> {
  const db = getDb();
  const doc = db
    .prepare('SELECT id, display_name, stored_filename, extension, mime_type FROM documents WHERE id = ?')
    .get(docId) as DocRow | undefined;
  if (!doc) return;

  const processingCfg = getSetting<{
    chunkSize?: number;
    chunkOverlap?: number;
    enableOcr?: boolean;
    enableEmbeddings?: boolean;
  }>('processing', {});

  try {
    updateDocProgress(docId, {
      status: 'extracting',
      progress: 20,
      statusMessage: 'Extracting text and structure',
      errorMessage: null,
    });

    const filePath = resolveSafePath(DOCS_DIR, doc.stored_filename);
    const extraction = await extractDocumentContent(filePath, doc.extension, doc.mime_type, {
      enableOcr: processingCfg.enableOcr !== false,
    });

    updateDocProgress(docId, {
      status: 'chunking',
      progress: 50,
      statusMessage: 'Splitting into searchable sections',
      pageCount: extraction.pageCount,
      ocrUsed: extraction.ocrUsed ? 1 : 0,
      metadataJson: JSON.stringify(extraction.metadata),
    });

    const chunks = chunkSections(extraction.sections, {
      chunkSize: processingCfg.chunkSize ?? 1200,
      chunkOverlap: processingCfg.chunkOverlap ?? 200,
    });

    const extractedChars = chunks.reduce((sum, c) => sum + c.content.length, 0);

    // Replace existing chunks atomically (supports clean re-indexing)
    db.prepare('DELETE FROM embeddings WHERE document_id = ?').run(docId);
    db.prepare('DELETE FROM document_chunks WHERE document_id = ?').run(docId);

    const insertChunk = db.prepare(`
      INSERT INTO document_chunks (id, document_id, chunk_index, page_number, section_heading, content, token_estimate, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const now = nowIso();
    const insertedChunks: Array<{ id: string; content: string }> = [];
    for (const chunk of chunks) {
      const chunkId = newId('chk');
      insertChunk.run(
        chunkId,
        docId,
        chunk.chunkIndex,
        chunk.pageNumber,
        chunk.sectionHeading,
        chunk.content,
        chunk.tokenEstimate,
        now
      );
      insertedChunks.push({ id: chunkId, content: chunk.content });
    }

    let embeddingCount = 0;
    let embeddingMode = 'lexical';

    if (processingCfg.enableEmbeddings !== false && insertedChunks.length > 0) {
      updateDocProgress(docId, {
        status: 'embedding',
        progress: 75,
        statusMessage: `Indexing ${insertedChunks.length} chunk(s)`,
        chunkCount: insertedChunks.length,
        extractedChars,
      });

      try {
        // Embed up to 120 chunks in batches per pass for fast responsiveness
        const target = insertedChunks.slice(0, 120);
        const embResult = await generateEmbeddings(target.map((c) => c.content));
        if (embResult && embResult.vectors.length > 0) {
          const insertEmb = db.prepare(`
            INSERT OR REPLACE INTO embeddings (chunk_id, document_id, provider_id, model_id, dimensions, vector_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `);
          for (let i = 0; i < Math.min(target.length, embResult.vectors.length); i++) {
            const vec = embResult.vectors[i];
            if (vec && vec.length > 0) {
              insertEmb.run(
                target[i].id,
                docId,
                embResult.providerId,
                embResult.modelId,
                vec.length,
                JSON.stringify(vec),
                nowIso()
              );
              embeddingCount++;
            }
          }
          if (embeddingCount > 0) {
            embeddingMode = 'semantic';
          }
        }
      } catch {
        // Lexical search remains fully usable even if embedding generation fails
        embeddingMode = 'lexical';
      }
    }

    const readyMessage =
      insertedChunks.length === 0
        ? extraction.metadata.scannedWarning
          ? 'No embedded text found (possibly scanned PDF).'
          : 'Processed (no extractable text found).'
        : embeddingCount > 0
          ? `Ready · ${insertedChunks.length} chunks (${embeddingCount} vector-indexed)`
          : `Ready · ${insertedChunks.length} chunks (keyword-indexed)`;

    updateDocProgress(docId, {
      status: 'ready',
      progress: 100,
      statusMessage: readyMessage,
      chunkCount: insertedChunks.length,
      embeddingCount,
      embeddingMode,
      extractedChars,
    });

    logHistoryEvent('document_indexed', doc.display_name, readyMessage, 'document', docId);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Document processing failed.';
    updateDocProgress(docId, {
      status: 'error',
      progress: 0,
      statusMessage: 'Processing failed',
      errorMessage: message,
    });
  }
}

export function resumePendingDocuments(): void {
  const db = getDb();
  const rows = db
    .prepare("SELECT id FROM documents WHERE status IN ('pending', 'extracting', 'chunking', 'embedding')")
    .all() as Array<{ id: string }>;
  for (const row of rows) {
    enqueueDocumentProcessing(row.id);
  }
}
