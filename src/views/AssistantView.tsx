import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  FileText,
  History,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { MarkdownRenderer } from '../components/MarkdownRenderer.tsx';
import { api, formatRelativeDate } from '../lib/api.ts';
import type {
  AIProviderInfo,
  ChatMessage,
  Citation,
  Conversation,
  DifficultyLevel,
  KnowledgeSource,
  StudyDocument,
  StudyMode,
  Workspace,
} from '../types.ts';

interface AssistantViewProps {
  providers: AIProviderInfo[];
  initialConversationId?: string | null;
  initialMode?: StudyMode | null;
  initialDocumentIds?: string[];
  initialWorkspaceId?: string | null;
  onClearInitialContext?: () => void;
  onOpenDocument: (docId: string) => void;
  onSaveAsNote: (payload: { title: string; content: string; conversationId: string }) => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

const STUDY_MODES: Array<{ id: StudyMode; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'learn', label: 'Learn' },
  { id: 'deep_study', label: 'Deep Study' },
  { id: 'quick_revision', label: 'Quick Revision' },
  { id: 'exam_prep', label: 'Exam Prep' },
  { id: 'problem_solver', label: 'Problem Solver' },
  { id: 'research', label: 'Research' },
];

const KNOWLEDGE_SOURCES: Array<{ id: KnowledgeSource; label: string }> = [
  { id: 'hybrid', label: 'Docs + General' },
  { id: 'documents_only', label: 'Docs Only' },
  { id: 'general', label: 'General AI' },
];

export function AssistantView({
  providers,
  initialConversationId,
  initialMode,
  initialDocumentIds,
  initialWorkspaceId,
  onClearInitialContext,
  onOpenDocument,
  onSaveAsNote,
  onNotify,
}: AssistantViewProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [convSearch, setConvSearch] = useState('');
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [docs, setDocs] = useState<StudyDocument[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  const [prompt, setPrompt] = useState('');
  const [studyMode, setStudyMode] = useState<StudyMode>('general');
  const [knowledgeSource, setKnowledgeSource] = useState<KnowledgeSource>('hybrid');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('intermediate');
  const [selectedProviderId, setSelectedProviderId] = useState(() => {
    const ready = providers.find((p) => p.enabled && p.hasKey) ?? providers.find((p) => p.hasKey) ?? providers[0];
    return ready?.id || 'gemini';
  });
  const [selectedModelId, setSelectedModelId] = useState(() => {
    const ready = providers.find((p) => p.enabled && p.hasKey) ?? providers.find((p) => p.hasKey) ?? providers[0];
    return ready?.selectedModel || ready?.models[0]?.id || '';
  });
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);

  const [attachments, setAttachments] = useState<Array<{ name: string; mimeType: string; dataBase64: string }>>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingCitations, setStreamingCitations] = useState<Citation[]>([]);
  const [streamingEngineLabel, setStreamingEngineLabel] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showContextSheet, setShowContextSheet] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const activeProvider = providers.find((p) => p.id === selectedProviderId) ?? providers[0];

  const loadConversations = useCallback(async (query?: string) => {
    try {
      const list = await api.listConversations({ q: query });
      setConversations(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadConversations(convSearch || undefined);
    api.listDocuments().then((d) => setDocs(d.filter((x) => x.status === 'ready'))).catch(() => {});
    api.listWorkspaces().then(setWorkspaces).catch(() => {});
  }, [loadConversations, convSearch]);

  useEffect(() => {
    if (!providers.length) return;
    const current = providers.find((p) => p.id === selectedProviderId);
    const hasKeyedCloud = providers.find((p) => p.enabled && p.hasKey) ?? providers.find((p) => p.hasKey);
    if (!current || (!current.isLocal && !current.hasKey && hasKeyedCloud)) {
      const next = hasKeyedCloud ?? providers.find((p) => p.enabled && p.isLocal) ?? providers[0];
      setSelectedProviderId(next.id);
      setSelectedModelId(next.selectedModel || next.models[0]?.id || '');
    } else if (current && !selectedModelId) {
      setSelectedModelId(current.selectedModel || current.models[0]?.id || '');
    }
  }, [providers, selectedProviderId, selectedModelId]);

  const openConversation = useCallback(
    async (convId: string) => {
      try {
        const res = await api.getConversation(convId);
        setActiveConv(res.conversation);
        setMessages(res.messages);
        setStudyMode(res.conversation.studyMode);
        setKnowledgeSource(res.conversation.knowledgeSource);
        setDifficulty(res.conversation.difficulty);
        setSelectedDocIds(res.conversation.documentIds);
        setSelectedWorkspaceId(res.conversation.workspaceId);
        if (res.conversation.providerId) setSelectedProviderId(res.conversation.providerId);
        if (res.conversation.modelId) setSelectedModelId(res.conversation.modelId);
        setShowHistoryDrawer(false);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not open conversation.', 'error');
      }
    },
    [onNotify]
  );

  // Consume initial navigation intent (from Home mode shortcuts, Library "Ask AI", or History)
  useEffect(() => {
    if (initialConversationId) {
      openConversation(initialConversationId);
      onClearInitialContext?.();
      return;
    }
    if (initialMode || (initialDocumentIds && initialDocumentIds.length) || initialWorkspaceId) {
      setActiveConv(null);
      setMessages([]);
      if (initialMode) setStudyMode(initialMode);
      if (initialDocumentIds?.length) {
        setSelectedDocIds(initialDocumentIds);
        setKnowledgeSource('documents_only');
      }
      if (initialWorkspaceId !== undefined) setSelectedWorkspaceId(initialWorkspaceId ?? null);
      onClearInitialContext?.();
    }
  }, [initialConversationId, initialMode, initialDocumentIds, initialWorkspaceId, openConversation, onClearInitialContext]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth' });
  }, [messages.length, streamingText, streaming]);

  const startNewChat = () => {
    abortRef.current?.abort();
    setActiveConv(null);
    setMessages([]);
    setStreamingText('');
    setStreamingCitations([]);
    setEditingMessageId(null);
    setShowHistoryDrawer(false);
  };

  const handleAttachFile = async (files: FileList | null) => {
    if (!files?.length) return;
    const next: typeof attachments = [];
    for (const f of Array.from(files).slice(0, 3)) {
      if (f.size > 10 * 1024 * 1024) {
        onNotify(`${f.name} is larger than 10 MB for inline chat attachment. Upload it to Study Library instead.`, 'error');
        continue;
      }
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(f);
      });
      const base64 = dataUrl.split(',')[1] || '';
      next.push({ name: f.name, mimeType: f.type || 'application/octet-stream', dataBase64: base64 });
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
    if (attachInputRef.current) attachInputRef.current.value = '';
  };

  const sendMessage = async (overridePrompt?: string, truncateFromMessageId?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text || streaming) return;

    let conv = activeConv;
    if (!conv) {
      try {
        conv = await api.createConversation({
          studyMode,
          knowledgeSource,
          difficulty,
          providerId: selectedProviderId,
          modelId: selectedModelId,
          documentIds: selectedDocIds,
          workspaceId: selectedWorkspaceId,
        });
        setActiveConv(conv);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to start conversation.', 'error');
        return;
      }
    }

    const tempUserMsg: ChatMessage = {
      id: `tmp_u_${Date.now()}`,
      conversationId: conv.id,
      role: 'user',
      content: text,
      citations: [],
      attachments: attachments.map((a) => ({ name: a.name, mimeType: a.mimeType })),
      metadata: {},
      createdAt: new Date().toISOString(),
    };

    if (truncateFromMessageId) {
      const idx = messages.findIndex((m) => m.id === truncateFromMessageId);
      setMessages(idx >= 0 ? [...messages.slice(0, idx), tempUserMsg] : [...messages, tempUserMsg]);
    } else {
      setMessages((prev) => [...prev, tempUserMsg]);
    }

    setPrompt('');
    setEditingMessageId(null);
    const outgoingAttachments = [...attachments];
    setAttachments([]);
    setStreaming(true);
    setStreamingText('');
    setStreamingCitations([]);
    setStreamingEngineLabel(`${activeProvider?.name || selectedProviderId} · ${selectedModelId}`);

    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = '';
    let finalCitations: Citation[] = [];

    try {
      await api.streamChat(
        {
          conversationId: conv.id,
          prompt: text,
          studyMode,
          knowledgeSource,
          difficulty,
          providerId: selectedProviderId,
          modelId: selectedModelId,
          documentIds: selectedDocIds,
          workspaceId: selectedWorkspaceId,
          truncateFromMessageId,
          attachments: outgoingAttachments.length ? outgoingAttachments : undefined,
        },
        {
          onMeta(meta) {
            finalCitations = meta.citations;
            setStreamingCitations(meta.citations);
            setStreamingEngineLabel(
              `${meta.providerName} · ${meta.model}${meta.isLocal ? ' (Local)' : ''}`
            );
          },
          onDelta(delta) {
            accumulated += delta;
            setStreamingText(accumulated);
          },
          onDone() {
            void loadConversations(convSearch || undefined);
          },
          onError(errMsg) {
            onNotify(errMsg, 'error');
          },
        },
        controller.signal
      );

      // Reload authoritative messages from SQLite so IDs & citations match DB
      const refreshed = await api.getConversation(conv.id);
      setActiveConv(refreshed.conversation);
      setMessages(refreshed.messages);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        onNotify(err instanceof Error ? err.message : 'Streaming failed.', 'error');
      }
      if (conv) {
        api
          .getConversation(conv.id)
          .then((r) => {
            setActiveConv(r.conversation);
            setMessages(r.messages);
          })
          .catch(() => {});
      }
    } finally {
      setStreaming(false);
      setStreamingText('');
      setStreamingCitations([]);
      void finalCitations;
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleRegenerate = (assistantMsgIndex: number) => {
    const prevUser = [...messages.slice(0, assistantMsgIndex)].reverse().find((m) => m.role === 'user');
    if (!prevUser) return;
    void sendMessage(prevUser.content, prevUser.id);
  };

  const handleDeleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await api.deleteConversation(id);
    if (activeConv?.id === id) startNewChat();
    loadConversations(convSearch || undefined);
  };

  const handleProviderChange = (providerId: string) => {
    setSelectedProviderId(providerId);
    const p = providers.find((item) => item.id === providerId);
    if (p) {
      setSelectedModelId(p.selectedModel || p.models[0]?.id || '');
    }
  };

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) => (prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]));
  };

  return (
    <div className="h-[calc(100dvh-52px-64px)] lg:h-dvh flex overflow-hidden">
      {/* Desktop conversation rail */}
      <aside className="hidden xl:flex w-64 shrink-0 flex-col border-r border-neutral-200 dark:border-[#1E242C] bg-[#F7F8FA] dark:bg-[#0E1116]">
        <div className="p-3 border-b border-neutral-200 dark:border-[#1E242C] space-y-2">
          <button
            type="button"
            onClick={startNewChat}
            className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10] hover:opacity-90 transition-opacity"
          >
            <Plus className="w-4 h-4" />
            <span>New Session</span>
          </button>
          <input
            type="search"
            value={convSearch}
            onChange={(e) => setConvSearch(e.target.value)}
            placeholder="Search chats..."
            className="w-full min-h-[34px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#13171D] text-neutral-800 dark:text-neutral-200"
          />
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {conversations.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => openConversation(c.id)}
              className={`group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                activeConv?.id === c.id
                  ? 'bg-neutral-200/80 dark:bg-[#1C222B] text-neutral-900 dark:text-white font-medium'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#161B22]'
              }`}
            >
              <span className="truncate flex-1">{c.title}</span>
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => handleDeleteConversation(c.id, e)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleDeleteConversation(c.id, e as unknown as React.MouseEvent);
                }}
                className="opacity-0 group-hover:opacity-100 p-1 hover:text-red-600"
                aria-label="Delete conversation"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Main chat column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Compact toolbar */}
        <div className="px-3 sm:px-5 py-2 border-b border-neutral-200 dark:border-[#1E242C] flex items-center justify-between gap-2 bg-white/80 dark:bg-[#0E1116]/80 backdrop-blur-sm shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setShowHistoryDrawer(true)}
              className="xl:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-neutral-200 dark:border-[#242B35] text-neutral-600 dark:text-neutral-300"
              aria-label="Conversation history"
            >
              <History className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={startNewChat}
              className="xl:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-neutral-200 dark:border-[#242B35] text-neutral-600 dark:text-neutral-300"
              aria-label="New chat"
            >
              <Plus className="w-4 h-4" />
            </button>

            <select
              value={selectedProviderId}
              onChange={(e) => handleProviderChange(e.target.value)}
              aria-label="AI Provider"
              className="min-h-[36px] max-w-[140px] sm:max-w-[180px] px-2.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#14181F] text-neutral-800 dark:text-neutral-200 truncate"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.isLocal ? `[Local] ${p.name}` : p.name}
                </option>
              ))}
            </select>

            <select
              value={selectedModelId}
              onChange={(e) => setSelectedModelId(e.target.value)}
              aria-label="AI Model"
              className="hidden sm:block min-h-[36px] max-w-[190px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#14181F] text-neutral-700 dark:text-neutral-300 truncate"
            >
              {(activeProvider?.models ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
              {selectedModelId && !(activeProvider?.models ?? []).some((m) => m.id === selectedModelId) && (
                <option value={selectedModelId}>{selectedModelId}</option>
              )}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setShowContextSheet(true)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#242B35] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-[#181D24] whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              {selectedDocIds.length > 0 ? `${selectedDocIds.length} doc(s)` : 'Sources'}
            </span>
          </button>
        </div>

        {/* Mode bar */}
        <div className="px-3 sm:px-5 py-2 border-b border-neutral-200 dark:border-[#1B2028] flex items-center gap-1.5 overflow-x-auto shrink-0">
          {STUDY_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setStudyMode(m.id)}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                studyMode === m.id
                  ? 'bg-neutral-900 text-white dark:bg-[#E6E8EC] dark:text-[#0B0D10]'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#171C23]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Messages stream */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-5">
          <div className="max-w-3xl mx-auto space-y-6">
            {messages.length === 0 && !streaming && (
              <div className="py-12 sm:py-20 text-center space-y-3">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {activeProvider?.isLocal
                    ? `Local inference · ${activeProvider.name}`
                    : `Cloud inference · ${activeProvider?.name || 'Google Gemini'}`}{' '}
                  · {KNOWLEDGE_SOURCES.find((k) => k.id === knowledgeSource)?.label}
                </p>
                <h2 className="text-xl sm:text-2xl font-semibold text-neutral-900 dark:text-[#F0F2F5]">
                  What are you studying today?
                </h2>
                <p className="text-sm text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
                  Ask about uploaded documents with page citations, work through equations in LaTeX, or switch into a focused study mode.
                </p>
                <div className="pt-4 flex flex-wrap justify-center gap-2">
                  {[
                    'Summarize the core concepts from my uploaded documents',
                    'Solve $\\int x e^{2x} \\, dx$ step by step',
                    'Create 5 exam practice questions on thermodynamics',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setPrompt(sample.replace(/\$[^$]+\$/g, '∫ x e^(2x) dx'))}
                      className="text-xs text-left px-3.5 py-2.5 rounded-lg border border-neutral-200 dark:border-[#232A34] bg-white dark:bg-[#12161C] text-neutral-700 dark:text-neutral-300 hover:border-neutral-300 dark:hover:border-[#343E4C] transition-colors"
                    >
                      {sample.replace(/\$[^$]+\$/g, '∫ x e^(2x) dx')}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, idx) => (
              <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : 'space-y-2'}>
                {msg.role === 'user' ? (
                  <div className="max-w-[88%] sm:max-w-[78%] group">
                    <div className="rounded-2xl rounded-tr-sm px-4 py-3 bg-neutral-900 text-white dark:bg-[#1E2631] dark:text-[#F0F2F5] text-sm leading-relaxed whitespace-pre-wrap">
                      {msg.content}
                    </div>
                    {msg.attachments.length > 0 && (
                      <div className="mt-1 text-right text-xs text-neutral-500">
                        Attached: {msg.attachments.map((a) => a.name).join(', ')}
                      </div>
                    )}
                    <div className="mt-1 flex justify-end opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMessageId(msg.id);
                          setPrompt(msg.content);
                          textareaRef.current?.focus();
                        }}
                        className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white px-2 py-1"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {msg.metadata?.model && (
                      <div className="text-xs text-neutral-500 dark:text-neutral-400">
                        {msg.metadata.providerName || msg.metadata.providerId} · {msg.metadata.model}
                        {msg.metadata.isLocal ? ' (Local)' : ''}
                        {msg.metadata.knowledgeSource === 'documents_only' ? ' · Documents only' : ''}
                      </div>
                    )}
                    <div className="text-neutral-900 dark:text-[#E6E8EC]">
                      <MarkdownRenderer content={msg.content} />
                    </div>

                    {msg.citations && msg.citations.length > 0 && (
                      <div className="pt-2 border-t border-neutral-200 dark:border-[#1E242C]">
                        <div className="text-xs text-neutral-500 mb-1.5">Sources cited</div>
                        <div className="flex flex-wrap gap-2">
                          {msg.citations.slice(0, 6).map((c, cIdx) => (
                            <button
                              key={`${c.documentId}_${cIdx}`}
                              type="button"
                              onClick={() => onOpenDocument(c.documentId)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border border-neutral-200 dark:border-[#242B35] bg-neutral-50 dark:bg-[#14181F] text-neutral-700 dark:text-neutral-300 hover:border-blue-400 transition-colors max-w-[260px]"
                            >
                              <FileText className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                              <span className="truncate">{c.documentName}</span>
                              {c.pageNumber && (
                                <span className="text-neutral-400 shrink-0">p.{c.pageNumber}</span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1 pt-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white rounded-md hover:bg-neutral-100 dark:hover:bg-[#181D24]"
                      >
                        {copiedId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRegenerate(idx)}
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white rounded-md hover:bg-neutral-100 dark:hover:bg-[#181D24]"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Regenerate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onSaveAsNote({
                            title: activeConv?.title || 'AI Study Note',
                            content: msg.content,
                            conversationId: activeConv?.id || '',
                          })
                        }
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white rounded-md hover:bg-neutral-100 dark:hover:bg-[#181D24]"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Save note</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {streaming && (
              <div className="space-y-2">
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  {streamingEngineLabel} · Generating...
                </div>
                {streamingText ? (
                  <MarkdownRenderer content={streamingText} />
                ) : (
                  <p className="text-sm text-neutral-500">Retrieving context and composing response...</p>
                )}
                {streamingCitations.length > 0 && (
                  <div className="text-xs text-neutral-500">
                    Matched {streamingCitations.length} source passage(s).
                  </div>
                )}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Adaptive composer */}
        <div className="px-3 sm:px-6 pt-2 pb-3 border-t border-neutral-200 dark:border-[#1E242C] bg-white dark:bg-[#0D1015] shrink-0">
          <div className="max-w-3xl mx-auto space-y-2">
            {editingMessageId && (
              <div className="flex items-center justify-between text-xs text-blue-600 dark:text-blue-400 px-1">
                <span>Editing previous prompt (will regenerate from this point)</span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingMessageId(null);
                    setPrompt('');
                  }}
                  className="hover:underline"
                >
                  Cancel
                </button>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <div
                    key={`${att.name}_${idx}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md bg-neutral-100 dark:bg-[#191F27] text-neutral-700 dark:text-neutral-200"
                  >
                    <span className="truncate max-w-[160px]">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remove attachment"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2 rounded-xl border border-neutral-300 dark:border-[#2A313C] bg-white dark:bg-[#13171D] p-2 focus-within:ring-2 focus-within:ring-blue-500/40 focus-within:border-blue-500">
              <button
                type="button"
                onClick={() => attachInputRef.current?.click()}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-[#1D232B] shrink-0"
                title="Attach image or file"
                aria-label="Attach file"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <input
                ref={attachInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.txt,.md,.csv"
                className="hidden"
                onChange={(e) => handleAttachFile(e.target.files)}
              />

              <textarea
                ref={textareaRef}
                rows={1}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(undefined, editingMessageId ?? undefined);
                  }
                }}
                placeholder="Ask a question, paste a problem, or request notes..."
                className="flex-1 max-h-36 min-h-[40px] py-2 text-sm bg-transparent text-neutral-900 dark:text-[#E6E8EC] placeholder:text-neutral-400 resize-none focus:outline-none"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10] shrink-0"
                  aria-label="Stop generation"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!prompt.trim()}
                  onClick={() => sendMessage(undefined, editingMessageId ?? undefined)}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white transition-colors shrink-0"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 px-1">
              <div className="flex items-center gap-2 overflow-x-auto">
                {KNOWLEDGE_SOURCES.map((ks) => (
                  <button
                    key={ks.id}
                    type="button"
                    onClick={() => setKnowledgeSource(ks.id)}
                    className={`whitespace-nowrap transition-colors ${
                      knowledgeSource === ks.id
                        ? 'text-blue-600 dark:text-blue-400 font-medium'
                        : 'hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    {ks.label}
                  </button>
                ))}
              </div>
              <span className="truncate hidden sm:inline">
                {activeProvider?.isLocal ? 'Prompts stay local' : 'Sent to selected cloud provider'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile conversation history sheet */}
      {showHistoryDrawer && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex justify-start xl:hidden"
          onClick={() => setShowHistoryDrawer(false)}
        >
          <div
            className="w-[82vw] max-w-xs h-full bg-white dark:bg-[#0F1318] border-r border-neutral-200 dark:border-[#1E242C] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-neutral-200 dark:border-[#1E242C]">
              <span className="text-sm font-semibold">Conversations</span>
              <button type="button" onClick={() => setShowHistoryDrawer(false)} aria-label="Close history">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3">
              <button
                type="button"
                onClick={startNewChat}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                <span>New Session</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-6 space-y-1">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openConversation(c.id)}
                  className={`w-full text-left px-3 py-3 rounded-lg flex items-center justify-between gap-2 min-h-[48px] ${
                    activeConv?.id === c.id ? 'bg-neutral-100 dark:bg-[#1B222B] font-medium' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm truncate">{c.title}</div>
                    <div className="text-xs text-neutral-500">{formatRelativeDate(c.updatedAt)}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Sources & Context Settings Sheet */}
      {showContextSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowContextSheet(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[85vh] overflow-y-auto rounded-t-2xl sm:rounded-xl bg-white dark:bg-[#12161C] border border-neutral-200 dark:border-[#242B35] p-5 pb-safe sm:pb-5 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Context & Sources</h3>
              <button type="button" onClick={() => setShowContextSheet(false)} aria-label="Close context panel">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-neutral-500 mb-1.5">Knowledge source policy</label>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#191F27]">
                {KNOWLEDGE_SOURCES.map((ks) => (
                  <button
                    key={ks.id}
                    type="button"
                    onClick={() => setKnowledgeSource(ks.id)}
                    className={`min-h-[38px] text-xs font-medium rounded-md transition-colors ${
                      knowledgeSource === ks.id
                        ? 'bg-white dark:bg-[#252D38] text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    {ks.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-neutral-500 mb-1.5">Explanation depth</label>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#191F27]">
                {(['beginner', 'intermediate', 'advanced'] as DifficultyLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setDifficulty(lvl)}
                    className={`min-h-[38px] text-xs font-medium capitalize rounded-md transition-colors ${
                      difficulty === lvl
                        ? 'bg-white dark:bg-[#252D38] text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-neutral-500 mb-1.5">Active workspace</label>
              <select
                value={selectedWorkspaceId || ''}
                onChange={(e) => setSelectedWorkspaceId(e.target.value || null)}
                className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#151A21]"
              >
                <option value="">All workspaces</option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.title} ({w.subject})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs text-neutral-500">Focus specific documents</label>
                {selectedDocIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedDocIds([])}
                    className="text-xs text-blue-600 dark:text-blue-400"
                  >
                    Clear selection
                  </button>
                )}
              </div>
              {docs.length === 0 ? (
                <p className="text-xs text-neutral-500 py-3">No indexed documents ready yet.</p>
              ) : (
                <div className="max-h-48 overflow-y-auto divide-y divide-neutral-100 dark:divide-[#1F252E] border border-neutral-200 dark:border-[#242B35] rounded-lg">
                  {docs.map((d) => {
                    const checked = selectedDocIds.includes(d.id);
                    return (
                      <label
                        key={d.id}
                        className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-neutral-50 dark:hover:bg-[#181D24]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDocSelection(d.id)}
                          className="w-4 h-4 accent-blue-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm truncate">{d.displayName}</div>
                          <div className="text-xs text-neutral-500">{d.subject}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowContextSheet(false)}
              className="w-full min-h-[44px] rounded-lg bg-blue-600 text-white text-sm font-medium"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
