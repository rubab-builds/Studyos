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
  StorageStats,
  StudyDocument,
  StudyMode,
  Workspace,
} from '../types.ts';
import { getLocalDocumentBlobUrl, localBackend } from './localBackend.ts';

const BACKEND_URL_STORAGE_KEY = 'studyos_backend_url';

let inMemoryAccessToken = '';
let apiBaseUrl = resolveInitialBackendUrl();
let browserOnlyMode = false;

export function isBrowserOnlyMode(): boolean {
  return browserOnlyMode;
}

export function setBrowserOnlyMode(enabled: boolean): void {
  browserOnlyMode = enabled;
}

export async function resolveDocumentFileUrl(docId: string): Promise<string> {
  if (browserOnlyMode) {
    return (await getLocalDocumentBlobUrl(docId)) || '';
  }
  return apiUrl(`/api/documents/${docId}/file`);
}

function resolveInitialBackendUrl(): string {
  const envUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  try {
    const saved = window.localStorage.getItem(BACKEND_URL_STORAGE_KEY)?.trim();
    if (saved) return saved.replace(/\/+$/, '');
  } catch {
    // ignore storage errors
  }
  return '';
}

export function getBackendUrl(): string {
  return apiBaseUrl;
}

export function setBackendUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  apiBaseUrl = cleaned;
  try {
    if (cleaned) window.localStorage.setItem(BACKEND_URL_STORAGE_KEY, cleaned);
    else window.localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function apiUrl(path: string): string {
  if (!path.startsWith('/')) path = `/${path}`;
  return apiBaseUrl ? `${apiBaseUrl}${path}` : path;
}

export function setAccessToken(token: string) {
  inMemoryAccessToken = token.trim();
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (inMemoryAccessToken) {
    headers['Authorization'] = `Bearer ${inMemoryAccessToken}`;
  }
  return headers;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = authHeaders(
    init.body && !(init.body instanceof FormData)
      ? { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) }
      : (init.headers as Record<string, string>)
  );

  const res = await fetch(apiUrl(url), { ...init, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // ignore non-json error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const api = {
  async checkBackend(): Promise<{ reachable: boolean; tokenRequired: boolean; browserOnly: boolean }> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(apiUrl('/api/access/status'), {
        headers: authHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        browserOnlyMode = true;
        return { reachable: false, tokenRequired: false, browserOnly: true };
      }
      const data = (await res.json()) as { tokenRequired?: boolean };
      browserOnlyMode = false;
      return { reachable: true, tokenRequired: Boolean(data.tokenRequired), browserOnly: false };
    } catch {
      browserOnlyMode = true;
      return { reachable: false, tokenRequired: false, browserOnly: true };
    }
  },
  accessStatus: () =>
    browserOnlyMode
      ? Promise.resolve({ tokenRequired: false })
      : request<{ tokenRequired: boolean }>('/api/access/status'),
  overview: () =>
    browserOnlyMode ? Promise.resolve(localBackend.overview()) : request<OverviewData>('/api/study/overview'),

  // Folders
  listFolders: () =>
    browserOnlyMode ? Promise.resolve(localBackend.listFolders()) : request<FolderItem[]>('/api/documents/folders'),
  createFolder: (name: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.createFolder(name))
      : request<FolderItem>('/api/documents/folders', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteFolder: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteFolder(id))
      : request<{ ok: boolean }>(`/api/documents/folders/${id}`, { method: 'DELETE' }),

  // Documents
  listDocuments: (params?: { q?: string; subject?: string; workspaceId?: string }) => {
    if (browserOnlyMode) return Promise.resolve(localBackend.listDocuments(params));
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.subject) sp.set('subject', params.subject);
    if (params?.workspaceId) sp.set('workspaceId', params.workspaceId);
    const qs = sp.toString();
    return request<StudyDocument[]>(`/api/documents${qs ? `?${qs}` : ''}`);
  },
  getDocument: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.getDocument(id))
      : request<{ document: StudyDocument; chunks: DocumentChunk[] }>(`/api/documents/${id}`),
  updateDocument: (
    id: string,
    body: { displayName?: string; subject?: string; workspaceId?: string | null; tags?: string[] }
  ) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateDocument(id, body))
      : request<StudyDocument>(`/api/documents/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteDocument: (id: string) =>
    browserOnlyMode
      ? localBackend.deleteDocument(id)
      : request<{ ok: boolean }>(`/api/documents/${id}`, { method: 'DELETE' }),
  reindexDocument: (id: string) =>
    browserOnlyMode
      ? localBackend.reindexDocument(id)
      : request<{ ok: boolean }>(`/api/documents/${id}/reindex`, { method: 'POST' }),

  async uploadFileSmart(
    file: File,
    opts: { subject: string; workspaceId?: string | null; tags?: string[] },
    onProgress?: (percent: number, label: string) => void
  ): Promise<{ document: StudyDocument; duplicate: boolean }> {
    if (browserOnlyMode) {
      return localBackend.uploadFileSmart(file, opts, onProgress);
    }

    const CHUNK_THRESHOLD = 6 * 1024 * 1024;
    const CHUNK_SIZE = 4 * 1024 * 1024;

    if (file.size <= CHUNK_THRESHOLD) {
      onProgress?.(20, 'Uploading');
      const form = new FormData();
      form.append('files', file);
      form.append('subject', opts.subject);
      if (opts.workspaceId) form.append('workspaceId', opts.workspaceId);
      if (opts.tags?.length) form.append('tags', opts.tags.join(','));

      const res = await request<{
        documents: StudyDocument[];
        duplicates: string[];
        errors: string[];
      }>('/api/documents/upload', { method: 'POST', body: form });
      if (!res.documents.length) {
        throw new Error(res.errors[0] || 'Upload failed.');
      }
      onProgress?.(100, 'Uploaded');
      return { document: res.documents[0], duplicate: res.duplicates.length > 0 };
    }

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    onProgress?.(5, 'Initializing upload');
    const init = await request<{ sessionId: string }>('/api/documents/upload-init', {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        totalSize: file.size,
        totalChunks,
        subject: opts.subject,
        workspaceId: opts.workspaceId || null,
        tags: opts.tags ?? [],
      }),
    });

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const blob = file.slice(start, end);
      const form = new FormData();
      form.append('sessionId', init.sessionId);
      form.append('chunkIndex', String(i));
      form.append('chunk', blob, `part_${i}`);
      await request('/api/documents/upload-chunk', { method: 'POST', body: form });
      const pct = Math.round(((i + 1) / totalChunks) * 90);
      onProgress?.(pct, `Uploading part ${i + 1}/${totalChunks}`);
    }

    onProgress?.(95, 'Assembling file');
    const final = await request<{ document: StudyDocument; duplicate: boolean }>(
      '/api/documents/upload-complete',
      {
        method: 'POST',
        body: JSON.stringify({ sessionId: init.sessionId }),
      }
    );
    onProgress?.(100, 'Queued for indexing');
    return final;
  },

  // Conversations & Streaming Chat
  listConversations: (params?: { q?: string; workspaceId?: string }) => {
    if (browserOnlyMode) return Promise.resolve(localBackend.listConversations(params));
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.workspaceId) sp.set('workspaceId', params.workspaceId);
    const qs = sp.toString();
    return request<Conversation[]>(`/api/chat/conversations${qs ? `?${qs}` : ''}`);
  },
  createConversation: (body?: Partial<Conversation>) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.createConversation(body))
      : request<Conversation>('/api/chat/conversations', { method: 'POST', body: JSON.stringify(body ?? {}) }),
  getConversation: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.getConversation(id))
      : request<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/chat/conversations/${id}`),
  updateConversation: (id: string, body: Partial<Conversation>) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateConversation(id, body))
      : request<Conversation>(`/api/chat/conversations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteConversation: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteConversation(id))
      : request<{ ok: boolean }>(`/api/chat/conversations/${id}`, { method: 'DELETE' }),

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
    if (browserOnlyMode) {
      return localBackend.streamChat(payload, handlers, signal);
    }

    const res = await fetch(apiUrl('/api/chat/stream'), {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok) {
      let msg = `Chat error (${res.status})`;
      try {
        const json = (await res.json()) as { error?: string };
        if (json.error) msg = json.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    if (!res.body) throw new Error('Streaming response unavailable.');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        const lines = frame.split('\n');
        let eventType = 'message';
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('event:')) eventType = line.slice(6).trim();
          else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
        }
        if (!dataStr) continue;
        try {
          const data = JSON.parse(dataStr);
          if (eventType === 'meta') handlers.onMeta?.(data);
          else if (eventType === 'delta') handlers.onDelta?.(data.text || '');
          else if (eventType === 'done') handlers.onDone?.(data);
          else if (eventType === 'error') handlers.onError?.(data.error || 'Unknown error');
        } catch {
          // ignore malformed event chunk
        }
      }
    }
  },

  // Workspaces
  listWorkspaces: (q?: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.listWorkspaces(q))
      : request<Workspace[]>(`/api/study/workspaces${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createWorkspace: (body: { title: string; description?: string; subject?: string }) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.createWorkspace(body))
      : request<Workspace>('/api/study/workspaces', { method: 'POST', body: JSON.stringify(body) }),
  updateWorkspace: (id: string, body: { title?: string; description?: string; subject?: string }) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateWorkspace(id, body))
      : request<{ ok: boolean }>(`/api/study/workspaces/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteWorkspace: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteWorkspace(id))
      : request<{ ok: boolean }>(`/api/study/workspaces/${id}`, { method: 'DELETE' }),

  // Bookmarks
  listBookmarks: (workspaceId?: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.listBookmarks(workspaceId))
      : request<BookmarkItem[]>(
          `/api/study/bookmarks${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''}`
        ),
  createBookmark: (body: {
    workspaceId?: string | null;
    targetType: BookmarkItem['targetType'];
    targetId: string;
    label: string;
  }) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.createBookmark(body))
      : request<BookmarkItem>('/api/study/bookmarks', { method: 'POST', body: JSON.stringify(body) }),
  deleteBookmark: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteBookmark(id))
      : request<{ ok: boolean }>(`/api/study/bookmarks/${id}`, { method: 'DELETE' }),

  // Notes
  listNotes: (params?: { q?: string; subject?: string; workspaceId?: string }) => {
    if (browserOnlyMode) return Promise.resolve(localBackend.listNotes(params));
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.subject) sp.set('subject', params.subject);
    if (params?.workspaceId) sp.set('workspaceId', params.workspaceId);
    const qs = sp.toString();
    return request<NoteItem[]>(`/api/study/notes${qs ? `?${qs}` : ''}`);
  },
  createNote: (body: {
    title: string;
    content?: string;
    subject?: string;
    workspaceId?: string | null;
    sourceDocumentId?: string | null;
    sourcePage?: number | null;
    sourceConversationId?: string | null;
    tags?: string[];
  }) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.createNote(body))
      : request<NoteItem>('/api/study/notes', { method: 'POST', body: JSON.stringify(body) }),
  updateNote: (
    id: string,
    body: { title?: string; content?: string; subject?: string; workspaceId?: string | null; tags?: string[] }
  ) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateNote(id, body))
      : request<{ ok: boolean; updatedAt: string }>(`/api/study/notes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteNote: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteNote(id))
      : request<{ ok: boolean }>(`/api/study/notes/${id}`, { method: 'DELETE' }),

  // Flashcards
  listFlashcards: (params?: { deck?: string; workspaceId?: string; status?: string }) => {
    if (browserOnlyMode) return Promise.resolve(localBackend.listFlashcards(params));
    const sp = new URLSearchParams();
    if (params?.deck) sp.set('deck', params.deck);
    if (params?.workspaceId) sp.set('workspaceId', params.workspaceId);
    if (params?.status) sp.set('status', params.status);
    const qs = sp.toString();
    return request<FlashcardItem[]>(`/api/study/flashcards${qs ? `?${qs}` : ''}`);
  },
  createFlashcard: (body: {
    front: string;
    back: string;
    subject?: string;
    deckName?: string;
    workspaceId?: string | null;
    sourceDocumentId?: string | null;
  }) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.createFlashcard(body))
      : request<FlashcardItem>('/api/study/flashcards', { method: 'POST', body: JSON.stringify(body) }),
  generateFlashcards: (body: {
    topic?: string;
    documentId?: string | null;
    noteId?: string | null;
    workspaceId?: string | null;
    deckName?: string;
    subject?: string;
    count?: number;
  }) =>
    browserOnlyMode
      ? localBackend.generateFlashcards(body)
      : request<{ flashcards: FlashcardItem[] }>('/api/study/flashcards/generate', {
          method: 'POST',
          body: JSON.stringify(body),
        }),
  updateFlashcard: (
    id: string,
    body: { status?: 'new' | 'review' | 'understood'; front?: string; back?: string; markReviewed?: boolean }
  ) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateFlashcard(id, body))
      : request<{ ok: boolean }>(`/api/study/flashcards/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteFlashcard: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteFlashcard(id))
      : request<{ ok: boolean }>(`/api/study/flashcards/${id}`, { method: 'DELETE' }),

  // Quizzes
  listQuizzes: () =>
    browserOnlyMode ? Promise.resolve(localBackend.listQuizzes()) : request<QuizItem[]>('/api/study/quizzes'),
  generateQuiz: (body: {
    topic?: string;
    documentId?: string | null;
    workspaceId?: string | null;
    subject?: string;
    count?: number;
  }) =>
    browserOnlyMode
      ? localBackend.generateQuiz(body)
      : request<QuizItem>('/api/study/quizzes/generate', { method: 'POST', body: JSON.stringify(body) }),
  submitQuizAttempt: (id: string, answers: Record<string, number>) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.submitQuizAttempt(id, answers))
      : request<{ id: string; score: number; total: number; completedAt: string }>(
          `/api/study/quizzes/${id}/attempt`,
          { method: 'POST', body: JSON.stringify({ answers }) }
        ),
  deleteQuiz: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteQuiz(id))
      : request<{ ok: boolean }>(`/api/study/quizzes/${id}`, { method: 'DELETE' }),

  // History
  listHistory: (params?: { q?: string; type?: string }) => {
    if (browserOnlyMode) return Promise.resolve(localBackend.listHistory(params));
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.type) sp.set('type', params.type);
    const qs = sp.toString();
    return request<HistoryEvent[]>(`/api/study/history${qs ? `?${qs}` : ''}`);
  },
  deleteHistoryItem: (id: string) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.deleteHistoryItem(id))
      : request<{ ok: boolean }>(`/api/study/history/${id}`, { method: 'DELETE' }),
  clearHistory: () =>
    browserOnlyMode
      ? Promise.resolve(localBackend.clearHistory())
      : request<{ ok: boolean }>('/api/study/history', { method: 'DELETE' }),

  // Settings & Providers
  getSettings: () =>
    browserOnlyMode ? Promise.resolve(localBackend.getSettings()) : request<AppSettings>('/api/settings'),
  updateSettings: (body: Partial<AppSettings>) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateSettings(body))
      : request<{ ok: boolean }>('/api/settings', { method: 'PATCH', body: JSON.stringify(body) }),
  listProviders: () =>
    browserOnlyMode
      ? Promise.resolve(localBackend.listProviders())
      : request<AIProviderInfo[]>('/api/settings/providers'),
  updateProvider: (
    id: string,
    body: { enabled?: boolean; baseUrl?: string; apiKey?: string; removeApiKey?: boolean; selectedModel?: string }
  ) =>
    browserOnlyMode
      ? Promise.resolve(localBackend.updateProvider(id, body))
      : request<AIProviderInfo>(`/api/settings/providers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  testProvider: (id: string) =>
    browserOnlyMode
      ? localBackend.testProvider(id)
      : request<{ ok: boolean; message: string; provider: AIProviderInfo }>(`/api/settings/providers/${id}/test`, {
          method: 'POST',
        }),
  getStorageStats: () =>
    browserOnlyMode
      ? Promise.resolve(localBackend.getStorageStats())
      : request<StorageStats>('/api/settings/storage'),
  reindexAll: () =>
    browserOnlyMode
      ? localBackend.reindexAll()
      : request<{ ok: boolean; queued: number }>('/api/settings/reindex-all', { method: 'POST' }),
  async exportBackup(): Promise<void> {
    if (browserOnlyMode) {
      return localBackend.exportBackup();
    }
    const res = await fetch(apiUrl('/api/settings/backup/export'), { headers: authHeaders() });
    if (!res.ok) throw new Error('Backup export failed.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studyos-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async restoreBackup(file: File): Promise<{ ok: boolean; restoredDocuments: number }> {
    if (browserOnlyMode) {
      return localBackend.restoreBackup(file);
    }
    const form = new FormData();
    form.append('file', file);
    return request('/api/settings/backup/restore', { method: 'POST', body: form });
  },
  deleteAllData: () =>
    browserOnlyMode
      ? localBackend.deleteAllData()
      : request<{ ok: boolean }>('/api/settings/data/all?confirm=DELETE_ALL_DATA', { method: 'DELETE' }),
};
