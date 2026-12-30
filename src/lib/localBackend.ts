import JSZip from 'jszip';
import type {
  AIProviderInfo,
  AppSettings,
  BookmarkItem,
  ChatMessage,
  Citation,
  Conversation,
  DifficultyLevel,
  DocumentChunk,
  FlashcardItem,
  FolderItem,
  HistoryEvent,
  KnowledgeSource,
  NoteItem,
  OverviewData,
  QuizItem,
  QuizQuestion,
  StorageStats,
  StudyDocument,
  StudyMode,
  Workspace,
} from '../types.ts';

const DB_KEY = 'studyos_local_db_v1';
const KEYS_KEY = 'studyos_local_keys_v1';
const IDB_NAME = 'studyos_local_files_v1';
const IDB_STORE = 'files';

const DEFAULT_SUBJECTS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'Computer Science',
  'English',
  'General Knowledge',
  'Personal Research',
];

interface LocalProviderRecord {
  id: string;
  name: string;
  kind: AIProviderInfo['kind'];
  isLocal: boolean;
  enabled: boolean;
  baseUrl: string;
  selectedModel: string;
  lastStatus: string;
  lastError: string | null;
  lastCheckedAt: string | null;
  updatedAt: string;
  models: Array<{ id: string; displayName: string; capabilities: string[] }>;
}

interface LocalQuizRecord extends QuizItem {
  attempts: Array<{ id: string; answers: Record<string, number>; score: number; total: number; completedAt: string }>;
}

interface LocalState {
  folders: Array<{ id: string; name: string; isDefault: boolean; createdAt: string }>;
  workspaces: Array<{ id: string; title: string; description: string; subject: string; createdAt: string; updatedAt: string }>;
  documents: StudyDocument[];
  chunksByDoc: Record<string, DocumentChunk[]>;
  conversations: Conversation[];
  messagesByConv: Record<string, ChatMessage[]>;
  notes: NoteItem[];
  flashcards: FlashcardItem[];
  quizzes: LocalQuizRecord[];
  bookmarks: BookmarkItem[];
  history: HistoryEvent[];
  settings: AppSettings;
  providers: LocalProviderRecord[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function createDefaultProviders(ts: string): LocalProviderRecord[] {
  return [
    {
      id: 'gemini',
      name: 'Google Gemini',
      kind: 'gemini',
      isLocal: false,
      enabled: true,
      baseUrl: 'https://generativelanguage.googleapis.com',
      selectedModel: 'gemini-2.5-flash',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [
        { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash (Fast & Balanced)', capabilities: ['chat', 'vision'] },
        { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro (Deep Reasoning)', capabilities: ['chat', 'vision'] },
        { id: 'gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash Lite', capabilities: ['chat', 'vision'] },
        { id: 'gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', capabilities: ['chat', 'vision'] },
      ],
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      kind: 'openrouter',
      isLocal: false,
      enabled: false,
      baseUrl: 'https://openrouter.ai/api/v1',
      selectedModel: 'google/gemini-2.5-flash',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [
        { id: 'google/gemini-2.5-flash', displayName: 'Google Gemini 2.5 Flash (OR)', capabilities: ['chat'] },
        { id: 'openai/gpt-4o-mini', displayName: 'OpenAI GPT-4o mini (OR)', capabilities: ['chat'] },
        { id: 'anthropic/claude-3.5-sonnet', displayName: 'Anthropic Claude 3.5 Sonnet (OR)', capabilities: ['chat'] },
      ],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      kind: 'openai',
      isLocal: false,
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      selectedModel: 'gpt-4o-mini',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [
        { id: 'gpt-4o-mini', displayName: 'GPT-4o mini', capabilities: ['chat', 'vision'] },
        { id: 'gpt-4o', displayName: 'GPT-4o', capabilities: ['chat', 'vision'] },
      ],
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      kind: 'anthropic',
      isLocal: false,
      enabled: false,
      baseUrl: 'https://api.anthropic.com/v1',
      selectedModel: 'claude-3-5-sonnet-latest',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [
        { id: 'claude-3-5-sonnet-latest', displayName: 'Claude 3.5 Sonnet', capabilities: ['chat'] },
        { id: 'claude-3-5-haiku-latest', displayName: 'Claude 3.5 Haiku', capabilities: ['chat'] },
      ],
    },
    {
      id: 'custom',
      name: 'Custom OpenAI-Compatible',
      kind: 'custom',
      isLocal: false,
      enabled: false,
      baseUrl: '',
      selectedModel: '',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [],
    },
    {
      id: 'ollama',
      name: 'Ollama (Local)',
      kind: 'ollama',
      isLocal: true,
      enabled: false,
      baseUrl: 'http://localhost:11434',
      selectedModel: '',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [],
    },
    {
      id: 'local-openai',
      name: 'Local OpenAI Server',
      kind: 'local-openai',
      isLocal: true,
      enabled: false,
      baseUrl: 'http://localhost:1234/v1',
      selectedModel: '',
      lastStatus: 'unconfigured',
      lastError: null,
      lastCheckedAt: null,
      updatedAt: ts,
      models: [],
    },
  ];
}

function createDefaultState(): LocalState {
  const ts = nowIso();
  return {
    folders: DEFAULT_SUBJECTS.map((name) => ({
      id: `subj_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      name,
      isDefault: true,
      createdAt: ts,
    })),
    workspaces: [],
    documents: [],
    chunksByDoc: {},
    conversations: [],
    messagesByConv: {},
    notes: [],
    flashcards: [],
    quizzes: [],
    bookmarks: [],
    history: [],
    settings: {
      theme: 'system',
      fontSize: 'medium',
      compactMode: false,
      defaultProviderId: 'gemini',
      defaultModelId: 'gemini-2.5-flash',
      inferenceMode: 'cloud',
      taskModels: {
        general: { providerId: 'gemini', modelId: 'gemini-2.5-flash' },
        documentAnalysis: { providerId: 'gemini', modelId: 'gemini-2.5-flash' },
        mathReasoning: { providerId: 'gemini', modelId: 'gemini-2.5-flash' },
        summarization: { providerId: 'gemini', modelId: 'gemini-2.5-flash' },
      },
      processing: {
        chunkSize: 1200,
        chunkOverlap: 200,
        enableOcr: false,
        enableEmbeddings: false,
        maxChunksPerQuery: 6,
      },
    },
    providers: createDefaultProviders(ts),
  };
}

function readState(): LocalState {
  try {
    const raw = window.localStorage.getItem(DB_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw) as Partial<LocalState>;
    const defaults = createDefaultState();
    return {
      ...defaults,
      ...parsed,
      settings: {
        ...defaults.settings,
        ...(parsed.settings ?? {}),
        processing: {
          ...defaults.settings.processing,
          ...(parsed.settings?.processing ?? {}),
        },
        taskModels: {
          ...defaults.settings.taskModels,
          ...(parsed.settings?.taskModels ?? {}),
        },
      },
      providers: Array.isArray(parsed.providers) && parsed.providers.length ? parsed.providers : defaults.providers,
      folders: Array.isArray(parsed.folders) && parsed.folders.length ? parsed.folders : defaults.folders,
      chunksByDoc: parsed.chunksByDoc ?? {},
      messagesByConv: parsed.messagesByConv ?? {},
    };
  } catch {
    return createDefaultState();
  }
}

function writeState(state: LocalState): void {
  try {
    window.localStorage.setItem(DB_KEY, JSON.stringify(state));
  } catch (err) {
    throw new Error(
      err instanceof Error && /quota/i.test(err.message)
        ? 'Browser storage is full. Delete old documents/notes or export a backup ZIP.'
        : 'Failed to save data in browser storage.'
    );
  }
}

function readApiKeys(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(KEYS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeApiKeys(keys: Record<string, string>): void {
  try {
    window.localStorage.setItem(KEYS_KEY, JSON.stringify(keys));
  } catch {
    // ignore storage errors
  }
}

function logEvent(state: LocalState, eventType: string, title: string, subtitle = '', targetType?: string, targetId?: string): void {
  state.history.unshift({
    id: newId('hist'),
    eventType,
    title,
    subtitle,
    targetType: targetType ?? null,
    targetId: targetId ?? null,
    createdAt: nowIso(),
  });
  if (state.history.length > 250) state.history = state.history.slice(0, 250);
}

// ---------- IndexedDB binary file storage ----------

function openFilesDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function idbPutFile(docId: string, blob: Blob): Promise<void> {
  const db = await openFilesDb();
  if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetFile(docId: string): Promise<Blob | null> {
  const db = await openFilesDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(docId);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => resolve(null);
  });
}

async function idbDeleteFile(docId: string): Promise<void> {
  const db = await openFilesDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(docId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function idbClearFiles(): Promise<void> {
  const db = await openFilesDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

const blobUrlCache = new Map<string, string>();

export async function getLocalDocumentBlobUrl(docId: string): Promise<string | null> {
  const cached = blobUrlCache.get(docId);
  if (cached) return cached;
  const blob = await idbGetFile(docId);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(docId, url);
  return url;
}

function revokeLocalBlobUrl(docId: string): void {
  const url = blobUrlCache.get(docId);
  if (url) {
    URL.revokeObjectURL(url);
    blobUrlCache.delete(docId);
  }
}

// ---------- Text extraction & chunking ----------

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function chunkText(text: string, chunkSize: number, overlap: number, pageNumber: number | null, heading: string | null): DocumentChunk[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const step = Math.max(200, chunkSize - Math.min(overlap, chunkSize - 100));
  const out: DocumentChunk[] = [];
  for (let start = 0; start < cleaned.length; start += step) {
    const slice = cleaned.slice(start, start + chunkSize).trim();
    if (!slice) continue;
    out.push({
      id: newId('chk'),
      chunkIndex: out.length,
      pageNumber,
      sectionHeading: heading,
      content: slice,
      tokenEstimate: Math.ceil(slice.length / 4),
    });
    if (start + chunkSize >= cleaned.length) break;
  }
  return out;
}

async function extractDocumentChunks(file: File, ext: string, chunkSize: number, overlap: number): Promise<{
  chunks: DocumentChunk[];
  pageCount: number;
  extractedChars: number;
  statusMessage: string;
}> {
  if (['.txt', '.md', '.markdown', '.csv'].includes(ext)) {
    const text = await file.text();
    const chunks = chunkText(text, chunkSize, overlap, 1, null);
    return { chunks, pageCount: 1, extractedChars: text.length, statusMessage: 'Indexed in browser' };
  }

  if (ext === '.docx') {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const xmlFile = zip.file('word/document.xml');
    if (!xmlFile) {
      return { chunks: [], pageCount: 1, extractedChars: 0, statusMessage: 'Saved locally (no readable text found)' };
    }
    const xml = await xmlFile.async('text');
    const paragraphs = xml
      .split(/<\/w:p>/)
      .map((p) =>
        Array.from(p.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g))
          .map((m) => decodeXmlEntities(m[1]))
          .join('')
          .trim()
      )
      .filter(Boolean);
    const fullText = paragraphs.join('\n\n');
    const chunks = chunkText(fullText, chunkSize, overlap, 1, null);
    return { chunks, pageCount: Math.max(1, Math.ceil(fullText.length / 2600)), extractedChars: fullText.length, statusMessage: 'Indexed in browser' };
  }

  if (ext === '.pptx') {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const slideNames = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      });
    const chunks: DocumentChunk[] = [];
    let chars = 0;
    for (let i = 0; i < slideNames.length; i++) {
      const xml = await zip.file(slideNames[i])!.async('text');
      const slideText = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
        .map((m) => decodeXmlEntities(m[1]))
        .join(' ')
        .trim();
      if (!slideText) continue;
      chars += slideText.length;
      const slideChunks = chunkText(slideText, chunkSize, overlap, i + 1, `Slide ${i + 1}`);
      for (const c of slideChunks) {
        c.chunkIndex = chunks.length;
        chunks.push(c);
      }
    }
    return {
      chunks,
      pageCount: Math.max(1, slideNames.length),
      extractedChars: chars,
      statusMessage: 'Indexed slides in browser',
    };
  }

  if (ext === '.pdf') {
    return {
      chunks: [],
      pageCount: 1,
      extractedChars: 0,
      statusMessage: 'Saved for preview & PDF viewing (text indexing for PDFs requires a server)',
    };
  }

  return {
    chunks: [],
    pageCount: 1,
    extractedChars: 0,
    statusMessage: 'Saved locally for preview',
  };
}

async function computeSha256(file: File): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback below
  }
  return `local_${file.name}_${file.size}_${file.lastModified}`;
}

// ---------- Keyword retrieval ----------

function retrieveChunks(
  state: LocalState,
  query: string,
  opts: { documentIds?: string[]; workspaceId?: string | null; maxChunks?: number }
): Citation[] {
  const stop = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'what', 'how', 'why', 'when', 'where', 'about', 'into', 'your', 'can', 'will', 'have', 'has']);
  const tokens = Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !stop.has(t))
    )
  );
  const allowedDocs = new Set(
    state.documents
      .filter((d) => {
        if (opts.documentIds?.length) return opts.documentIds.includes(d.id);
        if (opts.workspaceId) return d.workspaceId === opts.workspaceId;
        return true;
      })
      .map((d) => d.id)
  );
  const docMap = new Map(state.documents.map((d) => [d.id, d]));

  const scored: Citation[] = [];
  for (const docId of allowedDocs) {
    const doc = docMap.get(docId);
    if (!doc) continue;
    const chunks = state.chunksByDoc[docId] ?? [];
    for (const c of chunks) {
      const lower = c.content.toLowerCase();
      let hits = 0;
      for (const tok of tokens) {
        if (lower.includes(tok)) hits += 1;
      }
      if (tokens.length > 0 && hits === 0) continue;
      const score = tokens.length > 0 ? Math.min(1, hits / tokens.length) : 0.2;
      scored.push({
        documentId: doc.id,
        documentName: doc.displayName,
        pageNumber: c.pageNumber,
        sectionHeading: c.sectionHeading,
        score: Number(score.toFixed(3)),
        snippet: c.content.slice(0, 1200),
        method: 'keyword',
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, opts.maxChunks ?? 6);
}

// ---------- Prompts ----------

function buildSystemPrompt(params: {
  studyMode: StudyMode;
  knowledgeSource: KnowledgeSource;
  difficulty: DifficultyLevel;
  citations: Citation[];
  workspaceTitle?: string | null;
}): string {
  const parts: string[] = [
    'You are StudyOS, an accurate, thoughtful personal academic study assistant.',
    'Format responses clearly with Markdown. Use LaTeX math notation ($...$ inline, $$...$$ block) for equations. Use fenced code blocks with language identifiers for code.',
    'Be direct, clear, and well-structured without unnecessary filler.',
  ];
  if (params.workspaceTitle) {
    parts.push(`Active Study Workspace: "${params.workspaceTitle}".`);
  }
  switch (params.studyMode) {
    case 'learn':
      parts.push(`Study Mode: Learn Mode (Level: ${params.difficulty}). Explain progressively from intuition to definitions, examples, and a quick check question.`);
      break;
    case 'deep_study':
      parts.push(`Study Mode: Deep Study Mode (Level: ${params.difficulty}). Provide comprehensive analysis, edge cases, derivations, and cross-references.`);
      break;
    case 'quick_revision':
      parts.push('Study Mode: Quick Revision Mode. Concise bullet notes, key formulas, definitions, pitfalls, and rapid recall takeaways.');
      break;
    case 'exam_prep':
      parts.push(`Study Mode: Exam Preparation Mode (Level: ${params.difficulty}). Practice questions, marking points, and detailed answer explanations.`);
      break;
    case 'problem_solver':
      parts.push('Study Mode: Problem Solver Mode. Step-by-step: Given & Goal, Relevant Formula, Working in LaTeX, Sanity check, Final Answer.');
      break;
    case 'research':
      parts.push('Study Mode: Research Mode. Synthesize sources, compare perspectives, extract themes, and cite clearly.');
      break;
    default:
      break;
  }
  if (params.knowledgeSource === 'documents_only') {
    parts.push('Knowledge Source Policy: DOCUMENTS ONLY. Answer strictly from the document excerpts below. Cite inline as [Doc Name, p. X]. If not covered, say so clearly.');
  } else if (params.knowledgeSource === 'hybrid') {
    parts.push('Knowledge Source Policy: DOCUMENTS + GENERAL KNOWLEDGE. Prioritize excerpts below with citations [Doc Name, p. X], and clearly separate additional general knowledge.');
  } else {
    parts.push('Knowledge Source Policy: GENERAL AI KNOWLEDGE. Answer accurately without inventing document citations.');
  }
  if (params.knowledgeSource !== 'general' && params.citations.length > 0) {
    const formatted = params.citations
      .map((c, idx) => `[Source ${idx + 1}] ${c.documentName} (${c.pageNumber ? `p. ${c.pageNumber}` : 'section'})\n${c.snippet}`)
      .join('\n\n---\n\n');
    parts.push(`RETRIEVED DOCUMENT EXCERPTS:\n\n${formatted}`);
  }
  return parts.join('\n\n');
}

// ---------- Direct Browser AI Provider Calls ----------

function toPublicProvider(rec: LocalProviderRecord, keys: Record<string, string>): AIProviderInfo {
  const key = keys[rec.id] || '';
  return {
    id: rec.id,
    name: rec.name,
    kind: rec.kind,
    isLocal: rec.isLocal,
    enabled: rec.enabled,
    baseUrl: rec.baseUrl,
    selectedModel: rec.selectedModel,
    hasKey: Boolean(key),
    usingServerEnvKey: false,
    maskedKey: maskKey(key),
    lastStatus: rec.lastStatus,
    lastError: rec.lastError,
    lastCheckedAt: rec.lastCheckedAt,
    updatedAt: rec.updatedAt,
    models: rec.models,
  };
}

function resolveProvider(state: LocalState, requestedProviderId?: string, requestedModelId?: string) {
  const keys = readApiKeys();
  const id = requestedProviderId || state.settings.defaultProviderId || 'gemini';
  let rec = state.providers.find((p) => p.id === id) ?? state.providers[0];
  if (!rec) throw new Error('No AI provider configured.');

  let apiKey = (keys[rec.id] || '').trim();
  let fellBack = false;

  // Never silently fall back from a local provider to cloud.
  // For cloud providers, if the requested one has no key yet, automatically use another keyed cloud provider (e.g., OpenRouter).
  if (!rec.isLocal && !apiKey) {
    const defaultRec = state.providers.find((p) => p.id === state.settings.defaultProviderId);
    const defaultKey = defaultRec && !defaultRec.isLocal ? (keys[defaultRec.id] || '').trim() : '';
    if (defaultRec && defaultKey) {
      rec = defaultRec;
      apiKey = defaultKey;
      fellBack = true;
    } else {
      const keyed = state.providers.find((p) => !p.isLocal && Boolean((keys[p.id] || '').trim()));
      if (keyed) {
        rec = keyed;
        apiKey = (keys[keyed.id] || '').trim();
        fellBack = true;
      }
    }
  }

  if (!rec.isLocal && !apiKey) {
    throw new Error(`Add an API key (e.g. OpenRouter, OpenAI, Anthropic, or Gemini) in Settings → Cloud AI.`);
  }
  if ((rec.isLocal || rec.kind === 'custom') && !rec.baseUrl.trim()) {
    throw new Error(`Configure a Server / Base URL for ${rec.name} in Settings.`);
  }
  const model = (
    fellBack
      ? rec.selectedModel || rec.models[0]?.id || ''
      : requestedModelId || rec.selectedModel || rec.models[0]?.id || state.settings.defaultModelId || ''
  ).trim();
  if (!model) {
    throw new Error(`Select or enter a model ID for ${rec.name} in Settings.`);
  }
  return { rec, apiKey, model };
}

async function readSseStream(
  res: Response,
  onDataLine: (data: string) => void
): Promise<void> {
  if (!res.body) throw new Error('Streaming response unavailable.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      onDataLine(data);
    }
  }
}

async function streamProviderChat(params: {
  rec: LocalProviderRecord;
  apiKey: string;
  model: string;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string; attachments?: Array<{ mimeType: string; dataBase64: string }> }>;
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const { rec, apiKey, model, systemPrompt, messages, onDelta, signal } = params;
  let fullText = '';
  const push = (chunk: string) => {
    if (!chunk) return;
    fullText += chunk;
    onDelta(chunk);
  };

  if (rec.kind === 'gemini') {
    const base = (rec.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    const url = `${base}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const contents = messages.map((m) => {
      const parts: Array<Record<string, unknown>> = [{ text: m.content }];
      if (m.attachments?.length) {
        for (const att of m.attachments) {
          parts.push({ inline_data: { mime_type: att.mimeType, data: att.dataBase64 } });
        }
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
      }),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini error (${res.status}): ${errText.slice(0, 220) || res.statusText}`);
    }
    await readSseStream(res, (data) => {
      try {
        const json = JSON.parse(data) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        push(text);
      } catch {
        // ignore partial chunk
      }
    });
    return fullText;
  }

  if (rec.kind === 'anthropic') {
    const base = (rec.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    const res = await fetch(`${base}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        stream: true,
        system: systemPrompt,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic error (${res.status}): ${errText.slice(0, 220) || res.statusText}`);
    }
    await readSseStream(res, (data) => {
      try {
        const json = JSON.parse(data) as { type?: string; delta?: { text?: string } };
        if (json.type === 'content_block_delta' && json.delta?.text) push(json.delta.text);
      } catch {
        // ignore
      }
    });
    return fullText;
  }

  if (rec.kind === 'ollama') {
    const base = rec.baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        messages: [{ role: 'system', content: systemPrompt }, ...messages.map((m) => ({ role: m.role, content: m.content }))],
      }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Ollama error (${res.status}). Ensure CORS is enabled on Ollama.`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const json = JSON.parse(line) as { message?: { content?: string } };
          if (json.message?.content) push(json.message.content);
        } catch {
          // ignore
        }
      }
    }
    return fullText;
  }

  // OpenAI / OpenRouter / Custom / Local OpenAI-compatible
  const base = rec.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${rec.name} error (${res.status}): ${errText.slice(0, 220) || res.statusText}`);
  }
  await readSseStream(res, (data) => {
    try {
      const json = JSON.parse(data) as {
        choices?: Array<{ delta?: { content?: string } }>;
      };
      const delta = json.choices?.[0]?.delta?.content ?? '';
      push(delta);
    } catch {
      // ignore
    }
  });
  return fullText;
}

async function generateTextOnce(state: LocalState, systemPrompt: string, userPrompt: string): Promise<string> {
  const { rec, apiKey, model } = resolveProvider(state);
  let out = '';
  await streamProviderChat({
    rec,
    apiKey,
    model,
    systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    onDelta: (t) => {
      out += t;
    },
  });
  return out;
}

function extractJsonBlock<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = Math.min(
    ...[candidate.indexOf('['), candidate.indexOf('{')].filter((i) => i >= 0)
  );
  if (!Number.isFinite(start)) {
    throw new Error('AI response did not return valid JSON. Please try again.');
  }
  return JSON.parse(candidate.slice(start).trim().replace(/,\s*([}\]])/g, '$1')) as T;
}

// ---------- Public Local API ----------

function computeWorkspaceCounts(state: LocalState, wsId: string) {
  return {
    documents: state.documents.filter((d) => d.workspaceId === wsId).length,
    notes: state.notes.filter((n) => n.workspaceId === wsId).length,
    conversations: state.conversations.filter((c) => c.workspaceId === wsId).length,
    flashcards: state.flashcards.filter((f) => f.workspaceId === wsId).length,
    quizzes: state.quizzes.filter((q) => q.workspaceId === wsId).length,
  };
}

export const localBackend = {
  overview(): OverviewData {
    const state = readState();
    const dueFlashcards = state.flashcards.filter((f) => f.status !== 'understood').length;
    return {
      counts: {
        documents: state.documents.length,
        notes: state.notes.length,
        flashcards: state.flashcards.length,
        dueFlashcards,
        workspaces: state.workspaces.length,
        conversations: state.conversations.length,
      },
      recentDocuments: [...state.documents]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map((d) => ({
          id: d.id,
          displayName: d.displayName,
          subject: d.subject,
          status: d.status,
          pageCount: d.pageCount,
          updatedAt: d.updatedAt,
        })),
      recentConversations: [...state.conversations]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map((c) => ({
          id: c.id,
          title: c.title,
          studyMode: c.studyMode,
          modelId: c.modelId,
          updatedAt: c.updatedAt,
        })),
      recentNotes: [...state.notes]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map((n) => ({ id: n.id, title: n.title, subject: n.subject, updatedAt: n.updatedAt })),
    };
  },

  // Folders
  listFolders(): FolderItem[] {
    const state = readState();
    return state.folders.map((f) => ({
      ...f,
      documentCount: state.documents.filter((d) => d.subject === f.name || d.folderId === f.id).length,
    }));
  },
  createFolder(name: string): FolderItem {
    const cleaned = name.trim();
    if (!cleaned) throw new Error('Folder name is required.');
    const state = readState();
    const folder = { id: newId('fld'), name: cleaned, isDefault: false, createdAt: nowIso() };
    state.folders.push(folder);
    writeState(state);
    return { ...folder, documentCount: 0 };
  },
  deleteFolder(id: string): { ok: boolean } {
    const state = readState();
    state.folders = state.folders.filter((f) => f.id !== id || f.isDefault);
    writeState(state);
    return { ok: true };
  },

  // Documents
  listDocuments(params?: { q?: string; subject?: string; workspaceId?: string }): StudyDocument[] {
    const state = readState();
    const q = (params?.q || '').trim().toLowerCase();
    return [...state.documents]
      .filter((d) => {
        if (params?.subject && params.subject !== 'All' && d.subject !== params.subject) return false;
        if (params?.workspaceId && d.workspaceId !== params.workspaceId) return false;
        if (q) {
          const hay = `${d.displayName} ${d.originalName} ${d.subject} ${d.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  getDocument(id: string): { document: StudyDocument; chunks: DocumentChunk[] } {
    const state = readState();
    const doc = state.documents.find((d) => d.id === id);
    if (!doc) throw new Error('Document not found.');
    doc.lastOpenedAt = nowIso();
    writeState(state);
    return { document: doc, chunks: state.chunksByDoc[id] ?? [] };
  },
  updateDocument(
    id: string,
    body: { displayName?: string; subject?: string; workspaceId?: string | null; tags?: string[] }
  ): StudyDocument {
    const state = readState();
    const doc = state.documents.find((d) => d.id === id);
    if (!doc) throw new Error('Document not found.');
    if (body.displayName !== undefined) doc.displayName = body.displayName.trim() || doc.displayName;
    if (body.subject !== undefined) doc.subject = body.subject;
    if (body.workspaceId !== undefined) doc.workspaceId = body.workspaceId;
    if (body.tags !== undefined) doc.tags = body.tags;
    doc.updatedAt = nowIso();
    writeState(state);
    return doc;
  },
  async deleteDocument(id: string): Promise<{ ok: boolean }> {
    const state = readState();
    state.documents = state.documents.filter((d) => d.id !== id);
    delete state.chunksByDoc[id];
    writeState(state);
    revokeLocalBlobUrl(id);
    await idbDeleteFile(id);
    return { ok: true };
  },
  async reindexDocument(id: string): Promise<{ ok: boolean }> {
    const state = readState();
    const doc = state.documents.find((d) => d.id === id);
    if (!doc) throw new Error('Document not found.');
    const blob = await idbGetFile(id);
    if (!blob) throw new Error('Original file is no longer in browser storage.');
    const file = new File([blob], doc.originalName, { type: doc.mimeType });
    const extracted = await extractDocumentChunks(
      file,
      doc.extension,
      state.settings.processing.chunkSize,
      state.settings.processing.chunkOverlap
    );
    state.chunksByDoc[id] = extracted.chunks;
    doc.chunkCount = extracted.chunks.length;
    doc.pageCount = extracted.pageCount;
    doc.extractedChars = extracted.extractedChars;
    doc.statusMessage = extracted.statusMessage;
    doc.updatedAt = nowIso();
    writeState(state);
    return { ok: true };
  },
  async uploadFileSmart(
    file: File,
    opts: { subject: string; workspaceId?: string | null; tags?: string[] },
    onProgress?: (percent: number, label: string) => void
  ): Promise<{ document: StudyDocument; duplicate: boolean }> {
    onProgress?.(20, 'Reading file');
    const state = readState();
    const sha256 = await computeSha256(file);
    const existing = state.documents.find((d) => d.sha256 === sha256);
    if (existing) {
      onProgress?.(100, 'Already in library');
      return { document: existing, duplicate: true };
    }
    const dotIdx = file.name.lastIndexOf('.');
    const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
    const id = newId('doc');
    onProgress?.(55, 'Saving in browser');
    await idbPutFile(id, file);
    onProgress?.(80, 'Indexing text');
    const extracted = await extractDocumentChunks(
      file,
      ext,
      state.settings.processing.chunkSize,
      state.settings.processing.chunkOverlap
    );
    const ts = nowIso();
    const doc: StudyDocument = {
      id,
      originalName: file.name,
      displayName: dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name,
      mimeType: file.type || 'application/octet-stream',
      extension: ext,
      sizeBytes: file.size,
      sha256,
      subject: opts.subject || 'General Knowledge',
      folderId: null,
      workspaceId: opts.workspaceId ?? null,
      tags: opts.tags ?? [],
      pageCount: extracted.pageCount,
      chunkCount: extracted.chunks.length,
      embeddingCount: 0,
      embeddingMode: 'keyword',
      status: 'ready',
      progress: 100,
      statusMessage: extracted.statusMessage,
      errorMessage: null,
      ocrUsed: false,
      extractedChars: extracted.extractedChars,
      metadata: { storage: 'indexeddb' },
      lastOpenedAt: null,
      createdAt: ts,
      updatedAt: ts,
    };
    state.documents.unshift(doc);
    state.chunksByDoc[id] = extracted.chunks;
    logEvent(state, 'document_upload', doc.displayName, `${doc.subject} · ${doc.chunkCount} sections`, 'document', doc.id);
    writeState(state);
    onProgress?.(100, 'Ready');
    return { document: doc, duplicate: false };
  },

  // Conversations & Streaming Chat
  listConversations(params?: { q?: string; workspaceId?: string }): Conversation[] {
    const state = readState();
    const q = (params?.q || '').trim().toLowerCase();
    return [...state.conversations]
      .filter((c) => {
        if (params?.workspaceId && c.workspaceId !== params.workspaceId) return false;
        if (q && !c.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  createConversation(body?: Partial<Conversation>): Conversation {
    const state = readState();
    const ts = nowIso();
    const conv: Conversation = {
      id: newId('conv'),
      title: body?.title?.trim() || 'New Study Chat',
      workspaceId: body?.workspaceId ?? null,
      studyMode: body?.studyMode ?? 'general',
      knowledgeSource: body?.knowledgeSource ?? 'hybrid',
      difficulty: body?.difficulty ?? 'intermediate',
      providerId: body?.providerId ?? state.settings.defaultProviderId,
      modelId: body?.modelId ?? state.settings.defaultModelId,
      documentIds: body?.documentIds ?? [],
      createdAt: ts,
      updatedAt: ts,
    };
    state.conversations.unshift(conv);
    state.messagesByConv[conv.id] = [];
    writeState(state);
    return conv;
  },
  getConversation(id: string): { conversation: Conversation; messages: ChatMessage[] } {
    const state = readState();
    const conv = state.conversations.find((c) => c.id === id);
    if (!conv) throw new Error('Conversation not found.');
    return { conversation: conv, messages: state.messagesByConv[id] ?? [] };
  },
  updateConversation(id: string, body: Partial<Conversation>): Conversation {
    const state = readState();
    const conv = state.conversations.find((c) => c.id === id);
    if (!conv) throw new Error('Conversation not found.');
    Object.assign(conv, body, { updatedAt: nowIso() });
    writeState(state);
    return conv;
  },
  deleteConversation(id: string): { ok: boolean } {
    const state = readState();
    state.conversations = state.conversations.filter((c) => c.id !== id);
    delete state.messagesByConv[id];
    writeState(state);
    return { ok: true };
  },
  async streamChat(
    payload: {
      conversationId: string;
      prompt: string;
      studyMode?: StudyMode;
      knowledgeSource?: KnowledgeSource;
      difficulty?: DifficultyLevel;
      providerId?: string;
      modelId?: string;
      documentIds?: string[];
      workspaceId?: string | null;
      truncateFromMessageId?: string;
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>;
    },
    handlers: {
      onMeta?: (meta: {
        userMessageId: string;
        citations: Citation[];
        retrievalMode: string;
        providerId: string;
        providerName: string;
        model: string;
        isLocal: boolean;
      }) => void;
      onDelta?: (text: string) => void;
      onDone?: (done: {
        assistantMessageId: string;
        citations: Citation[];
        metadata: ChatMessage['metadata'];
      }) => void;
      onError?: (err: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const state = readState();
    const conv = state.conversations.find((c) => c.id === payload.conversationId);
    if (!conv) throw new Error('Conversation not found.');

    const { rec, apiKey, model } = resolveProvider(state, payload.providerId || conv.providerId || undefined, payload.modelId || conv.modelId || undefined);

    let historyMsgs = [...(state.messagesByConv[conv.id] ?? [])];
    if (payload.truncateFromMessageId) {
      const idx = historyMsgs.findIndex((m) => m.id === payload.truncateFromMessageId);
      if (idx >= 0) historyMsgs = historyMsgs.slice(0, idx);
    }

    const studyMode = payload.studyMode ?? conv.studyMode;
    const knowledgeSource = payload.knowledgeSource ?? conv.knowledgeSource;
    const difficulty = payload.difficulty ?? conv.difficulty;
    const docIds = payload.documentIds ?? conv.documentIds;
    const workspaceId = payload.workspaceId !== undefined ? payload.workspaceId : conv.workspaceId;

    const citations =
      knowledgeSource === 'general'
        ? []
        : retrieveChunks(state, payload.prompt, {
            documentIds: docIds,
            workspaceId,
            maxChunks: state.settings.processing.maxChunksPerQuery,
          });

    const userMsg: ChatMessage = {
      id: newId('msg'),
      conversationId: conv.id,
      role: 'user',
      content: payload.prompt,
      citations: [],
      attachments: (payload.attachments ?? []).map((a) => ({ name: a.name, mimeType: a.mimeType })),
      metadata: {},
      createdAt: nowIso(),
    };
    historyMsgs.push(userMsg);
    state.messagesByConv[conv.id] = historyMsgs;
    if (conv.title === 'New Study Chat' && payload.prompt.trim()) {
      conv.title = payload.prompt.trim().slice(0, 64);
    }
    conv.studyMode = studyMode;
    conv.knowledgeSource = knowledgeSource;
    conv.difficulty = difficulty;
    conv.providerId = rec.id;
    conv.modelId = model;
    conv.documentIds = docIds;
    conv.workspaceId = workspaceId;
    conv.updatedAt = nowIso();
    writeState(state);

    handlers.onMeta?.({
      userMessageId: userMsg.id,
      citations,
      retrievalMode: knowledgeSource === 'general' ? 'none' : citations.length ? 'keyword' : 'none',
      providerId: rec.id,
      providerName: rec.name,
      model,
      isLocal: rec.isLocal,
    });

    const wsTitle = workspaceId ? state.workspaces.find((w) => w.id === workspaceId)?.title ?? null : null;
    const systemPrompt = buildSystemPrompt({
      studyMode,
      knowledgeSource,
      difficulty,
      citations,
      workspaceTitle: wsTitle,
    });

    const apiMessages = historyMsgs.slice(-20).map((m, idx, arr) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
      content: m.content,
      attachments: idx === arr.length - 1 ? payload.attachments : undefined,
    }));

    try {
      const replyText = await streamProviderChat({
        rec,
        apiKey,
        model,
        systemPrompt,
        messages: apiMessages,
        onDelta: (t) => handlers.onDelta?.(t),
        signal,
      });

      const assistantMeta: ChatMessage['metadata'] = {
        providerId: rec.id,
        providerName: rec.name,
        model,
        isLocal: rec.isLocal,
        studyMode,
        knowledgeSource,
        retrievalMode: knowledgeSource === 'general' ? 'none' : citations.length ? 'keyword' : 'none',
      };
      const assistantMsg: ChatMessage = {
        id: newId('msg'),
        conversationId: conv.id,
        role: 'assistant',
        content: replyText,
        citations,
        attachments: [],
        metadata: assistantMeta,
        createdAt: nowIso(),
      };
      const freshState = readState();
      const freshConv = freshState.conversations.find((c) => c.id === conv.id);
      if (freshConv) {
        freshConv.updatedAt = nowIso();
        freshState.messagesByConv[conv.id] = [...(freshState.messagesByConv[conv.id] ?? []), assistantMsg];
        logEvent(freshState, 'chat_message', freshConv.title, `${rec.name} · ${model}`, 'conversation', freshConv.id);
        writeState(freshState);
      }
      handlers.onDone?.({ assistantMessageId: assistantMsg.id, citations, metadata: assistantMeta });
    } catch (err) {
      if (signal?.aborted) return;
      const message = err instanceof Error ? err.message : 'Streaming chat failed.';
      handlers.onError?.(message);
    }
  },

  // Workspaces
  listWorkspaces(q?: string): Workspace[] {
    const state = readState();
    const query = (q || '').trim().toLowerCase();
    return [...state.workspaces]
      .filter((w) => !query || `${w.title} ${w.description} ${w.subject}`.toLowerCase().includes(query))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((w) => ({ ...w, counts: computeWorkspaceCounts(state, w.id) }));
  },
  createWorkspace(body: { title: string; description?: string; subject?: string }): Workspace {
    const state = readState();
    const ts = nowIso();
    const w = {
      id: newId('ws'),
      title: body.title.trim(),
      description: body.description?.trim() || '',
      subject: body.subject || 'General Knowledge',
      createdAt: ts,
      updatedAt: ts,
    };
    state.workspaces.unshift(w);
    logEvent(state, 'workspace_create', w.title, w.subject, 'workspace', w.id);
    writeState(state);
    return { ...w, counts: computeWorkspaceCounts(state, w.id) };
  },
  updateWorkspace(id: string, body: { title?: string; description?: string; subject?: string }): { ok: boolean } {
    const state = readState();
    const w = state.workspaces.find((x) => x.id === id);
    if (!w) throw new Error('Workspace not found.');
    if (body.title !== undefined) w.title = body.title.trim() || w.title;
    if (body.description !== undefined) w.description = body.description;
    if (body.subject !== undefined) w.subject = body.subject;
    w.updatedAt = nowIso();
    writeState(state);
    return { ok: true };
  },
  deleteWorkspace(id: string): { ok: boolean } {
    const state = readState();
    state.workspaces = state.workspaces.filter((w) => w.id !== id);
    state.bookmarks = state.bookmarks.filter((b) => b.workspaceId !== id);
    for (const d of state.documents) if (d.workspaceId === id) d.workspaceId = null;
    for (const n of state.notes) if (n.workspaceId === id) n.workspaceId = null;
    for (const c of state.conversations) if (c.workspaceId === id) c.workspaceId = null;
    for (const f of state.flashcards) if (f.workspaceId === id) f.workspaceId = null;
    writeState(state);
    return { ok: true };
  },

  // Bookmarks
  listBookmarks(workspaceId?: string): BookmarkItem[] {
    const state = readState();
    return state.bookmarks.filter((b) => !workspaceId || b.workspaceId === workspaceId);
  },
  createBookmark(body: {
    workspaceId?: string | null;
    targetType: BookmarkItem['targetType'];
    targetId: string;
    label: string;
  }): BookmarkItem {
    const state = readState();
    const bm: BookmarkItem = {
      id: newId('bm'),
      workspaceId: body.workspaceId ?? null,
      targetType: body.targetType,
      targetId: body.targetId,
      label: body.label,
      createdAt: nowIso(),
    };
    state.bookmarks.unshift(bm);
    writeState(state);
    return bm;
  },
  deleteBookmark(id: string): { ok: boolean } {
    const state = readState();
    state.bookmarks = state.bookmarks.filter((b) => b.id !== id);
    writeState(state);
    return { ok: true };
  },

  // Notes
  listNotes(params?: { q?: string; subject?: string; workspaceId?: string }): NoteItem[] {
    const state = readState();
    const q = (params?.q || '').trim().toLowerCase();
    const docNames = new Map(state.documents.map((d) => [d.id, d.displayName]));
    return [...state.notes]
      .filter((n) => {
        if (params?.subject && n.subject !== params.subject) return false;
        if (params?.workspaceId && n.workspaceId !== params.workspaceId) return false;
        if (q && !`${n.title} ${n.content} ${n.tags.join(' ')}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((n) => ({
        ...n,
        sourceDocumentName: n.sourceDocumentId ? docNames.get(n.sourceDocumentId) ?? null : null,
      }));
  },
  createNote(body: {
    title: string;
    content?: string;
    subject?: string;
    workspaceId?: string | null;
    sourceDocumentId?: string | null;
    sourcePage?: number | null;
    sourceConversationId?: string | null;
    tags?: string[];
  }): NoteItem {
    const state = readState();
    const ts = nowIso();
    const note: NoteItem = {
      id: newId('note'),
      title: body.title.trim() || 'Untitled Note',
      content: body.content ?? '',
      subject: body.subject || 'General Knowledge',
      workspaceId: body.workspaceId ?? null,
      sourceDocumentId: body.sourceDocumentId ?? null,
      sourcePage: body.sourcePage ?? null,
      sourceConversationId: body.sourceConversationId ?? null,
      tags: body.tags ?? [],
      createdAt: ts,
      updatedAt: ts,
    };
    state.notes.unshift(note);
    logEvent(state, 'note_create', note.title, note.subject, 'note', note.id);
    writeState(state);
    return note;
  },
  updateNote(
    id: string,
    body: { title?: string; content?: string; subject?: string; workspaceId?: string | null; tags?: string[] }
  ): { ok: boolean; updatedAt: string } {
    const state = readState();
    const note = state.notes.find((n) => n.id === id);
    if (!note) throw new Error('Note not found.');
    if (body.title !== undefined) note.title = body.title;
    if (body.content !== undefined) note.content = body.content;
    if (body.subject !== undefined) note.subject = body.subject;
    if (body.workspaceId !== undefined) note.workspaceId = body.workspaceId;
    if (body.tags !== undefined) note.tags = body.tags;
    note.updatedAt = nowIso();
    writeState(state);
    return { ok: true, updatedAt: note.updatedAt };
  },
  deleteNote(id: string): { ok: boolean } {
    const state = readState();
    state.notes = state.notes.filter((n) => n.id !== id);
    writeState(state);
    return { ok: true };
  },

  // Flashcards
  listFlashcards(params?: { deck?: string; workspaceId?: string; status?: string }): FlashcardItem[] {
    const state = readState();
    return [...state.flashcards]
      .filter((f) => {
        if (params?.deck && f.deckName !== params.deck) return false;
        if (params?.workspaceId && f.workspaceId !== params.workspaceId) return false;
        if (params?.status && f.status !== params.status) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  createFlashcard(body: {
    front: string;
    back: string;
    subject?: string;
    deckName?: string;
    workspaceId?: string | null;
    sourceDocumentId?: string | null;
  }): FlashcardItem {
    const state = readState();
    const card: FlashcardItem = {
      id: newId('fc'),
      front: body.front.trim(),
      back: body.back.trim(),
      subject: body.subject || 'General Knowledge',
      deckName: body.deckName || 'General',
      workspaceId: body.workspaceId ?? null,
      sourceDocumentId: body.sourceDocumentId ?? null,
      sourcePage: null,
      status: 'new',
      reviewCount: 0,
      lastReviewedAt: null,
      createdAt: nowIso(),
    };
    state.flashcards.unshift(card);
    writeState(state);
    return card;
  },
  async generateFlashcards(body: {
    topic?: string;
    documentId?: string | null;
    noteId?: string | null;
    workspaceId?: string | null;
    deckName?: string;
    subject?: string;
    count?: number;
  }): Promise<{ flashcards: FlashcardItem[] }> {
    const state = readState();
    const count = Math.min(20, Math.max(1, body.count ?? 6));
    let sourceText = body.topic?.trim() || '';
    if (body.documentId) {
      const chunks = state.chunksByDoc[body.documentId] ?? [];
      sourceText = chunks.slice(0, 10).map((c) => c.content).join('\n\n') || sourceText;
    } else if (body.noteId) {
      const note = state.notes.find((n) => n.id === body.noteId);
      if (note) sourceText = `${note.title}\n\n${note.content}`;
    }
    if (!sourceText) throw new Error('Enter a topic or pick a document/note first.');

    const raw = await generateTextOnce(
      state,
      'You generate concise academic flashcards. Respond ONLY with a valid JSON array of objects shaped like [{"front":"...","back":"..."}].',
      `Create ${count} high-yield study flashcards from the following topic or material:\n\n${sourceText.slice(0, 8000)}`
    );
    const items = extractJsonBlock<Array<{ front: string; back: string }>>(raw);
    const ts = nowIso();
    const created: FlashcardItem[] = items
      .filter((i) => i && i.front && i.back)
      .slice(0, count)
      .map((i) => ({
        id: newId('fc'),
        front: String(i.front).trim(),
        back: String(i.back).trim(),
        subject: body.subject || 'General Knowledge',
        deckName: body.deckName || body.topic?.slice(0, 32) || 'Generated Deck',
        workspaceId: body.workspaceId ?? null,
        sourceDocumentId: body.documentId ?? null,
        sourcePage: null,
        status: 'new',
        reviewCount: 0,
        lastReviewedAt: null,
        createdAt: ts,
      }));
    state.flashcards.unshift(...created);
    logEvent(state, 'flashcard_generate', `Generated ${created.length} flashcards`, body.deckName || body.topic || '');
    writeState(state);
    return { flashcards: created };
  },
  updateFlashcard(
    id: string,
    body: { status?: 'new' | 'review' | 'understood'; front?: string; back?: string; markReviewed?: boolean }
  ): { ok: boolean } {
    const state = readState();
    const card = state.flashcards.find((f) => f.id === id);
    if (!card) throw new Error('Flashcard not found.');
    if (body.status !== undefined) card.status = body.status;
    if (body.front !== undefined) card.front = body.front;
    if (body.back !== undefined) card.back = body.back;
    if (body.markReviewed) {
      card.reviewCount += 1;
      card.lastReviewedAt = nowIso();
    }
    writeState(state);
    return { ok: true };
  },
  deleteFlashcard(id: string): { ok: boolean } {
    const state = readState();
    state.flashcards = state.flashcards.filter((f) => f.id !== id);
    writeState(state);
    return { ok: true };
  },

  // Quizzes
  listQuizzes(): QuizItem[] {
    const state = readState();
    return [...state.quizzes]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ attempts: _attempts, ...rest }) => rest);
  },
  async generateQuiz(body: {
    topic?: string;
    documentId?: string | null;
    workspaceId?: string | null;
    subject?: string;
    count?: number;
  }): Promise<QuizItem> {
    const state = readState();
    const count = Math.min(15, Math.max(1, body.count ?? 5));
    let sourceText = body.topic?.trim() || '';
    if (body.documentId) {
      const chunks = state.chunksByDoc[body.documentId] ?? [];
      sourceText = chunks.slice(0, 10).map((c) => c.content).join('\n\n') || sourceText;
    }
    if (!sourceText) throw new Error('Enter a topic or pick a document first.');

    const raw = await generateTextOnce(
      state,
      'You generate multiple-choice academic quizzes. Respond ONLY with valid JSON array: [{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."}].',
      `Create ${count} multiple-choice quiz questions based on:\n\n${sourceText.slice(0, 8000)}`
    );
    const questions = extractJsonBlock<QuizQuestion[]>(raw);
    const quiz: LocalQuizRecord = {
      id: newId('quiz'),
      title: body.topic?.trim() || 'Study Quiz',
      subject: body.subject || 'General Knowledge',
      workspaceId: body.workspaceId ?? null,
      sourceDocumentId: body.documentId ?? null,
      questions: questions.filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2).slice(0, count),
      lastScore: null,
      lastTotal: null,
      attemptCount: 0,
      createdAt: nowIso(),
      attempts: [],
    };
    state.quizzes.unshift(quiz);
    logEvent(state, 'quiz_generate', quiz.title, `${quiz.questions.length} questions`);
    writeState(state);
    const { attempts: _attempts, ...pub } = quiz;
    return pub;
  },
  submitQuizAttempt(id: string, answers: Record<string, number>) {
    const state = readState();
    const quiz = state.quizzes.find((q) => q.id === id);
    if (!quiz) throw new Error('Quiz not found.');
    let score = 0;
    quiz.questions.forEach((q, idx) => {
      if (answers[String(idx)] === q.correctIndex) score += 1;
    });
    const total = quiz.questions.length;
    const completedAt = nowIso();
    const attempt = { id: newId('att'), answers, score, total, completedAt };
    quiz.attempts.push(attempt);
    quiz.attemptCount = quiz.attempts.length;
    quiz.lastScore = score;
    quiz.lastTotal = total;
    logEvent(state, 'quiz_attempt', `${quiz.title}`, `Scored ${score}/${total}`);
    writeState(state);
    return { id: attempt.id, score, total, completedAt };
  },
  deleteQuiz(id: string): { ok: boolean } {
    const state = readState();
    state.quizzes = state.quizzes.filter((q) => q.id !== id);
    writeState(state);
    return { ok: true };
  },

  // History
  listHistory(params?: { q?: string; type?: string }): HistoryEvent[] {
    const state = readState();
    const q = (params?.q || '').trim().toLowerCase();
    return state.history.filter((h) => {
      if (params?.type && h.eventType !== params.type) return false;
      if (q && !`${h.title} ${h.subtitle}`.toLowerCase().includes(q)) return false;
      return true;
    });
  },
  deleteHistoryItem(id: string): { ok: boolean } {
    const state = readState();
    state.history = state.history.filter((h) => h.id !== id);
    writeState(state);
    return { ok: true };
  },
  clearHistory(): { ok: boolean } {
    const state = readState();
    state.history = [];
    writeState(state);
    return { ok: true };
  },

  // Settings & Providers
  getSettings(): AppSettings {
    return readState().settings;
  },
  updateSettings(body: Partial<AppSettings>): { ok: boolean } {
    const state = readState();
    state.settings = {
      ...state.settings,
      ...body,
      processing: body.processing ? { ...state.settings.processing, ...body.processing } : state.settings.processing,
      taskModels: body.taskModels ? { ...state.settings.taskModels, ...body.taskModels } : state.settings.taskModels,
    };
    writeState(state);
    return { ok: true };
  },
  listProviders(): AIProviderInfo[] {
    const state = readState();
    const keys = readApiKeys();
    return state.providers.map((p) => toPublicProvider(p, keys));
  },
  updateProvider(
    id: string,
    body: { enabled?: boolean; baseUrl?: string; apiKey?: string; removeApiKey?: boolean; selectedModel?: string }
  ): AIProviderInfo {
    const state = readState();
    const keys = readApiKeys();
    const rec = state.providers.find((p) => p.id === id);
    if (!rec) throw new Error('Provider not found.');
    if (body.enabled !== undefined) rec.enabled = body.enabled;
    if (body.baseUrl !== undefined) rec.baseUrl = body.baseUrl.trim();
    if (body.selectedModel !== undefined) rec.selectedModel = body.selectedModel.trim();
    if (body.removeApiKey) {
      delete keys[id];
      rec.lastStatus = 'unconfigured';
      rec.lastError = null;
      if (state.settings.defaultProviderId === id) {
        const nextKeyed = state.providers.find((p) => p.id !== id && !p.isLocal && Boolean((keys[p.id] || '').trim()));
        if (nextKeyed) {
          state.settings.defaultProviderId = nextKeyed.id;
          state.settings.defaultModelId = nextKeyed.selectedModel || nextKeyed.models[0]?.id || '';
        }
      }
    } else if (body.apiKey && body.apiKey.trim()) {
      keys[id] = body.apiKey.trim();
      rec.enabled = true;
      rec.lastStatus = 'ready';
      rec.lastError = null;
      // Automatically make this the default provider if the current default has no key saved
      const currentDefaultKey = (keys[state.settings.defaultProviderId] || '').trim();
      if (!rec.isLocal && (!currentDefaultKey || state.settings.defaultProviderId === id)) {
        state.settings.defaultProviderId = rec.id;
        state.settings.defaultModelId = rec.selectedModel || rec.models[0]?.id || '';
        state.settings.inferenceMode = 'cloud';
      }
    }
    rec.updatedAt = nowIso();
    writeApiKeys(keys);
    writeState(state);
    return toPublicProvider(rec, keys);
  },
  async testProvider(id: string): Promise<{ ok: boolean; message: string; provider: AIProviderInfo }> {
    const state = readState();
    const keys = readApiKeys();
    const rec = state.providers.find((p) => p.id === id);
    if (!rec) throw new Error('Provider not found.');
    try {
      const apiKey = (keys[id] || '').trim();
      const model = rec.selectedModel || rec.models[0]?.id || '';
      if (!rec.isLocal && !apiKey) throw new Error('Please paste an API key first.');
      if (!model) throw new Error('Please select or enter a model ID.');
      await streamProviderChat({
        rec,
        apiKey,
        model,
        systemPrompt: 'Reply with OK.',
        messages: [{ role: 'user', content: 'Say OK' }],
        onDelta: () => {},
      });
      rec.lastStatus = 'ready';
      rec.lastError = null;
      rec.lastCheckedAt = nowIso();
      writeState(state);
      return { ok: true, message: `Connected to ${rec.name} (${model}).`, provider: toPublicProvider(rec, keys) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed.';
      rec.lastStatus = 'error';
      rec.lastError = msg;
      rec.lastCheckedAt = nowIso();
      writeState(state);
      return { ok: false, message: msg, provider: toPublicProvider(rec, keys) };
    }
  },
  getStorageStats(): StorageStats {
    const state = readState();
    const serialized = window.localStorage.getItem(DB_KEY) || '';
    const documentsBytes = state.documents.reduce((acc, d) => acc + (d.sizeBytes || 0), 0);
    const chunkCount = Object.values(state.chunksByDoc).reduce((acc, list) => acc + list.length, 0);
    return {
      dataDirectory: 'Browser localStorage + IndexedDB',
      databaseBytes: new Blob([serialized]).size,
      documentsBytes,
      documentCount: state.documents.length,
      chunkCount,
      embeddingCount: 0,
    };
  },
  async reindexAll(): Promise<{ ok: boolean; queued: number }> {
    const state = readState();
    let count = 0;
    for (const doc of state.documents) {
      try {
        await localBackend.reindexDocument(doc.id);
        count += 1;
      } catch {
        // skip missing blob
      }
    }
    return { ok: true, queued: count };
  },
  async exportBackup(): Promise<void> {
    const state = readState();
    const zip = new JSZip();
    zip.file('studyos-backup.json', JSON.stringify(state, null, 2));
    const docsFolder = zip.folder('documents');
    if (docsFolder) {
      for (const doc of state.documents) {
        const blob = await idbGetFile(doc.id);
        if (blob) docsFolder.file(`${doc.id}_${doc.originalName}`, blob);
      }
    }
    const content = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(content);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studyos-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async restoreBackup(file: File): Promise<{ ok: boolean; restoredDocuments: number }> {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const dataFile = zip.file('studyos-backup.json');
    if (!dataFile) throw new Error('Invalid backup archive (missing studyos-backup.json).');
    const parsed = JSON.parse(await dataFile.async('text')) as Partial<LocalState>;
    const nextState = { ...createDefaultState(), ...parsed };
    writeState(nextState);
    let restored = 0;
    for (const doc of nextState.documents) {
      const match = Object.keys(zip.files).find((n) => n.startsWith(`documents/${doc.id}_`));
      if (match) {
        const blob = await zip.file(match)!.async('blob');
        await idbPutFile(doc.id, blob);
        revokeLocalBlobUrl(doc.id);
        restored += 1;
      }
    }
    return { ok: true, restoredDocuments: restored };
  },
  async deleteAllData(): Promise<{ ok: boolean }> {
    window.localStorage.removeItem(DB_KEY);
    for (const url of blobUrlCache.values()) URL.revokeObjectURL(url);
    blobUrlCache.clear();
    await idbClearFiles();
    return { ok: true };
  },
};
