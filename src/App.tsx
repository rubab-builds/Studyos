import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  FolderKanban,
  History,
  Home,
  Layers,
  Library,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { ToastHost, type ToastItem } from './components/ToastHost.tsx';
import { api, getBackendUrl, setAccessToken, setBackendUrl } from './lib/api.ts';
import type { AIProviderInfo, AppSettings, NavSection, StudyMode } from './types.ts';
import { AssistantView } from './views/AssistantView.tsx';
import { FlashcardsView } from './views/FlashcardsView.tsx';
import { HistoryView } from './views/HistoryView.tsx';
import { HomeView } from './views/HomeView.tsx';
import { LibraryView } from './views/LibraryView.tsx';
import { NotesView } from './views/NotesView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { WorkspacesView } from './views/WorkspacesView.tsx';

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  fontSize: 'medium',
  compactMode: false,
  defaultProviderId: 'gemini',
  defaultModelId: 'gemini-helium',
  inferenceMode: 'cloud',
  taskModels: {},
  processing: {
    chunkSize: 1200,
    chunkOverlap: 200,
    enableOcr: true,
    enableEmbeddings: true,
    maxChunksPerQuery: 6,
  },
};

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'library', label: 'Study Library', icon: Library },
  { id: 'assistant', label: 'AI Assistant', icon: MessageSquare },
  { id: 'workspaces', label: 'Workspaces', icon: FolderKanban },
  { id: 'notes', label: 'Notes', icon: BookOpen },
  { id: 'flashcards', label: 'Flashcards', icon: Layers },
  { id: 'history', label: 'Study History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const MOBILE_PRIMARY_TABS: Array<{ id: NavSection; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'assistant', label: 'Assistant', icon: MessageSquare },
  { id: 'notes', label: 'Notes', icon: BookOpen },
];

export default function App() {
  const [section, setSection] = useState<NavSection>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [providers, setProviders] = useState<AIProviderInfo[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Static host (e.g., GitHub Pages) backend connector state
  const [backendUnreachable, setBackendUnreachable] = useState(false);
  const [backendUrlDraft, setBackendUrlDraft] = useState(() => getBackendUrl());

  // Optional remote access token prompt (only rendered when server sets STUDYOS_ACCESS_TOKEN)
  const [tokenRequired, setTokenRequired] = useState(false);
  const [tokenUnlocked, setTokenUnlocked] = useState(true);
  const [tokenDraft, setTokenDraft] = useState('');

  // Cross-view handoff context
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const [chatConvId, setChatConvId] = useState<string | null>(null);
  const [chatMode, setChatMode] = useState<StudyMode | null>(null);
  const [chatDocIds, setChatDocIds] = useState<string[]>([]);
  const [chatWorkspaceId, setChatWorkspaceId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<{
    title: string;
    content: string;
    subject?: string;
    sourceDocumentId?: string | null;
    sourcePage?: number | null;
    sourceConversationId?: string | null;
  } | null>(null);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'default') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const loadBootData = useCallback(async (): Promise<boolean> => {
    try {
      const [s, p] = await Promise.all([api.getSettings(), api.listProviders()]);
      setSettings(s);
      setProviders(p);
      setTokenUnlocked(true);
      setBackendUnreachable(false);
      return true;
    } catch (err) {
      if (err instanceof Error && err.message.toLowerCase().includes('access token')) {
        setTokenRequired(true);
        setTokenUnlocked(false);
      }
      return false;
    }
  }, []);

  useEffect(() => {
    api.checkBackend().then((res) => {
      if (!res.reachable) {
        setBackendUnreachable(true);
        return;
      }
      setBackendUnreachable(false);
      if (res.tokenRequired) {
        setTokenRequired(true);
        setTokenUnlocked(false);
      } else {
        void loadBootData();
      }
    });
  }, [loadBootData]);

  // Apply theme cleanly to <html>
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const useDark = settings.theme === 'dark' || (settings.theme === 'system' && media.matches);
      root.classList.toggle('dark', useDark);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  // Apply font size preference
  useEffect(() => {
    document.documentElement.style.fontSize =
      settings.fontSize === 'small' ? '14px' : settings.fontSize === 'large' ? '17px' : '15.5px';
  }, [settings.fontSize]);

  const toggleThemeQuick = async () => {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    const nextTheme = isCurrentlyDark ? 'light' : 'dark';
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    try {
      await api.updateSettings({ theme: nextTheme });
    } catch {
      // ignore offline toggle error
    }
  };

  const navigate = (next: NavSection) => {
    setSection(next);
    setMobileMoreOpen(false);
  };

  const activeProvider =
    providers.find((p) => p.id === settings.defaultProviderId) ??
    providers.find((p) => p.enabled) ??
    providers[0];

  const handleConnectBackend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = backendUrlDraft.trim();
    if (!cleaned || !/^https?:\/\//i.test(cleaned)) {
      notify('Enter a valid http:// or https:// backend URL.', 'error');
      return;
    }
    setBackendUrl(cleaned);
    if (tokenDraft.trim()) setAccessToken(tokenDraft);
    const res = await api.checkBackend();
    if (!res.reachable) {
      notify('Could not reach a StudyOS backend at that URL.', 'error');
      return;
    }
    setBackendUnreachable(false);
    if (res.tokenRequired && !tokenDraft.trim()) {
      setTokenRequired(true);
      setTokenUnlocked(false);
      return;
    }
    await loadBootData();
    notify('Connected to StudyOS backend.', 'success');
  };

  const handleUnlockToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccessToken(tokenDraft);
    const ok = await loadBootData();
    if (!ok) {
      notify('Invalid access token.', 'error');
    }
  };

  if (backendUnreachable) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4 bg-[#FAFAFA] dark:bg-[#0B0D10]">
        <form
          onSubmit={handleConnectBackend}
          className="w-full max-w-md p-6 rounded-xl border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A] space-y-4"
        >
          <div className="space-y-1">
            <h1 className="text-lg font-semibold font-display">Connect StudyOS Backend</h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              This static page (such as GitHub Pages) hosts the StudyOS interface. Enter your running StudyOS backend URL (Render, Railway, Docker, or Tailscale) to connect your library, SQLite database, and AI providers.
            </p>
          </div>
          <div>
            <label className="block text-xs text-neutral-500 mb-1">Backend server URL</label>
            <input
              type="url"
              required
              value={backendUrlDraft}
              onChange={(e) => setBackendUrlDraft(e.target.value)}
              placeholder="https://your-studyos-backend.example.com"
              className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#2A313C] bg-transparent font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-500 mb-1">Access token (optional)</label>
            <input
              type="password"
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
              placeholder="Only if STUDYOS_ACCESS_TOKEN is set"
              className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#2A313C] bg-transparent"
            />
          </div>
          <button
            type="submit"
            className="w-full min-h-[44px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors"
          >
            Connect Workspace
          </button>
          <p className="text-xs text-neutral-500 leading-relaxed">
            Ensure your backend includes this site&apos;s origin in <code className="font-mono">STUDYOS_ALLOWED_ORIGINS</code>.
          </p>
        </form>
        <ToastHost toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </div>
    );
  }

  if (tokenRequired && !tokenUnlocked) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4 bg-[#FAFAFA] dark:bg-[#0B0D10]">
        <form
          onSubmit={handleUnlockToken}
          className="w-full max-w-sm p-6 rounded-xl border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A] space-y-4"
        >
          <h1 className="text-lg font-semibold">StudyOS Private Access</h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            This remote instance is protected by an access token.
          </p>
          <input
            type="password"
            required
            value={tokenDraft}
            onChange={(e) => setTokenDraft(e.target.value)}
            placeholder="Enter access token"
            className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#2A313C] bg-transparent"
          />
          <button type="submit" className="w-full min-h-[44px] rounded-lg bg-blue-600 text-white text-sm font-medium">
            Open Workspace
          </button>
        </form>
        <ToastHost toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </div>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-[#FAFAFA] dark:bg-[#0B0D10] text-neutral-900 dark:text-[#E6E8EC]">
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-neutral-200 dark:border-[#1E242C] bg-[#F4F5F7] dark:bg-[#0E1116] transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="h-14 px-3 flex items-center justify-between border-b border-neutral-200 dark:border-[#1E242C]">
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => navigate('home')}
              className="px-2 text-base font-bold tracking-tight font-display whitespace-nowrap shrink-0 text-neutral-900 dark:text-[#F0F2F5]"
            >
              StudyOS
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/70 dark:hover:bg-[#191F27] mx-auto lg:mx-0"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full min-h-[40px] flex items-center gap-3 px-2.5 rounded-lg text-sm transition-colors ${
                  active
                    ? 'bg-white dark:bg-[#191F28] text-neutral-900 dark:text-white font-medium shadow-xs border border-neutral-200/80 dark:border-[#262E39]'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-[#151A22] hover:text-neutral-900 dark:hover:text-neutral-100 border border-transparent'
                } ${sidebarCollapsed ? 'justify-center' : ''}`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-2 border-t border-neutral-200 dark:border-[#1E242C]">
          <button
            type="button"
            onClick={toggleThemeQuick}
            className={`w-full min-h-[38px] flex items-center gap-3 px-2.5 rounded-lg text-xs text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-[#161B23] ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
            aria-label="Toggle dark or light theme"
          >
            <Sun className="w-4 h-4 dark:hidden shrink-0" />
            <Moon className="w-4 h-4 hidden dark:block shrink-0" />
            {!sidebarCollapsed && <span>Switch theme</span>}
          </button>
        </div>
      </aside>

      {/* Mobile compact sticky header (52px) */}
      <header className="lg:hidden sticky top-0 z-30 h-[52px] px-4 flex items-center justify-between border-b border-neutral-200 dark:border-[#1E242C] bg-white/90 dark:bg-[#0E1116]/90 backdrop-blur-md pt-safe">
        <button
          type="button"
          onClick={() => navigate('home')}
          className="text-base font-bold tracking-tight font-display whitespace-nowrap shrink-0"
        >
          StudyOS
        </button>
        <button
          type="button"
          onClick={toggleThemeQuick}
          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-neutral-600 dark:text-neutral-300"
          aria-label="Toggle theme"
        >
          <Sun className="w-4 h-4 dark:hidden" />
          <Moon className="w-4 h-4 hidden dark:block" />
        </button>
      </header>

      {/* Main viewport */}
      <main
        className={`flex-1 min-w-0 ${
          section === 'assistant' || section === 'notes' ? 'overflow-hidden' : 'overflow-y-auto pb-20 lg:pb-6'
        }`}
      >
        {section === 'home' && (
          <HomeView
            activeProviderLabel={activeProvider?.name || 'Google Gemini'}
            isLocalEngine={Boolean(activeProvider?.isLocal)}
            onNavigate={navigate}
            onOpenDocument={(docId) => {
              setOpenDocId(docId);
              setSection('library');
            }}
            onOpenConversation={(convId) => {
              setChatConvId(convId);
              setSection('assistant');
            }}
            onStartMode={(mode) => {
              setChatConvId(null);
              setChatMode(mode);
              setChatDocIds([]);
              setSection('assistant');
            }}
            onNotify={notify}
          />
        )}

        {section === 'library' && (
          <LibraryView
            initialOpenDocId={openDocId}
            onClearInitialDoc={() => setOpenDocId(null)}
            onAskAboutDoc={(docId) => {
              setChatConvId(null);
              setChatDocIds([docId]);
              setChatMode('general');
              setSection('assistant');
            }}
            onSaveSectionAsNote={({ title, content, subject, docId, page }) => {
              setNoteDraft({
                title,
                content,
                subject,
                sourceDocumentId: docId,
                sourcePage: page,
              });
              setSection('notes');
            }}
            onNotify={notify}
          />
        )}

        {section === 'assistant' && (
          <AssistantView
            providers={providers}
            initialConversationId={chatConvId}
            initialMode={chatMode}
            initialDocumentIds={chatDocIds}
            initialWorkspaceId={chatWorkspaceId}
            onClearInitialContext={() => {
              setChatConvId(null);
              setChatMode(null);
              setChatDocIds([]);
              setChatWorkspaceId(null);
            }}
            onOpenDocument={(docId) => {
              setOpenDocId(docId);
              setSection('library');
            }}
            onSaveAsNote={({ title, content, conversationId }) => {
              setNoteDraft({
                title,
                content,
                sourceConversationId: conversationId || null,
              });
              setSection('notes');
            }}
            onNotify={notify}
          />
        )}

        {section === 'workspaces' && (
          <WorkspacesView
            onStartWorkspaceChat={(wsId) => {
              setChatConvId(null);
              setChatWorkspaceId(wsId);
              setSection('assistant');
            }}
            onNotify={notify}
          />
        )}

        {section === 'notes' && (
          <NotesView
            initialDraft={noteDraft}
            onClearDraft={() => setNoteDraft(null)}
            onOpenDocument={(docId) => {
              setOpenDocId(docId);
              setSection('library');
            }}
            onNotify={notify}
          />
        )}

        {section === 'flashcards' && <FlashcardsView onNotify={notify} />}

        {section === 'history' && (
          <HistoryView
            onOpenDocument={(docId) => {
              setOpenDocId(docId);
              setSection('library');
            }}
            onOpenConversation={(convId) => {
              setChatConvId(convId);
              setSection('assistant');
            }}
            onNotify={notify}
          />
        )}

        {section === 'settings' && (
          <SettingsView
            settings={settings}
            providers={providers}
            onSettingsChanged={setSettings}
            onProvidersChanged={() => {
              api.listProviders().then(setProviders).catch(() => {});
            }}
            onNotify={notify}
          />
        )}
      </main>

      {/* Mobile fixed bottom navigation bar (5 tabs, compact height <= 64px) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-neutral-200 dark:border-[#1E242C] bg-white/95 dark:bg-[#0E1116]/95 backdrop-blur-md grid grid-cols-5 items-center pt-1 pb-safe"
        aria-label="Mobile navigation"
      >
        {MOBILE_PRIMARY_TABS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
            ['workspaces', 'flashcards', 'history', 'settings'].includes(section)
              ? 'text-blue-600 dark:text-blue-400'
              : 'text-neutral-500 dark:text-neutral-400'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile "More" bottom sheet */}
      {mobileMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/45 flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-2xl bg-white dark:bg-[#12161C] border-t border-neutral-200 dark:border-[#242B35] p-4 pb-safe space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto mb-2" />
            <div className="flex items-center justify-between px-2 pb-1">
              <span className="text-sm font-semibold">More tools</span>
              <button type="button" onClick={() => setMobileMoreOpen(false)} aria-label="Close menu">
                <X className="w-5 h-5" />
              </button>
            </div>
            {NAV_ITEMS.slice(3).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`w-full min-h-[48px] flex items-center gap-3 px-3 rounded-xl text-sm font-medium ${
                    section === item.id
                      ? 'bg-neutral-100 dark:bg-[#1C232C] text-blue-600 dark:text-blue-400'
                      : 'text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#181D24]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <ToastHost toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
