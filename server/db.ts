import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { DB_PATH, DEFAULT_SUBJECTS, ensureStorageDirs } from './config.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureStorageDirs();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(db);
  seedDefaults(db);
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function newId(prefix = ''): string {
  const raw = crypto.randomUUID();
  return prefix ? `${prefix}_${raw.replace(/-/g, '').slice(0, 16)}` : raw;
}

export function nowIso(): string {
  return new Date().toISOString();
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT 'General Knowledge',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        original_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        stored_filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        extension TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT 'General Knowledge',
        folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        page_count INTEGER NOT NULL DEFAULT 0,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        embedding_count INTEGER NOT NULL DEFAULT 0,
        embedding_mode TEXT NOT NULL DEFAULT 'none',
        status TEXT NOT NULL DEFAULT 'pending',
        progress INTEGER NOT NULL DEFAULT 0,
        status_message TEXT NOT NULL DEFAULT 'Queued for processing',
        error_message TEXT,
        ocr_used INTEGER NOT NULL DEFAULT 0,
        extracted_chars INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        last_opened_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_documents_sha256 ON documents(sha256);
      CREATE INDEX IF NOT EXISTS idx_documents_workspace ON documents(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_documents_subject ON documents(subject);
      CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);

      CREATE TABLE IF NOT EXISTS document_chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        page_number INTEGER,
        section_heading TEXT,
        content TEXT NOT NULL,
        token_estimate INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_document ON document_chunks(document_id);

      CREATE TABLE IF NOT EXISTS embeddings (
        chunk_id TEXT PRIMARY KEY REFERENCES document_chunks(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        vector_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_embeddings_document ON embeddings(document_id);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        study_mode TEXT NOT NULL DEFAULT 'general',
        knowledge_source TEXT NOT NULL DEFAULT 'hybrid',
        difficulty TEXT NOT NULL DEFAULT 'intermediate',
        provider_id TEXT,
        model_id TEXT,
        document_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_workspace ON conversations(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT 'General Knowledge',
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        source_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
        source_page INTEGER,
        source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notes_workspace ON notes(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_notes_subject ON notes(subject);

      CREATE TABLE IF NOT EXISTS flashcards (
        id TEXT PRIMARY KEY,
        front TEXT NOT NULL,
        back TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT 'General Knowledge',
        deck_name TEXT NOT NULL DEFAULT 'General',
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        source_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
        source_page INTEGER,
        status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'review', 'understood')),
        review_count INTEGER NOT NULL DEFAULT 0,
        last_reviewed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_flashcards_workspace ON flashcards(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_flashcards_deck ON flashcards(deck_name);

      CREATE TABLE IF NOT EXISTS quizzes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT 'General Knowledge',
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        source_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
        questions_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS quiz_attempts (
        id TEXT PRIMARY KEY,
        quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        answers_json TEXT NOT NULL DEFAULT '{}',
        score INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz ON quiz_attempts(quiz_id);

      CREATE TABLE IF NOT EXISTS bookmarks (
        id TEXT PRIMARY KEY,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
        target_type TEXT NOT NULL CHECK(target_type IN ('document', 'note', 'conversation', 'flashcard')),
        target_id TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('gemini', 'openai', 'anthropic', 'openrouter', 'custom', 'ollama', 'local-openai')),
        is_local INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 0,
        base_url TEXT NOT NULL DEFAULT '',
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        selected_model TEXT NOT NULL DEFAULT '',
        last_status TEXT NOT NULL DEFAULT 'unconfigured',
        last_error TEXT,
        last_checked_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_models (
        id TEXT NOT NULL,
        provider_id TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
        display_name TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '["chat"]',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (provider_id, id)
      );

      CREATE TABLE IF NOT EXISTS history_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        target_type TEXT,
        target_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_history_created ON history_events(created_at DESC);

      CREATE TABLE IF NOT EXISTS application_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS upload_sessions (
        id TEXT PRIMARY KEY,
        original_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        total_size INTEGER NOT NULL,
        total_chunks INTEGER NOT NULL,
        received_chunks_json TEXT NOT NULL DEFAULT '[]',
        subject TEXT NOT NULL DEFAULT 'General Knowledge',
        workspace_id TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(1, nowIso());
  }
}

function seedDefaults(db: DatabaseSync): void {
  const now = nowIso();

  const insertFolder = db.prepare(
    'INSERT OR IGNORE INTO folders (id, name, is_default, created_at) VALUES (?, ?, 1, ?)'
  );
  for (const subject of DEFAULT_SUBJECTS) {
    const id = `subj_${subject.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    insertFolder.run(id, subject, now);
  }

  const hasGeminiEnv = Boolean(process.env.GEMINI_API_KEY?.trim());
  const insertProvider = db.prepare(`
    INSERT OR IGNORE INTO ai_providers
      (id, name, kind, is_local, enabled, base_url, encrypted_api_key, selected_model, last_status, last_error, last_checked_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, NULL, NULL, ?)
  `);

  insertProvider.run(
    'gemini',
    'Google Gemini',
    'gemini',
    0,
    1,
    'https://generativelanguage.googleapis.com',
    'gemini-helium',
    hasGeminiEnv ? 'ready' : 'unconfigured',
    now
  );
  insertProvider.run('openai', 'OpenAI', 'openai', 0, 0, 'https://api.openai.com/v1', 'gpt-4o-mini', 'unconfigured', now);
  insertProvider.run('anthropic', 'Anthropic', 'anthropic', 0, 0, 'https://api.anthropic.com/v1', 'claude-3-5-sonnet-latest', 'unconfigured', now);
  insertProvider.run('openrouter', 'OpenRouter', 'openrouter', 0, 0, 'https://openrouter.ai/api/v1', 'openai/gpt-4o-mini', 'unconfigured', now);
  insertProvider.run('custom', 'Custom OpenAI-Compatible', 'custom', 0, 0, '', '', 'unconfigured', now);
  insertProvider.run('ollama', 'Ollama (Local)', 'ollama', 1, 0, 'http://localhost:11434', '', 'unconfigured', now);
  insertProvider.run('local-openai', 'Local OpenAI Server', 'local-openai', 1, 0, 'http://localhost:1234/v1', '', 'unconfigured', now);

  const insertModel = db.prepare(`
    INSERT OR IGNORE INTO ai_models (id, provider_id, display_name, capabilities_json, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  insertModel.run('gemini-helium', 'gemini', 'Gemini Helium (Fast & Balanced)', '["chat","vision","ocr"]', now);
  insertModel.run('gemini-3.5-flash-lite', 'gemini', 'Gemini 3.5 Flash Lite', '["chat","vision"]', now);
  insertModel.run('gemini-4-neon', 'gemini', 'Gemini 4 Neon (STEM & Math)', '["chat","vision"]', now);
  insertModel.run('gemini-4-carbon', 'gemini', 'Gemini 4 Carbon (Deep Reasoning)', '["chat"]', now);
  insertModel.run('gemini-embedding-2', 'gemini', 'Gemini Embedding 2', '["embedding"]', now);

  insertModel.run('gpt-4o-mini', 'openai', 'GPT-4o mini', '["chat","vision"]', now);
  insertModel.run('gpt-4o', 'openai', 'GPT-4o', '["chat","vision"]', now);
  insertModel.run('text-embedding-3-small', 'openai', 'text-embedding-3-small', '["embedding"]', now);

  insertModel.run('claude-3-5-sonnet-latest', 'anthropic', 'Claude 3.5 Sonnet', '["chat"]', now);
  insertModel.run('claude-3-5-haiku-latest', 'anthropic', 'Claude 3.5 Haiku', '["chat"]', now);

  insertModel.run('openai/gpt-4o-mini', 'openrouter', 'OpenAI GPT-4o mini (OR)', '["chat"]', now);
  insertModel.run('anthropic/claude-3.5-sonnet', 'openrouter', 'Anthropic Claude 3.5 Sonnet (OR)', '["chat"]', now);
  insertModel.run('google/gemini-2.5-flash', 'openrouter', 'Google Gemini Flash (OR)', '["chat"]', now);

  const defaultSettings: Record<string, unknown> = {
    theme: 'system',
    fontSize: 'medium',
    compactMode: false,
    defaultProviderId: 'gemini',
    defaultModelId: 'gemini-helium',
    inferenceMode: 'cloud',
    taskModels: {
      general: { providerId: 'gemini', modelId: 'gemini-helium' },
      documentAnalysis: { providerId: 'gemini', modelId: 'gemini-helium' },
      mathReasoning: { providerId: 'gemini', modelId: 'gemini-helium' },
      summarization: { providerId: 'gemini', modelId: 'gemini-helium' },
      embedding: { providerId: 'gemini', modelId: 'gemini-embedding-2' },
    },
    processing: {
      chunkSize: 1200,
      chunkOverlap: 200,
      enableOcr: true,
      enableEmbeddings: true,
      maxChunksPerQuery: 6,
    },
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?)'
  );
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, JSON.stringify(v), now);
  }
}

export function getSetting<T>(key: string, fallback: T): T {
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM application_settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: unknown): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO application_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), nowIso());
}

export function logHistoryEvent(
  eventType: string,
  title: string,
  subtitle = '',
  targetType?: string,
  targetId?: string,
  metadata: Record<string, unknown> = {}
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO history_events (id, event_type, title, subtitle, target_type, target_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(newId('hist'), eventType, title, subtitle, targetType ?? null, targetId ?? null, JSON.stringify(metadata), nowIso());
}
