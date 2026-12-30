import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import {
  ALLOWED_EXTENSIONS,
  DOCS_DIR,
  MAX_UPLOAD_BYTES,
  TMP_UPLOADS_DIR,
  detectMimeFromExt,
  ensureStorageDirs,
  getExtension,
  resolveSafePath,
  sanitizeOriginalFilename,
} from '../config.ts';
import { sha256File } from '../crypto.ts';
import { getDb, logHistoryEvent, newId, nowIso } from '../db.ts';
import { enqueueDocumentProcessing } from '../pipeline/processor.ts';

ensureStorageDirs();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, TMP_UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = getExtension(file.originalname);
    cb(null, `${newId('tmp')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = getExtension(file.originalname);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file format "${ext}". Allowed: PDF, DOCX, PPTX, TXT, MD, CSV, JPG, JPEG, PNG, WEBP.`));
      return;
    }
    cb(null, true);
  },
});

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

export interface DocumentDto {
  id: string;
  originalName: string;
  displayName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  subject: string;
  folderId: string | null;
  workspaceId: string | null;
  tags: string[];
  pageCount: number;
  chunkCount: number;
  embeddingCount: number;
  embeddingMode: string;
  status: string;
  progress: number;
  statusMessage: string;
  errorMessage: string | null;
  ocrUsed: boolean;
  extractedChars: number;
  metadata: Record<string, unknown>;
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapDoc(row: Record<string, unknown>): DocumentDto {
  return {
    id: String(row.id),
    originalName: String(row.original_name),
    displayName: String(row.display_name),
    mimeType: String(row.mime_type),
    extension: String(row.extension),
    sizeBytes: Number(row.size_bytes),
    sha256: String(row.sha256),
    subject: String(row.subject),
    folderId: row.folder_id ? String(row.folder_id) : null,
    workspaceId: row.workspace_id ? String(row.workspace_id) : null,
    tags: safeJsonParse<string[]>(row.tags_json, []),
    pageCount: Number(row.page_count),
    chunkCount: Number(row.chunk_count),
    embeddingCount: Number(row.embedding_count),
    embeddingMode: String(row.embedding_mode || 'none'),
    status: String(row.status),
    progress: Number(row.progress),
    statusMessage: String(row.status_message || ''),
    errorMessage: row.error_message ? String(row.error_message) : null,
    ocrUsed: Number(row.ocr_used) === 1,
    extractedChars: Number(row.extracted_chars),
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
    lastOpenedAt: row.last_opened_at ? String(row.last_opened_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

async function finalizeUploadedFile(params: {
  tempPath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  subject: string;
  workspaceId: string | null;
  tags: string[];
}): Promise<{ doc: DocumentDto; duplicate: boolean }> {
  const db = getDb();
  const safeOriginal = sanitizeOriginalFilename(params.originalName);
  const ext = getExtension(safeOriginal);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    await fsp.unlink(params.tempPath).catch(() => {});
    throw new Error(`Unsupported file format "${ext}".`);
  }

  const hash = await sha256File(params.tempPath);
  const existing = db.prepare('SELECT * FROM documents WHERE sha256 = ? LIMIT 1').get(hash) as
    | Record<string, unknown>
    | undefined;
  if (existing) {
    await fsp.unlink(params.tempPath).catch(() => {});
    return { doc: mapDoc(existing), duplicate: true };
  }

  const id = newId('doc');
  const storedFilename = `${id}${ext}`;
  const targetPath = resolveSafePath(DOCS_DIR, storedFilename);
  await fsp.rename(params.tempPath, targetPath);

  const folder = db.prepare('SELECT id FROM folders WHERE name = ? LIMIT 1').get(params.subject) as
    | { id: string }
    | undefined;

  const now = nowIso();
  const mime = detectMimeFromExt(ext, params.mimeType);
  db.prepare(
    `INSERT INTO documents (
      id, original_name, display_name, stored_filename, mime_type, extension, size_bytes, sha256,
      subject, folder_id, workspace_id, tags_json, status, progress, status_message, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 5, 'Queued for processing', ?, ?)`
  ).run(
    id,
    safeOriginal,
    safeOriginal.replace(/\.[^.]+$/, '') || safeOriginal,
    storedFilename,
    mime,
    ext,
    params.sizeBytes,
    hash,
    params.subject,
    folder?.id ?? null,
    params.workspaceId || null,
    JSON.stringify(params.tags),
    now,
    now
  );

  enqueueDocumentProcessing(id);
  const created = db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as Record<string, unknown>;
  return { doc: mapDoc(created), duplicate: false };
}

export const documentsRouter = express.Router();

documentsRouter.get('/folders', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT f.id, f.name, f.is_default, f.created_at,
              (SELECT COUNT(*) FROM documents d WHERE d.subject = f.name) AS document_count
       FROM folders f
       ORDER BY f.is_default DESC, f.name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      isDefault: Number(r.is_default) === 1,
      documentCount: Number(r.document_count),
      createdAt: String(r.created_at),
    }))
  );
});

documentsRouter.post('/folders', (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a folder name between 1 and 60 characters.' });
    return;
  }
  const db = getDb();
  const id = newId('fld');
  const now = nowIso();
  try {
    db.prepare('INSERT INTO folders (id, name, is_default, created_at) VALUES (?, ?, 0, ?)').run(
      id,
      parsed.data.name,
      now
    );
    res.status(201).json({ id, name: parsed.data.name, isDefault: false, documentCount: 0, createdAt: now });
  } catch {
    res.status(409).json({ error: 'A folder with that name already exists.' });
  }
});

documentsRouter.delete('/folders/:id', (req, res) => {
  const db = getDb();
  const folder = db.prepare('SELECT id, is_default, name FROM folders WHERE id = ?').get(req.params.id) as
    | { id: string; is_default: number; name: string }
    | undefined;
  if (!folder) {
    res.status(404).json({ error: 'Folder not found.' });
    return;
  }
  if (folder.is_default === 1) {
    res.status(400).json({ error: 'Default subject folders cannot be deleted.' });
    return;
  }
  db.prepare("UPDATE documents SET subject = 'General Knowledge', folder_id = NULL WHERE subject = ?").run(folder.name);
  db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id);
  res.json({ ok: true });
});

documentsRouter.get('/', (req, res) => {
  const db = getDb();
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const subject = typeof req.query.subject === 'string' ? req.query.subject.trim() : '';
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

  const conds: string[] = [];
  const args: string[] = [];

  if (q) {
    conds.push('(display_name LIKE ? OR original_name LIKE ? OR tags_json LIKE ? OR subject LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like, like);
  }
  if (subject && subject !== 'All') {
    conds.push('subject = ?');
    args.push(subject);
  }
  if (workspaceId) {
    conds.push('workspace_id = ?');
    args.push(workspaceId);
  }
  if (status) {
    conds.push('status = ?');
    args.push(status);
  }

  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM documents ${where} ORDER BY created_at DESC`).all(...args) as Array<
    Record<string, unknown>
  >;
  res.json(rows.map(mapDoc));
});

documentsRouter.post('/upload', (req, res) => {
  upload.array('files', 10)(req, res, async (err) => {
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (!files.length) {
      res.status(400).json({ error: 'No files provided.' });
      return;
    }

    const subject = typeof req.body.subject === 'string' && req.body.subject.trim() ? req.body.subject.trim() : 'General Knowledge';
    const workspaceId = typeof req.body.workspaceId === 'string' && req.body.workspaceId.trim() ? req.body.workspaceId.trim() : null;
    const tagsRaw = typeof req.body.tags === 'string' ? req.body.tags : '';
    const tags = tagsRaw
      .split(',')
      .map((t: string) => t.trim())
      .filter(Boolean)
      .slice(0, 12);

    const results: Array<{ doc: DocumentDto; duplicate: boolean }> = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const resItem = await finalizeUploadedFile({
          tempPath: file.path,
          originalName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          subject,
          workspaceId,
          tags,
        });
        results.push(resItem);
      } catch (e) {
        errors.push(`${file.originalname}: ${e instanceof Error ? e.message : 'failed'}`);
      }
    }

    res.status(results.length ? 201 : 400).json({
      documents: results.map((r) => r.doc),
      duplicates: results.filter((r) => r.duplicate).map((r) => r.doc.displayName),
      errors,
    });
  });
});

// Resumable / chunked upload support for large academic documents on Android Chrome
documentsRouter.post('/upload-init', (req, res) => {
  const schema = z.object({
    fileName: z.string().min(1).max(220),
    mimeType: z.string().optional(),
    totalSize: z.number().int().positive().max(MAX_UPLOAD_BYTES),
    totalChunks: z.number().int().positive().max(2000),
    subject: z.string().trim().optional(),
    workspaceId: z.string().trim().nullable().optional(),
    tags: z.array(z.string().trim()).max(12).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload initialization payload or file exceeds max size limit.' });
    return;
  }
  const ext = getExtension(parsed.data.fileName);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    res.status(400).json({ error: `Unsupported file format "${ext}".` });
    return;
  }

  const sessionId = newId('upl');
  const db = getDb();
  const now = nowIso();
  db.prepare(
    `INSERT INTO upload_sessions (
      id, original_name, mime_type, total_size, total_chunks, received_chunks_json,
      subject, workspace_id, tags_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    sanitizeOriginalFilename(parsed.data.fileName),
    detectMimeFromExt(ext, parsed.data.mimeType || 'application/octet-stream'),
    parsed.data.totalSize,
    parsed.data.totalChunks,
    parsed.data.subject || 'General Knowledge',
    parsed.data.workspaceId || null,
    JSON.stringify(parsed.data.tags ?? []),
    now,
    now
  );

  const sessionDir = resolveSafePath(TMP_UPLOADS_DIR, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  res.status(201).json({ sessionId });
});

documentsRouter.post('/upload-chunk', chunkUpload.single('chunk'), async (req, res) => {
  const sessionId = typeof req.body.sessionId === 'string' ? req.body.sessionId : '';
  const chunkIndex = Number(req.body.chunkIndex);
  if (!sessionId || !Number.isInteger(chunkIndex) || chunkIndex < 0 || !req.file) {
    res.status(400).json({ error: 'Missing chunk payload or invalid chunkIndex.' });
    return;
  }

  const db = getDb();
  const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(sessionId) as
    | Record<string, unknown>
    | undefined;
  if (!session) {
    res.status(404).json({ error: 'Upload session not found.' });
    return;
  }

  const sessionDir = resolveSafePath(TMP_UPLOADS_DIR, sessionId);
  const chunkPath = resolveSafePath(sessionDir, `part_${chunkIndex}`);
  await fsp.writeFile(chunkPath, req.file.buffer);

  const received = new Set(safeJsonParse<number[]>(session.received_chunks_json, []));
  received.add(chunkIndex);
  db.prepare('UPDATE upload_sessions SET received_chunks_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(Array.from(received).sort((a, b) => a - b)),
    nowIso(),
    sessionId
  );

  res.json({ ok: true, receivedCount: received.size, totalChunks: Number(session.total_chunks) });
});

documentsRouter.post('/upload-complete', async (req, res) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
  const db = getDb();
  const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(sessionId) as
    | Record<string, unknown>
    | undefined;
  if (!session) {
    res.status(404).json({ error: 'Upload session not found.' });
    return;
  }

  const totalChunks = Number(session.total_chunks);
  const sessionDir = resolveSafePath(TMP_UPLOADS_DIR, sessionId);
  const originalName = String(session.original_name);
  const assembledPath = resolveSafePath(TMP_UPLOADS_DIR, `${sessionId}${getExtension(originalName)}`);

  try {
    const out = fs.createWriteStream(assembledPath);
    let totalBytes = 0;
    for (let i = 0; i < totalChunks; i++) {
      const partPath = resolveSafePath(sessionDir, `part_${i}`);
      const partBuffer = await fsp.readFile(partPath);
      totalBytes += partBuffer.length;
      if (totalBytes > MAX_UPLOAD_BYTES) {
        out.close();
        throw new Error('Assembled file exceeds maximum upload size.');
      }
      await new Promise<void>((resolve, reject) => {
        out.write(partBuffer, (err) => (err ? reject(err) : resolve()));
      });
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));

    const result = await finalizeUploadedFile({
      tempPath: assembledPath,
      originalName,
      mimeType: String(session.mime_type),
      sizeBytes: totalBytes,
      subject: String(session.subject),
      workspaceId: session.workspace_id ? String(session.workspace_id) : null,
      tags: safeJsonParse<string[]>(session.tags_json, []),
    });

    await fsp.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
    db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(sessionId);

    res.status(201).json({ document: result.doc, duplicate: result.duplicate });
  } catch (err) {
    await fsp.unlink(assembledPath).catch(() => {});
    await fsp.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
    db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(sessionId);
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to assemble uploaded file.' });
  }
});

documentsRouter.get('/:id', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  db.prepare('UPDATE documents SET last_opened_at = ? WHERE id = ?').run(nowIso(), req.params.id);
  logHistoryEvent('document_opened', String(row.display_name), String(row.subject), 'document', String(row.id));

  const chunks = db
    .prepare(
      `SELECT id, chunk_index, page_number, section_heading, content, token_estimate
       FROM document_chunks
       WHERE document_id = ?
       ORDER BY chunk_index ASC
       LIMIT 200`
    )
    .all(req.params.id) as Array<Record<string, unknown>>;

  res.json({
    document: mapDoc({ ...row, last_opened_at: nowIso() }),
    chunks: chunks.map((c) => ({
      id: String(c.id),
      chunkIndex: Number(c.chunk_index),
      pageNumber: c.page_number !== null ? Number(c.page_number) : null,
      sectionHeading: c.section_heading ? String(c.section_heading) : null,
      content: String(c.content),
      tokenEstimate: Number(c.token_estimate),
    })),
  });
});

documentsRouter.get('/:id/file', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT stored_filename, original_name, mime_type FROM documents WHERE id = ?')
    .get(req.params.id) as { stored_filename: string; original_name: string; mime_type: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const filePath = resolveSafePath(DOCS_DIR, row.stored_filename);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Stored file not found on disk.' });
    return;
  }
  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(row.original_name).replace(/"/g, '')}"`);
  fs.createReadStream(filePath).pipe(res);
});

documentsRouter.patch('/:id', (req, res) => {
  const schema = z.object({
    displayName: z.string().trim().min(1).max(180).optional(),
    subject: z.string().trim().min(1).max(60).optional(),
    workspaceId: z.string().trim().nullable().optional(),
    tags: z.array(z.string().trim()).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid document update payload.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  const sets: string[] = ['updated_at = ?'];
  const vals: Array<string | null> = [nowIso()];

  if (parsed.data.displayName !== undefined) { sets.push('display_name = ?'); vals.push(parsed.data.displayName); }
  if (parsed.data.subject !== undefined) {
    sets.push('subject = ?');
    vals.push(parsed.data.subject);
    const folder = db.prepare('SELECT id FROM folders WHERE name = ? LIMIT 1').get(parsed.data.subject) as
      | { id: string }
      | undefined;
    sets.push('folder_id = ?');
    vals.push(folder?.id ?? null);
  }
  if (parsed.data.workspaceId !== undefined) { sets.push('workspace_id = ?'); vals.push(parsed.data.workspaceId || null); }
  if (parsed.data.tags !== undefined) { sets.push('tags_json = ?'); vals.push(JSON.stringify(parsed.data.tags)); }

  vals.push(req.params.id);
  db.prepare(`UPDATE documents SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const updated = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  res.json(mapDoc(updated));
});

documentsRouter.post('/:id/reindex', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT id FROM documents WHERE id = ?').get(req.params.id) as { id: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  enqueueDocumentProcessing(row.id);
  res.json({ ok: true, status: 'pending' });
});

documentsRouter.delete('/:id', async (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, stored_filename FROM documents WHERE id = ?')
    .get(req.params.id) as { id: string; stored_filename: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  db.prepare('DELETE FROM documents WHERE id = ?').run(row.id);
  const filePath = resolveSafePath(DOCS_DIR, row.stored_filename);
  await fsp.unlink(filePath).catch(() => {});
  res.json({ ok: true });
});
