export type NavSection =
  | 'home'
  | 'library'
  | 'assistant'
  | 'workspaces'
  | 'notes'
  | 'flashcards'
  | 'history'
  | 'settings';

export type StudyMode =
  | 'general'
  | 'learn'
  | 'deep_study'
  | 'quick_revision'
  | 'exam_prep'
  | 'problem_solver'
  | 'research';

export type KnowledgeSource = 'documents_only' | 'general' | 'hybrid';
export type DifficultyLevel = 'beginner' | 'intermediate' | 'advanced';

export interface FolderItem {
  id: string;
  name: string;
  isDefault: boolean;
  documentCount: number;
  createdAt: string;
}

export interface StudyDocument {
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
  status: 'pending' | 'extracting' | 'chunking' | 'embedding' | 'ready' | 'error';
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

export interface DocumentChunk {
  id: string;
  chunkIndex: number;
  pageNumber: number | null;
  sectionHeading: string | null;
  content: string;
  tokenEstimate: number;
}

export interface Workspace {
  id: string;
  title: string;
  description: string;
  subject: string;
  createdAt: string;
  updatedAt: string;
  counts: {
    documents: number;
    notes: number;
    conversations: number;
    flashcards: number;
    quizzes: number;
  };
}

export interface Citation {
  documentId: string;
  documentName: string;
  pageNumber: number | null;
  sectionHeading: string | null;
  score: number;
  snippet: string;
  method: string;
}

export interface Conversation {
  id: string;
  title: string;
  workspaceId: string | null;
  studyMode: StudyMode;
  knowledgeSource: KnowledgeSource;
  difficulty: DifficultyLevel;
  providerId: string | null;
  modelId: string | null;
  documentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations: Citation[];
  attachments: Array<{ name: string; mimeType: string }>;
  metadata: {
    providerId?: string;
    providerName?: string;
    model?: string;
    isLocal?: boolean;
    studyMode?: string;
    knowledgeSource?: string;
    retrievalMode?: string;
    aborted?: boolean;
  };
  createdAt: string;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  subject: string;
  workspaceId: string | null;
  sourceDocumentId: string | null;
  sourceDocumentName?: string | null;
  sourcePage: number | null;
  sourceConversationId: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  subject: string;
  deckName: string;
  workspaceId: string | null;
  sourceDocumentId: string | null;
  sourcePage: number | null;
  status: 'new' | 'review' | 'understood';
  reviewCount: number;
  lastReviewedAt: string | null;
  createdAt: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface QuizItem {
  id: string;
  title: string;
  subject: string;
  workspaceId: string | null;
  sourceDocumentId: string | null;
  questions: QuizQuestion[];
  lastScore: number | null;
  lastTotal: number | null;
  attemptCount: number;
  createdAt: string;
}

export interface BookmarkItem {
  id: string;
  workspaceId: string | null;
  targetType: 'document' | 'note' | 'conversation' | 'flashcard';
  targetId: string;
  label: string;
  createdAt: string;
}

export interface HistoryEvent {
  id: string;
  eventType: string;
  title: string;
  subtitle: string;
  targetType: string | null;
  targetId: string | null;
  createdAt: string;
}

export interface AIProviderInfo {
  id: string;
  name: string;
  kind: 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'custom' | 'ollama' | 'local-openai';
  isLocal: boolean;
  enabled: boolean;
  baseUrl: string;
  selectedModel: string;
  hasKey: boolean;
  usingServerEnvKey: boolean;
  maskedKey: string;
  lastStatus: string;
  lastError: string | null;
  lastCheckedAt: string | null;
  updatedAt: string;
  models: Array<{ id: string; displayName: string; capabilities: string[] }>;
}

export interface AppSettings {
  theme: 'light' | 'dark' | 'system';
  fontSize: 'small' | 'medium' | 'large';
  compactMode: boolean;
  defaultProviderId: string;
  defaultModelId: string;
  inferenceMode: 'cloud' | 'local';
  taskModels: {
    general?: { providerId: string; modelId: string };
    documentAnalysis?: { providerId: string; modelId: string };
    mathReasoning?: { providerId: string; modelId: string };
    summarization?: { providerId: string; modelId: string };
    embedding?: { providerId: string; modelId: string };
  };
  processing: {
    chunkSize: number;
    chunkOverlap: number;
    enableOcr: boolean;
    enableEmbeddings: boolean;
    maxChunksPerQuery: number;
  };
}

export interface StorageStats {
  dataDirectory: string;
  databaseBytes: number;
  documentsBytes: number;
  documentCount: number;
  chunkCount: number;
  embeddingCount: number;
}

export interface OverviewData {
  counts: {
    documents: number;
    notes: number;
    flashcards: number;
    dueFlashcards: number;
    workspaces: number;
    conversations: number;
  };
  recentDocuments: Array<{
    id: string;
    displayName: string;
    subject: string;
    status: string;
    pageCount: number;
    updatedAt: string;
  }>;
  recentConversations: Array<{
    id: string;
    title: string;
    studyMode: string;
    modelId: string | null;
    updatedAt: string;
  }>;
  recentNotes: Array<{
    id: string;
    title: string;
    subject: string;
    updatedAt: string;
  }>;
}
