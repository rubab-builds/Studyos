import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import multer from 'multer';
import { z } from 'zod';
import { DATA_DIR, DB_PATH, DOCS_DIR, resolveSafePath } from '../config.ts';
import { encryptSecret } from '../crypto.ts';
import { getDb, getSetting, nowIso, setSetting } from '../db.ts';
import { enqueueDocumentProcessing } from '../pipeline/processor.ts';
import { getAdapter, getProviderConfigInternal, listPublicProviders } from '../providers/index.ts';
import { validateProviderBaseUrl } from '../security.ts';

export const settingsRouter = express.Router();

const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 120 * 1024 * 1024 },
});

function getFolderSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isFile()) {
      total += fs.statSync(full).size;
    } else if (entry.isDirectory()) {
      total += getFolderSizeBytes(full);
    }
  }
  return total;
}

// ---------- App Settings ----------
settingsRouter.get('/', (_req, res) => {
  res.json({
    theme: getSetting('theme', 'system'),
    fontSize: getSetting('fontSize', 'medium'),
    compactMode: getSetting('compactMode', false),
    defaultProviderId: getSetting('defaultProviderId', 'gemini'),
    defaultModelId: getSetting('defaultModelId', 'gemini-helium'),
    inferenceMode: getSetting('inferenceMode', 'cloud'),
    taskModels: getSetting('taskModels', {}),
    processing: getSetting('processing', {
      chunkSize: 1200,
      chunkOverlap: 200,
      enableOcr: true,
      enableEmbeddings: true,
      maxChunksPerQuery: 6,
    }),
  });
});

settingsRouter.patch('/', (req, res) => {
  const allowedKeys = new Set([
    'theme',
    'fontSize',
    'compactMode',
    'defaultProviderId',
    'defaultModelId',
    'inferenceMode',
    'taskModels',
    'processing',
  ]);
  const body = req.body as Record<string, unknown>;
  for (const [k, v] of Object.entries(body)) {
    if (allowedKeys.has(k)) {
      setSetting(k, v);
    }
  }
  res.json({ ok: true });
});

// ---------- AI Providers (keys encrypted at rest, never returned to client) ----------
settingsRouter.get('/providers', (_req, res) => {
  res.json(listPublicProviders());
});

settingsRouter.patch('/providers/:id', (req, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    baseUrl: z.string().trim().max(300).optional(),
    apiKey: z.string().max(400).optional(),
    removeApiKey: z.boolean().optional(),
    selectedModel: z.string().trim().max(160).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid provider configuration.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT id, is_local FROM ai_providers WHERE id = ?').get(req.params.id) as
    | { id: string; is_local: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const d = parsed.data;
  const sets: string[] = ['updated_at = ?'];
  const vals: Array<string | number> = [nowIso()];

  if (d.baseUrl !== undefined) {
    if (d.baseUrl.length > 0) {
      try {
        validateProviderBaseUrl(d.baseUrl, { allowLocalNetwork: existing.is_local === 1 });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid base URL.' });
        return;
      }
    }
    sets.push('base_url = ?');
    vals.push(d.baseUrl);
  }
  if (d.enabled !== undefined) { sets.push('enabled = ?'); vals.push(d.enabled ? 1 : 0); }
  if (d.selectedModel !== undefined) { sets.push('selected_model = ?'); vals.push(d.selectedModel); }
  if (d.removeApiKey) {
    sets.push("encrypted_api_key = ''", "last_status = 'unconfigured'", 'last_error = NULL');
  } else if (d.apiKey !== undefined && d.apiKey.trim().length > 0) {
    sets.push('encrypted_api_key = ?');
    vals.push(encryptSecret(d.apiKey.trim()));
  }

  vals.push(req.params.id);
  db.prepare(`UPDATE ai_providers SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  if (d.selectedModel) {
    db.prepare(
      `INSERT OR IGNORE INTO ai_models (id, provider_id, display_name, capabilities_json, updated_at)
       VALUES (?, ?, ?, '["chat"]', ?)`
    ).run(d.selectedModel, req.params.id, d.selectedModel, nowIso());
  }

  const updated = listPublicProviders().find((p) => p.id === req.params.id);
  res.json(updated);
});

settingsRouter.post('/providers/:id/test', async (req, res) => {
  const db = getDb();
  const config = getProviderConfigInternal(req.params.id);
  if (!config) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const adapter = getAdapter(config.kind);
  const result = await adapter.testConnection(config);
  const now = nowIso();

  if (result.ok && result.models?.length) {
    const insertModel = db.prepare(`
      INSERT OR REPLACE INTO ai_models (id, provider_id, display_name, capabilities_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const m of result.models.slice(0, 80)) {
      insertModel.run(m.id, config.id, m.displayName, JSON.stringify(m.capabilities), now);
    }
    if (!config.selectedModel && result.models[0]) {
      db.prepare('UPDATE ai_providers SET selected_model = ? WHERE id = ?').run(result.models[0].id, config.id);
    }
  }

  db.prepare(
    'UPDATE ai_providers SET last_status = ?, last_error = ?, last_checked_at = ?, updated_at = ? WHERE id = ?'
  ).run(result.ok ? 'ready' : 'error', result.ok ? null : result.message, now, now, config.id);

  res.json({
    ok: result.ok,
    message: result.message,
    provider: listPublicProviders().find((p) => p.id === config.id),
  });
});

// ---------- Storage & Index Stats ----------
settingsRouter.get('/storage', (_req, res) => {
  const db = getDb();
  const dbSize = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  const docsSize = getFolderSizeBytes(DOCS_DIR);
  const docCount = (db.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
  const chunkCount = (db.prepare('SELECT COUNT(*) AS c FROM document_chunks').get() as { c: number }).c;
  const embeddingCount = (db.prepare('SELECT COUNT(*) AS c FROM embeddings').get() as { c: number }).c;

  res.json({
    dataDirectory: path.basename(DATA_DIR),
    databaseBytes: dbSize,
    documentsBytes: docsSize,
    documentCount: docCount,
    chunkCount,
    embeddingCount,
  });
});

settingsRouter.post('/reindex-all', (_req, res) => {
  const db = getDb();
  const docs = db.prepare('SELECT id FROM documents').all() as Array<{ id: string }>;
  for (const doc of docs) {
    enqueueDocumentProcessing(doc.id);
  }
  res.json({ ok: true, queued: docs.length });
});

// ---------- Backup Export (NO plaintext API credentials) ----------
settingsRouter.get('/backup/export', async (_req, res) => {
  const db = getDb();
  const zip = new JSZip();

  const tables = [
    'folders',
    'workspaces',
    'documents',
    'document_chunks',
    'conversations',
    'messages',
    'notes',
    'flashcards',
    'quizzes',
    'quiz_attempts',
    'bookmarks',
    'application_settings',
  ];

  const payload: Record<string, unknown> = {
    version: 1,
    exportedAt: nowIso(),
    note: 'API keys are intentionally excluded from StudyOS backups.',
    tables: {},
  };

  for (const tbl of tables) {
    (payload.tables as Record<string, unknown>)[tbl] = db.prepare(`SELECT * FROM ${tbl}`).all();
  }

  // Export non-secret provider metadata only
  (payload.tables as Record<string, unknown>).ai_providers_meta = db
    .prepare('SELECT id, name, kind, is_local, enabled, base_url, selected_model FROM ai_providers')
    .all();

  zip.file('studyos-backup.json', JSON.stringify(payload, null, 2));

  // Include original document files if present
  const docFiles = db.prepare('SELECT stored_filename FROM documents').all() as Array<{ stored_filename: string }>;
  const docsFolder = zip.folder('documents');
  if (docsFolder) {
    for (const d of docFiles) {
      const fullPath = resolveSafePath(DOCS_DIR, d.stored_filename);
      if (fs.existsSync(fullPath)) {
        docsFolder.file(d.stored_filename, await fsp.readFile(fullPath));
      }
    }
  }

  const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="studyos-backup-${stamp}.zip"`);
  res.send(archive);
});

settingsRouter.post('/backup/restore', backupUpload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Upload a StudyOS backup .zip file.' });
    return;
  }

  try {
    const zip = await JSZip.loadAsync(req.file.buffer);
    const jsonFile = zip.file('studyos-backup.json');
    if (!jsonFile) {
      res.status(400).json({ error: 'Invalid backup archive: missing studyos-backup.json.' });
      return;
    }

    const data = JSON.parse(await jsonFile.async('text')) as {
      tables?: Record<string, Array<Record<string, unknown>>>;
    };
    const tables = data.tables;
    if (!tables) {
      res.status(400).json({ error: 'Backup file does not contain valid table data.' });
      return;
    }

    const db = getDb();
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      const restoreOrder = [
        'folders',
        'workspaces',
        'documents',
        'document_chunks',
        'conversations',
        'messages',
        'notes',
        'flashcards',
        'quizzes',
        'quiz_attempts',
        'bookmarks',
        'application_settings',
      ];

      for (const tbl of restoreOrder) {
        const rows = tables[tbl];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const firstCols = Object.keys(rows[0]).filter((c) => /^[a-z_]+$/.test(c));
        if (!firstCols.length) continue;
        const placeholders = firstCols.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT OR REPLACE INTO ${tbl} (${firstCols.join(',')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...firstCols.map((c) => (row[c] === undefined ? null : (row[c] as string | number | null))));
        }
      }
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }

    // Restore original document files safely
    const docEntries = Object.keys(zip.files).filter((n) => n.startsWith('documents/') && !n.endsWith('/'));
    for (const entry of docEntries) {
      const filename = path.basename(entry);
      if (!filename || filename.includes('..')) continue;
      const target = resolveSafePath(DOCS_DIR, filename);
      const buf = await zip.files[entry].async('nodebuffer');
      await fsp.writeFile(target, buf);
    }

    res.json({ ok: true, restoredDocuments: docEntries.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to restore backup archive.' });
  }
});

// ---------- Destructive Reset ----------
settingsRouter.delete('/data/all', async (req, res) => {
  if (req.query.confirm !== 'DELETE_ALL_DATA') {
    res.status(400).json({ error: 'Confirmation required.' });
    return;
  }
  const db = getDb();
  const docs = db.prepare('SELECT stored_filename FROM documents').all() as Array<{ stored_filename: string }>;
  for (const d of docs) {
    await fsp.unlink(resolveSafePath(DOCS_DIR, d.stored_filename)).catch(() => {});
  }
  for (const tbl of [
    'embeddings',
    'document_chunks',
    'documents',
    'messages',
    'conversations',
    'notes',
    'flashcards',
    'quiz_attempts',
    'quizzes',
    'bookmarks',
    'workspaces',
    'history_events',
  ]) {
    db.prepare(`DELETE FROM ${tbl}`).run();
  }
  db.prepare('DELETE FROM folders WHERE is_default = 0').run();
  res.json({ ok: true });
});
