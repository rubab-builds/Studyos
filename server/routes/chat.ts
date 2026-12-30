import express from 'express';
import { z } from 'zod';
import { getDb, getSetting, logHistoryEvent, newId, nowIso } from '../db.ts';
import { retrieveRelevantChunks } from '../pipeline/rag.ts';
import {
  buildStudySystemPrompt,
  type DifficultyLevel,
  type KnowledgeSource,
  type StudyMode,
} from '../prompts.ts';
import { resolveActiveProvider } from '../providers/index.ts';
import type { ChatMessageInput } from '../providers/types.ts';

export const chatRouter = express.Router();

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

function mapConversation(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    title: String(row.title),
    workspaceId: row.workspace_id ? String(row.workspace_id) : null,
    studyMode: String(row.study_mode) as StudyMode,
    knowledgeSource: String(row.knowledge_source) as KnowledgeSource,
    difficulty: String(row.difficulty) as DifficultyLevel,
    providerId: row.provider_id ? String(row.provider_id) : null,
    modelId: row.model_id ? String(row.model_id) : null,
    documentIds: parseJson<string[]>(row.document_ids_json, []),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMessage(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    role: String(row.role) as 'user' | 'assistant' | 'system',
    content: String(row.content),
    citations: parseJson<
      Array<{
        documentId: string;
        documentName: string;
        pageNumber: number | null;
        sectionHeading: string | null;
        score: number;
        snippet: string;
        method: string;
      }>
    >(row.citations_json, []),
    attachments: parseJson<Array<{ name: string; mimeType: string }>>(row.attachments_json, []),
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: String(row.created_at),
  };
}

chatRouter.get('/conversations', (req, res) => {
  const db = getDb();
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId.trim() : '';

  const conds: string[] = [];
  const args: string[] = [];
  if (q) {
    conds.push(
      '(title LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id AND m.content LIKE ?))'
    );
    args.push(`%${q}%`, `%${q}%`);
  }
  if (workspaceId) {
    conds.push('workspace_id = ?');
    args.push(workspaceId);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM conversations ${where} ORDER BY updated_at DESC LIMIT 120`)
    .all(...args) as Array<Record<string, unknown>>;

  res.json(rows.map(mapConversation));
});

chatRouter.post('/conversations', (req, res) => {
  const schema = z.object({
    title: z.string().trim().max(120).optional(),
    workspaceId: z.string().trim().nullable().optional(),
    studyMode: z
      .enum(['general', 'learn', 'deep_study', 'quick_revision', 'exam_prep', 'problem_solver', 'research'])
      .optional(),
    knowledgeSource: z.enum(['documents_only', 'general', 'hybrid']).optional(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
    providerId: z.string().trim().nullable().optional(),
    modelId: z.string().trim().nullable().optional(),
    documentIds: z.array(z.string()).max(30).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation settings.' });
    return;
  }

  const db = getDb();
  const id = newId('conv');
  const now = nowIso();
  const d = parsed.data;
  db.prepare(
    `INSERT INTO conversations (
      id, title, workspace_id, study_mode, knowledge_source, difficulty,
      provider_id, model_id, document_ids_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    d.title || 'New study session',
    d.workspaceId || null,
    d.studyMode || 'general',
    d.knowledgeSource || 'hybrid',
    d.difficulty || 'intermediate',
    d.providerId || getSetting<string>('defaultProviderId', 'gemini'),
    d.modelId || getSetting<string>('defaultModelId', 'gemini-helium'),
    JSON.stringify(d.documentIds ?? []),
    now,
    now
  );

  const created = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json(mapConversation(created));
});

chatRouter.get('/conversations/:id', (req, res) => {
  const db = getDb();
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const msgs = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(req.params.id) as Array<Record<string, unknown>>;
  res.json({
    conversation: mapConversation(conv),
    messages: msgs.map(mapMessage),
  });
});

chatRouter.patch('/conversations/:id', (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(120).optional(),
    workspaceId: z.string().trim().nullable().optional(),
    studyMode: z
      .enum(['general', 'learn', 'deep_study', 'quick_revision', 'exam_prep', 'problem_solver', 'research'])
      .optional(),
    knowledgeSource: z.enum(['documents_only', 'general', 'hybrid']).optional(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
    providerId: z.string().trim().nullable().optional(),
    modelId: z.string().trim().nullable().optional(),
    documentIds: z.array(z.string()).max(30).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation update payload.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM conversations WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const d = parsed.data;
  const sets: string[] = ['updated_at = ?'];
  const vals: Array<string | null> = [nowIso()];
  if (d.title !== undefined) { sets.push('title = ?'); vals.push(d.title); }
  if (d.workspaceId !== undefined) { sets.push('workspace_id = ?'); vals.push(d.workspaceId || null); }
  if (d.studyMode !== undefined) { sets.push('study_mode = ?'); vals.push(d.studyMode); }
  if (d.knowledgeSource !== undefined) { sets.push('knowledge_source = ?'); vals.push(d.knowledgeSource); }
  if (d.difficulty !== undefined) { sets.push('difficulty = ?'); vals.push(d.difficulty); }
  if (d.providerId !== undefined) { sets.push('provider_id = ?'); vals.push(d.providerId || null); }
  if (d.modelId !== undefined) { sets.push('model_id = ?'); vals.push(d.modelId || null); }
  if (d.documentIds !== undefined) { sets.push('document_ids_json = ?'); vals.push(JSON.stringify(d.documentIds)); }

  vals.push(req.params.id);
  db.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const updated = db.prepare('SELECT * FROM conversations WHERE id = ?').get(req.params.id) as Record<string, unknown>;
  res.json(mapConversation(updated));
});

chatRouter.delete('/conversations/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM conversations WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

chatRouter.post('/stream', async (req, res) => {
  const schema = z.object({
    conversationId: z.string().min(1),
    prompt: z.string().trim().min(1).max(32000),
    studyMode: z
      .enum(['general', 'learn', 'deep_study', 'quick_revision', 'exam_prep', 'problem_solver', 'research'])
      .optional(),
    knowledgeSource: z.enum(['documents_only', 'general', 'hybrid']).optional(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
    providerId: z.string().trim().optional(),
    modelId: z.string().trim().optional(),
    documentIds: z.array(z.string()).max(30).optional(),
    workspaceId: z.string().trim().nullable().optional(),
    truncateFromMessageId: z.string().trim().optional(),
    attachments: z
      .array(
        z.object({
          name: z.string(),
          mimeType: z.string(),
          dataBase64: z.string(),
        })
      )
      .max(4)
      .optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat request payload.' });
    return;
  }

  const db = getDb();
  const body = parsed.data;
  const convRow = db.prepare('SELECT * FROM conversations WHERE id = ?').get(body.conversationId) as
    | Record<string, unknown>
    | undefined;
  if (!convRow) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const studyMode = (body.studyMode || convRow.study_mode || 'general') as StudyMode;
  const knowledgeSource = (body.knowledgeSource || convRow.knowledge_source || 'hybrid') as KnowledgeSource;
  const difficulty = (body.difficulty || convRow.difficulty || 'intermediate') as DifficultyLevel;
  const workspaceId = body.workspaceId !== undefined ? body.workspaceId : convRow.workspace_id ? String(convRow.workspace_id) : null;
  const documentIds = body.documentIds ?? parseJson<string[]>(convRow.document_ids_json, []);

  // Resolve provider & model (strictly respects local vs cloud boundary)
  let resolved: ReturnType<typeof resolveActiveProvider>;
  try {
    resolved = resolveActiveProvider(
      body.providerId || (convRow.provider_id ? String(convRow.provider_id) : undefined),
      body.modelId || (convRow.model_id ? String(convRow.model_id) : undefined)
    );
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to resolve AI provider.' });
    return;
  }

  // Handle edit/regenerate by removing target message and any messages after it
  if (body.truncateFromMessageId) {
    const targetMsg = db
      .prepare('SELECT created_at FROM messages WHERE id = ? AND conversation_id = ?')
      .get(body.truncateFromMessageId, body.conversationId) as { created_at: string } | undefined;
    if (targetMsg) {
      db.prepare('DELETE FROM messages WHERE conversation_id = ? AND created_at >= ?').run(
        body.conversationId,
        targetMsg.created_at
      );
    }
  }

  // Persist user message immediately
  const userMsgId = newId('msg');
  const userCreatedAt = nowIso();
  const safeAttMeta = (body.attachments ?? []).map((a) => ({ name: a.name, mimeType: a.mimeType }));
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, citations_json, attachments_json, metadata_json, created_at)
     VALUES (?, ?, 'user', ?, '[]', ?, '{}', ?)`
  ).run(userMsgId, body.conversationId, body.prompt, JSON.stringify(safeAttMeta), userCreatedAt);

  // Auto-title conversation on first user message
  const msgCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ?')
    .get(body.conversationId) as { cnt: number };
  if (msgCountRow.cnt === 1 && String(convRow.title) === 'New study session') {
    const autoTitle = body.prompt.replace(/\s+/g, ' ').slice(0, 64);
    db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(autoTitle, body.conversationId);
  }

  db.prepare(
    `UPDATE conversations
     SET study_mode = ?, knowledge_source = ?, difficulty = ?, provider_id = ?, model_id = ?,
         workspace_id = ?, document_ids_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    studyMode,
    knowledgeSource,
    difficulty,
    resolved.config.id,
    resolved.model,
    workspaceId,
    JSON.stringify(documentIds),
    nowIso(),
    body.conversationId
  );

  // Prepare SSE response headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const abortController = new AbortController();
  req.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const sendEvent = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    let citations: Array<{
      documentId: string;
      documentName: string;
      pageNumber: number | null;
      sectionHeading: string | null;
      score: number;
      snippet: string;
      method: string;
    }> = [];
    let retrievedChunks: Awaited<ReturnType<typeof retrieveRelevantChunks>>['chunks'] = [];
    let retrievalMode: string = 'none';

    if (knowledgeSource !== 'general') {
      const rag = await retrieveRelevantChunks({
        query: body.prompt,
        workspaceId,
        documentIds: documentIds.length ? documentIds : undefined,
        topK: studyMode === 'research' ? 10 : 6,
        strictLocal: resolved.config.isLocal,
      });
      retrievedChunks = rag.chunks;
      retrievalMode = rag.mode;
      citations = rag.chunks.map((c) => ({
        documentId: c.documentId,
        documentName: c.documentName,
        pageNumber: c.pageNumber,
        sectionHeading: c.sectionHeading,
        score: Number(c.score.toFixed(3)),
        snippet: c.content.slice(0, 260),
        method: c.method,
      }));
    }

    const workspaceContext = workspaceId
      ? (db
          .prepare('SELECT title, subject, description FROM workspaces WHERE id = ?')
          .get(workspaceId) as { title: string; subject: string; description: string } | undefined) ?? null
      : null;

    const systemInstruction = buildStudySystemPrompt({
      studyMode,
      knowledgeSource,
      difficulty,
      chunks: retrievedChunks,
      workspaceContext,
    });

    const historyRows = db
      .prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 24')
      .all(body.conversationId) as Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;

    const chatMessages: ChatMessageInput[] = historyRows.map((m, idx) => {
      if (idx === historyRows.length - 1 && m.role === 'user' && body.attachments?.length) {
        return { role: m.role, content: m.content, attachments: body.attachments };
      }
      return { role: m.role, content: m.content };
    });

    sendEvent('meta', {
      userMessageId: userMsgId,
      citations,
      retrievalMode,
      providerId: resolved.config.id,
      providerName: resolved.config.name,
      model: resolved.model,
      isLocal: resolved.config.isLocal,
    });

    const fullReply = await resolved.adapter.streamChat(
      resolved.config,
      {
        model: resolved.model,
        systemInstruction,
        messages: chatMessages,
        signal: abortController.signal,
      },
      (delta) => {
        sendEvent('delta', { text: delta });
      }
    );

    const assistantMsgId = newId('msg');
    const finalContent = fullReply || (abortController.signal.aborted ? 'Generation stopped.' : '');
    const metadata = {
      providerId: resolved.config.id,
      providerName: resolved.config.name,
      model: resolved.model,
      isLocal: resolved.config.isLocal,
      studyMode,
      knowledgeSource,
      retrievalMode,
      aborted: abortController.signal.aborted,
    };

    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, citations_json, attachments_json, metadata_json, created_at)
       VALUES (?, ?, 'assistant', ?, ?, '[]', ?, ?)`
    ).run(assistantMsgId, body.conversationId, finalContent, JSON.stringify(citations), JSON.stringify(metadata), nowIso());

    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso(), body.conversationId);
    logHistoryEvent(
      'ai_query',
      body.prompt.slice(0, 80),
      `${resolved.config.name} · ${resolved.model}`,
      'conversation',
      body.conversationId,
      { studyMode, isLocal: resolved.config.isLocal }
    );

    sendEvent('done', {
      assistantMessageId: assistantMsgId,
      citations,
      metadata,
    });
    res.end();
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Streaming request failed.';
    sendEvent('error', { error: errorMsg });
    res.end();
  }
});
