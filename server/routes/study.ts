import express from 'express';
import { z } from 'zod';
import { getDb, getSetting, logHistoryEvent, newId, nowIso } from '../db.ts';
import { retrieveRelevantChunks } from '../pipeline/rag.ts';
import { resolveActiveProvider } from '../providers/index.ts';

export const studyRouter = express.Router();

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

function extractJsonArrayOrObject(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

// ---------- Dashboard Overview ----------
studyRouter.get('/overview', (_req, res) => {
  const db = getDb();
  const docCount = (db.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
  const noteCount = (db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number }).c;
  const flashcardCount = (db.prepare('SELECT COUNT(*) AS c FROM flashcards').get() as { c: number }).c;
  const dueFlashcards = (db.prepare("SELECT COUNT(*) AS c FROM flashcards WHERE status != 'understood'").get() as { c: number }).c;
  const workspaceCount = (db.prepare('SELECT COUNT(*) AS c FROM workspaces').get() as { c: number }).c;
  const conversationCount = (db.prepare('SELECT COUNT(*) AS c FROM conversations').get() as { c: number }).c;

  const recentDocs = db
    .prepare('SELECT id, display_name, subject, status, page_count, updated_at FROM documents ORDER BY updated_at DESC LIMIT 5')
    .all() as Array<Record<string, unknown>>;

  const recentConversations = db
    .prepare('SELECT id, title, study_mode, model_id, updated_at FROM conversations ORDER BY updated_at DESC LIMIT 5')
    .all() as Array<Record<string, unknown>>;

  const recentNotes = db
    .prepare('SELECT id, title, subject, updated_at FROM notes ORDER BY updated_at DESC LIMIT 4')
    .all() as Array<Record<string, unknown>>;

  res.json({
    counts: {
      documents: docCount,
      notes: noteCount,
      flashcards: flashcardCount,
      dueFlashcards,
      workspaces: workspaceCount,
      conversations: conversationCount,
    },
    recentDocuments: recentDocs.map((d) => ({
      id: String(d.id),
      displayName: String(d.display_name),
      subject: String(d.subject),
      status: String(d.status),
      pageCount: Number(d.page_count),
      updatedAt: String(d.updated_at),
    })),
    recentConversations: recentConversations.map((c) => ({
      id: String(c.id),
      title: String(c.title),
      studyMode: String(c.study_mode),
      modelId: c.model_id ? String(c.model_id) : null,
      updatedAt: String(c.updated_at),
    })),
    recentNotes: recentNotes.map((n) => ({
      id: String(n.id),
      title: String(n.title),
      subject: String(n.subject),
      updatedAt: String(n.updated_at),
    })),
  });
});

// ---------- Workspaces ----------
studyRouter.get('/workspaces', (req, res) => {
  const db = getDb();
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const where = q ? 'WHERE w.title LIKE ? OR w.subject LIKE ? OR w.description LIKE ?' : '';
  const args = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];

  const rows = db
    .prepare(
      `SELECT w.*,
              (SELECT COUNT(*) FROM documents d WHERE d.workspace_id = w.id) AS doc_count,
              (SELECT COUNT(*) FROM notes n WHERE n.workspace_id = w.id) AS note_count,
              (SELECT COUNT(*) FROM conversations c WHERE c.workspace_id = w.id) AS conv_count,
              (SELECT COUNT(*) FROM flashcards f WHERE f.workspace_id = w.id) AS card_count,
              (SELECT COUNT(*) FROM quizzes qz WHERE qz.workspace_id = w.id) AS quiz_count
       FROM workspaces w
       ${where}
       ORDER BY w.updated_at DESC`
    )
    .all(...args) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      description: String(r.description),
      subject: String(r.subject),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      counts: {
        documents: Number(r.doc_count),
        notes: Number(r.note_count),
        conversations: Number(r.conv_count),
        flashcards: Number(r.card_count),
        quizzes: Number(r.quiz_count),
      },
    }))
  );
});

studyRouter.post('/workspaces', (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).optional(),
    subject: z.string().trim().min(1).max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Workspace title is required.' });
    return;
  }
  const db = getDb();
  const id = newId('ws');
  const now = nowIso();
  db.prepare(
    'INSERT INTO workspaces (id, title, description, subject, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, parsed.data.title, parsed.data.description || '', parsed.data.subject || 'General Knowledge', now, now);

  res.status(201).json({
    id,
    title: parsed.data.title,
    description: parsed.data.description || '',
    subject: parsed.data.subject || 'General Knowledge',
    createdAt: now,
    updatedAt: now,
    counts: { documents: 0, notes: 0, conversations: 0, flashcards: 0, quizzes: 0 },
  });
});

studyRouter.patch('/workspaces/:id', (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).optional(),
    subject: z.string().trim().min(1).max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid workspace update payload.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Workspace not found.' });
    return;
  }
  const sets: string[] = ['updated_at = ?'];
  const vals: string[] = [nowIso()];
  if (parsed.data.title !== undefined) { sets.push('title = ?'); vals.push(parsed.data.title); }
  if (parsed.data.description !== undefined) { sets.push('description = ?'); vals.push(parsed.data.description); }
  if (parsed.data.subject !== undefined) { sets.push('subject = ?'); vals.push(parsed.data.subject); }
  vals.push(req.params.id);
  db.prepare(`UPDATE workspaces SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  res.json({ ok: true });
});

studyRouter.delete('/workspaces/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM workspaces WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Bookmarks ----------
studyRouter.get('/bookmarks', (req, res) => {
  const db = getDb();
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId.trim() : '';
  const rows = workspaceId
    ? (db.prepare('SELECT * FROM bookmarks WHERE workspace_id = ? ORDER BY created_at DESC').all(workspaceId) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM bookmarks ORDER BY created_at DESC LIMIT 100').all() as Array<Record<string, unknown>>);
  res.json(
    rows.map((r) => ({
      id: String(r.id),
      workspaceId: r.workspace_id ? String(r.workspace_id) : null,
      targetType: String(r.target_type),
      targetId: String(r.target_id),
      label: String(r.label),
      createdAt: String(r.created_at),
    }))
  );
});

studyRouter.post('/bookmarks', (req, res) => {
  const schema = z.object({
    workspaceId: z.string().trim().nullable().optional(),
    targetType: z.enum(['document', 'note', 'conversation', 'flashcard']),
    targetId: z.string().min(1),
    label: z.string().trim().min(1).max(160),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid bookmark payload.' });
    return;
  }
  const db = getDb();
  const id = newId('bmk');
  const now = nowIso();
  db.prepare(
    'INSERT INTO bookmarks (id, workspace_id, target_type, target_id, label, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, parsed.data.workspaceId || null, parsed.data.targetType, parsed.data.targetId, parsed.data.label, now);
  res.status(201).json({ id, ...parsed.data, createdAt: now });
});

studyRouter.delete('/bookmarks/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM bookmarks WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Notes ----------
studyRouter.get('/notes', (req, res) => {
  const db = getDb();
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const subject = typeof req.query.subject === 'string' ? req.query.subject.trim() : '';
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId.trim() : '';

  const conds: string[] = [];
  const args: string[] = [];
  if (q) {
    conds.push('(n.title LIKE ? OR n.content LIKE ? OR n.tags_json LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (subject && subject !== 'All') {
    conds.push('n.subject = ?');
    args.push(subject);
  }
  if (workspaceId) {
    conds.push('n.workspace_id = ?');
    args.push(workspaceId);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT n.*, d.display_name AS source_document_name
       FROM notes n
       LEFT JOIN documents d ON d.id = n.source_document_id
       ${where}
       ORDER BY n.updated_at DESC`
    )
    .all(...args) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      content: String(r.content),
      subject: String(r.subject),
      workspaceId: r.workspace_id ? String(r.workspace_id) : null,
      sourceDocumentId: r.source_document_id ? String(r.source_document_id) : null,
      sourceDocumentName: r.source_document_name ? String(r.source_document_name) : null,
      sourcePage: r.source_page !== null ? Number(r.source_page) : null,
      sourceConversationId: r.source_conversation_id ? String(r.source_conversation_id) : null,
      tags: parseJson<string[]>(r.tags_json, []),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }))
  );
});

studyRouter.post('/notes', (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(160),
    content: z.string().max(200000).optional(),
    subject: z.string().trim().optional(),
    workspaceId: z.string().trim().nullable().optional(),
    sourceDocumentId: z.string().trim().nullable().optional(),
    sourcePage: z.number().int().positive().nullable().optional(),
    sourceConversationId: z.string().trim().nullable().optional(),
    tags: z.array(z.string().trim()).max(16).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Note title is required.' });
    return;
  }
  const db = getDb();
  const id = newId('note');
  const now = nowIso();
  const d = parsed.data;
  db.prepare(
    `INSERT INTO notes (
      id, title, content, subject, workspace_id, source_document_id, source_page,
      source_conversation_id, tags_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    d.title,
    d.content || '',
    d.subject || 'General Knowledge',
    d.workspaceId || null,
    d.sourceDocumentId || null,
    d.sourcePage ?? null,
    d.sourceConversationId || null,
    JSON.stringify(d.tags ?? []),
    now,
    now
  );
  logHistoryEvent('note_created', d.title, d.subject || 'General Knowledge', 'note', id);
  res.status(201).json({
    id,
    title: d.title,
    content: d.content || '',
    subject: d.subject || 'General Knowledge',
    workspaceId: d.workspaceId || null,
    sourceDocumentId: d.sourceDocumentId || null,
    sourcePage: d.sourcePage ?? null,
    sourceConversationId: d.sourceConversationId || null,
    tags: d.tags ?? [],
    createdAt: now,
    updatedAt: now,
  });
});

studyRouter.patch('/notes/:id', (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(160).optional(),
    content: z.string().max(200000).optional(),
    subject: z.string().trim().optional(),
    workspaceId: z.string().trim().nullable().optional(),
    tags: z.array(z.string().trim()).max(16).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid note update payload.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM notes WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  const d = parsed.data;
  const sets: string[] = ['updated_at = ?'];
  const vals: Array<string | null> = [nowIso()];
  if (d.title !== undefined) { sets.push('title = ?'); vals.push(d.title); }
  if (d.content !== undefined) { sets.push('content = ?'); vals.push(d.content); }
  if (d.subject !== undefined) { sets.push('subject = ?'); vals.push(d.subject); }
  if (d.workspaceId !== undefined) { sets.push('workspace_id = ?'); vals.push(d.workspaceId || null); }
  if (d.tags !== undefined) { sets.push('tags_json = ?'); vals.push(JSON.stringify(d.tags)); }
  vals.push(req.params.id);
  db.prepare(`UPDATE notes SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  res.json({ ok: true, updatedAt: vals[0] });
});

studyRouter.delete('/notes/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM notes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Flashcards ----------
studyRouter.get('/flashcards', (req, res) => {
  const db = getDb();
  const deck = typeof req.query.deck === 'string' ? req.query.deck.trim() : '';
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

  const conds: string[] = [];
  const args: string[] = [];
  if (deck && deck !== 'All') { conds.push('deck_name = ?'); args.push(deck); }
  if (workspaceId) { conds.push('workspace_id = ?'); args.push(workspaceId); }
  if (status && status !== 'all') { conds.push('status = ?'); args.push(status); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM flashcards ${where} ORDER BY created_at DESC`).all(...args) as Array<
    Record<string, unknown>
  >;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      front: String(r.front),
      back: String(r.back),
      subject: String(r.subject),
      deckName: String(r.deck_name),
      workspaceId: r.workspace_id ? String(r.workspace_id) : null,
      sourceDocumentId: r.source_document_id ? String(r.source_document_id) : null,
      sourcePage: r.source_page !== null ? Number(r.source_page) : null,
      status: String(r.status),
      reviewCount: Number(r.review_count),
      lastReviewedAt: r.last_reviewed_at ? String(r.last_reviewed_at) : null,
      createdAt: String(r.created_at),
    }))
  );
});

studyRouter.post('/flashcards', (req, res) => {
  const schema = z.object({
    front: z.string().trim().min(1).max(1000),
    back: z.string().trim().min(1).max(2000),
    subject: z.string().trim().optional(),
    deckName: z.string().trim().optional(),
    workspaceId: z.string().trim().nullable().optional(),
    sourceDocumentId: z.string().trim().nullable().optional(),
    sourcePage: z.number().int().positive().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Question and answer are required.' });
    return;
  }
  const db = getDb();
  const id = newId('fc');
  const now = nowIso();
  const d = parsed.data;
  db.prepare(
    `INSERT INTO flashcards (
      id, front, back, subject, deck_name, workspace_id, source_document_id, source_page, status, review_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', 0, ?)`
  ).run(
    id,
    d.front,
    d.back,
    d.subject || 'General Knowledge',
    d.deckName || 'General',
    d.workspaceId || null,
    d.sourceDocumentId || null,
    d.sourcePage ?? null,
    now
  );
  res.status(201).json({
    id,
    ...d,
    subject: d.subject || 'General Knowledge',
    deckName: d.deckName || 'General',
    status: 'new',
    reviewCount: 0,
    lastReviewedAt: null,
    createdAt: now,
  });
});

studyRouter.post('/flashcards/generate', async (req, res) => {
  const schema = z.object({
    topic: z.string().trim().max(400).optional(),
    documentId: z.string().trim().nullable().optional(),
    noteId: z.string().trim().nullable().optional(),
    workspaceId: z.string().trim().nullable().optional(),
    deckName: z.string().trim().max(80).optional(),
    subject: z.string().trim().max(60).optional(),
    count: z.number().int().min(3).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid flashcard generation request.' });
    return;
  }

  const db = getDb();
  const d = parsed.data;
  const count = d.count ?? 8;
  let sourceContext = '';
  let resolvedSubject = d.subject || 'General Knowledge';
  let resolvedDeck = d.deckName || d.topic?.slice(0, 40) || 'Study Deck';

  if (d.documentId) {
    const doc = db.prepare('SELECT display_name, subject FROM documents WHERE id = ?').get(d.documentId) as
      | { display_name: string; subject: string }
      | undefined;
    if (doc) {
      resolvedSubject = doc.subject;
      resolvedDeck = d.deckName || doc.display_name.slice(0, 40);
    }
    const rag = await retrieveRelevantChunks({
      query: d.topic || 'key concepts definitions formulas theorems summary',
      documentIds: [d.documentId],
      topK: 8,
    });
    sourceContext = rag.chunks.map((c) => `[p.${c.pageNumber ?? '?'}] ${c.content}`).join('\n\n');
  } else if (d.noteId) {
    const note = db.prepare('SELECT title, content, subject FROM notes WHERE id = ?').get(d.noteId) as
      | { title: string; content: string; subject: string }
      | undefined;
    if (note) {
      resolvedSubject = note.subject;
      resolvedDeck = d.deckName || note.title.slice(0, 40);
      sourceContext = `${note.title}\n\n${note.content.slice(0, 12000)}`;
    }
  }

  if (!sourceContext && !d.topic) {
    res.status(400).json({ error: 'Provide a topic, document, or note to generate flashcards.' });
    return;
  }

  try {
    const taskModels = getSetting<{ summarization?: { providerId?: string; modelId?: string } }>('taskModels', {});
    const resolved = resolveActiveProvider(taskModels.summarization?.providerId, taskModels.summarization?.modelId);

    const prompt = `Generate exactly ${count} high-quality academic study flashcards as a strict JSON array.
Each element must be an object with keys: "front" (concise question/prompt) and "back" (clear, accurate answer, using LaTeX $...$ if mathematical).
Do NOT include markdown fences or extra text outside JSON.

${d.topic ? `Topic: ${d.topic}\n` : ''}${sourceContext ? `Source material:\n${sourceContext}` : ''}`;

    const raw = await resolved.adapter.chat(resolved.config, {
      model: resolved.model,
      systemInstruction: 'You generate accurate academic flashcards strictly in JSON format.',
      messages: [{ role: 'user', content: prompt }],
      jsonMode: true,
    });

    const parsedJson = extractJsonArrayOrObject(raw);
    const items = Array.isArray(parsedJson)
      ? parsedJson
      : Array.isArray((parsedJson as { flashcards?: unknown[] })?.flashcards)
        ? (parsedJson as { flashcards: unknown[] }).flashcards
        : Array.isArray((parsedJson as { cards?: unknown[] })?.cards)
          ? (parsedJson as { cards: unknown[] }).cards
          : [];

    if (!items.length) {
      res.status(500).json({ error: 'The AI model did not return valid flashcards. Try again.' });
      return;
    }

    const created: Array<Record<string, unknown>> = [];
    const now = nowIso();
    const stmt = db.prepare(`
      INSERT INTO flashcards (
        id, front, back, subject, deck_name, workspace_id, source_document_id, status, review_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'new', 0, ?)
    `);

    for (const item of items.slice(0, count)) {
      const obj = item as { front?: unknown; back?: unknown; question?: unknown; answer?: unknown };
      const front = String(obj.front ?? obj.question ?? '').trim();
      const back = String(obj.back ?? obj.answer ?? '').trim();
      if (!front || !back) continue;
      const id = newId('fc');
      stmt.run(id, front, back, resolvedSubject, resolvedDeck, d.workspaceId || null, d.documentId || null, now);
      created.push({
        id,
        front,
        back,
        subject: resolvedSubject,
        deckName: resolvedDeck,
        workspaceId: d.workspaceId || null,
        sourceDocumentId: d.documentId || null,
        status: 'new',
        reviewCount: 0,
        lastReviewedAt: null,
        createdAt: now,
      });
    }

    logHistoryEvent('flashcards_generated', resolvedDeck, `${created.length} cards`, 'flashcard', undefined);
    res.status(201).json({ flashcards: created });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate flashcards.' });
  }
});

studyRouter.patch('/flashcards/:id', (req, res) => {
  const schema = z.object({
    status: z.enum(['new', 'review', 'understood']).optional(),
    front: z.string().trim().min(1).max(1000).optional(),
    back: z.string().trim().min(1).max(2000).optional(),
    markReviewed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid flashcard update.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT review_count FROM flashcards WHERE id = ?').get(req.params.id) as
    | { review_count: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Flashcard not found.' });
    return;
  }

  const sets: string[] = [];
  const vals: Array<string | number> = [];
  if (parsed.data.status !== undefined) { sets.push('status = ?'); vals.push(parsed.data.status); }
  if (parsed.data.front !== undefined) { sets.push('front = ?'); vals.push(parsed.data.front); }
  if (parsed.data.back !== undefined) { sets.push('back = ?'); vals.push(parsed.data.back); }
  if (parsed.data.markReviewed) {
    sets.push('review_count = ?', 'last_reviewed_at = ?');
    vals.push(row.review_count + 1, nowIso());
  }
  if (sets.length === 0) {
    res.json({ ok: true });
    return;
  }
  vals.push(req.params.id);
  db.prepare(`UPDATE flashcards SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  res.json({ ok: true });
});

studyRouter.delete('/flashcards/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM flashcards WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Quizzes ----------
studyRouter.get('/quizzes', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT q.*,
              (SELECT score FROM quiz_attempts a WHERE a.quiz_id = q.id ORDER BY a.completed_at DESC LIMIT 1) AS last_score,
              (SELECT total FROM quiz_attempts a WHERE a.quiz_id = q.id ORDER BY a.completed_at DESC LIMIT 1) AS last_total,
              (SELECT COUNT(*) FROM quiz_attempts a WHERE a.quiz_id = q.id) AS attempt_count
       FROM quizzes q
       ORDER BY q.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      subject: String(r.subject),
      workspaceId: r.workspace_id ? String(r.workspace_id) : null,
      sourceDocumentId: r.source_document_id ? String(r.source_document_id) : null,
      questions: parseJson<unknown[]>(r.questions_json, []),
      lastScore: r.last_score !== null ? Number(r.last_score) : null,
      lastTotal: r.last_total !== null ? Number(r.last_total) : null,
      attemptCount: Number(r.attempt_count),
      createdAt: String(r.created_at),
    }))
  );
});

studyRouter.post('/quizzes/generate', async (req, res) => {
  const schema = z.object({
    topic: z.string().trim().max(400).optional(),
    documentId: z.string().trim().nullable().optional(),
    workspaceId: z.string().trim().nullable().optional(),
    subject: z.string().trim().max(60).optional(),
    count: z.number().int().min(3).max(15).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quiz generation request.' });
    return;
  }

  const db = getDb();
  const d = parsed.data;
  const count = d.count ?? 5;
  let context = '';
  let title = d.topic ? `Quiz: ${d.topic.slice(0, 60)}` : 'Practice Quiz';
  let subject = d.subject || 'General Knowledge';

  if (d.documentId) {
    const doc = db.prepare('SELECT display_name, subject FROM documents WHERE id = ?').get(d.documentId) as
      | { display_name: string; subject: string }
      | undefined;
    if (doc) {
      title = `Quiz: ${doc.display_name.slice(0, 55)}`;
      subject = doc.subject;
    }
    const rag = await retrieveRelevantChunks({
      query: d.topic || 'main concepts definitions formulas principles exam topics',
      documentIds: [d.documentId],
      topK: 8,
    });
    context = rag.chunks.map((c) => `[p.${c.pageNumber ?? '?'}] ${c.content}`).join('\n\n');
  }

  if (!context && !d.topic) {
    res.status(400).json({ error: 'Provide a topic or select a document to generate a quiz.' });
    return;
  }

  try {
    const resolved = resolveActiveProvider();
    const prompt = `Create ${count} multiple-choice exam questions as a strict JSON array.
Each object must contain:
- "question": string (clear academic question)
- "options": array of exactly 4 strings
- "correctIndex": integer 0 to 3
- "explanation": string (concise explanation why the correct answer is right)

Return ONLY valid JSON.
${d.topic ? `Topic: ${d.topic}\n` : ''}${context ? `Source material:\n${context}` : ''}`;

    const raw = await resolved.adapter.chat(resolved.config, {
      model: resolved.model,
      systemInstruction: 'You generate accurate academic MCQ quizzes strictly in JSON format.',
      messages: [{ role: 'user', content: prompt }],
      jsonMode: true,
    });

    const parsedJson = extractJsonArrayOrObject(raw);
    const items = Array.isArray(parsedJson)
      ? parsedJson
      : Array.isArray((parsedJson as { questions?: unknown[] })?.questions)
        ? (parsedJson as { questions: unknown[] }).questions
        : [];

    const questions = items
      .map((item) => {
        const q = item as {
          question?: unknown;
          options?: unknown;
          correctIndex?: unknown;
          explanation?: unknown;
        };
        const options = Array.isArray(q.options) ? q.options.map((o) => String(o)).slice(0, 4) : [];
        const correctIndex = Number.isInteger(Number(q.correctIndex))
          ? Math.max(0, Math.min(options.length - 1, Number(q.correctIndex)))
          : 0;
        return {
          question: String(q.question || '').trim(),
          options,
          correctIndex,
          explanation: String(q.explanation || '').trim(),
        };
      })
      .filter((q) => q.question && q.options.length >= 2);

    if (!questions.length) {
      res.status(500).json({ error: 'AI model did not return valid quiz questions. Try again.' });
      return;
    }

    const id = newId('qz');
    const now = nowIso();
    db.prepare(
      `INSERT INTO quizzes (id, title, subject, workspace_id, source_document_id, questions_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, title, subject, d.workspaceId || null, d.documentId || null, JSON.stringify(questions), now);

    res.status(201).json({
      id,
      title,
      subject,
      workspaceId: d.workspaceId || null,
      sourceDocumentId: d.documentId || null,
      questions,
      lastScore: null,
      lastTotal: null,
      attemptCount: 0,
      createdAt: now,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Quiz generation failed.' });
  }
});

studyRouter.post('/quizzes/:id/attempt', (req, res) => {
  const schema = z.object({ answers: z.record(z.string(), z.number().int()) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quiz answers payload.' });
    return;
  }
  const db = getDb();
  const quiz = db.prepare('SELECT id, title, questions_json FROM quizzes WHERE id = ?').get(req.params.id) as
    | { id: string; title: string; questions_json: string }
    | undefined;
  if (!quiz) {
    res.status(404).json({ error: 'Quiz not found.' });
    return;
  }

  const questions = parseJson<Array<{ correctIndex: number }>>(quiz.questions_json, []);
  let score = 0;
  questions.forEach((q, idx) => {
    if (parsed.data.answers[String(idx)] === q.correctIndex) score++;
  });

  const attemptId = newId('qa');
  const now = nowIso();
  db.prepare(
    'INSERT INTO quiz_attempts (id, quiz_id, answers_json, score, total, completed_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(attemptId, quiz.id, JSON.stringify(parsed.data.answers), score, questions.length, now);

  logHistoryEvent('quiz_attempt', quiz.title, `Scored ${score} / ${questions.length}`, 'quiz', quiz.id);
  res.status(201).json({ id: attemptId, score, total: questions.length, completedAt: now });
});

studyRouter.delete('/quizzes/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM quizzes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- History ----------
studyRouter.get('/history', (req, res) => {
  const db = getDb();
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const eventType = typeof req.query.type === 'string' ? req.query.type.trim() : '';

  const conds: string[] = [];
  const args: string[] = [];
  if (q) {
    conds.push('(title LIKE ? OR subtitle LIKE ?)');
    args.push(`%${q}%`, `%${q}%`);
  }
  if (eventType && eventType !== 'all') {
    conds.push('event_type = ?');
    args.push(eventType);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM history_events ${where} ORDER BY created_at DESC LIMIT 200`)
    .all(...args) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: String(r.id),
      eventType: String(r.event_type),
      title: String(r.title),
      subtitle: String(r.subtitle),
      targetType: r.target_type ? String(r.target_type) : null,
      targetId: r.target_id ? String(r.target_id) : null,
      createdAt: String(r.created_at),
    }))
  );
});

studyRouter.delete('/history/:id', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM history_events WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

studyRouter.delete('/history', (_req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM history_events').run();
  res.json({ ok: true });
});
