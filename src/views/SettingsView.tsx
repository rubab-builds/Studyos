import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, Server, Trash2, Upload } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { api, formatBytes, getBackendUrl, setBackendUrl } from '../lib/api.ts';
import type { AIProviderInfo, AppSettings, StorageStats } from '../types.ts';

interface SettingsViewProps {
  settings: AppSettings;
  providers: AIProviderInfo[];
  browserOnlyMode?: boolean;
  onSettingsChanged: (next: AppSettings) => void;
  onProvidersChanged: () => void;
  onBackendChanged?: () => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

type SettingsTab = 'appearance' | 'providers' | 'local' | 'processing' | 'storage';

function ProviderEditorCard({
  provider,
  onUpdated,
  onNotify,
}: {
  provider: AIProviderInfo;
  onUpdated: () => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}) {
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [modelInput, setModelInput] = useState(provider.selectedModel);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testMessage, setTestMessage] = useState<string | null>(provider.lastError);

  useEffect(() => {
    setBaseUrl(provider.baseUrl);
    setModelInput(provider.selectedModel);
  }, [provider.baseUrl, provider.selectedModel]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.updateProvider(provider.id, {
        enabled: true,
        baseUrl: baseUrl.trim(),
        selectedModel: modelInput.trim(),
        apiKey: apiKeyInput.trim() || undefined,
      });
      setApiKeyInput('');
      onUpdated();
      onNotify(`${provider.name} configuration saved.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save provider.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveKey = async () => {
    await api.updateProvider(provider.id, { removeApiKey: true });
    onUpdated();
    onNotify(`Removed saved key for ${provider.name}.`, 'default');
  };

  const handleTest = async () => {
    setTesting(true);
    setTestMessage(null);
    try {
      if (apiKeyInput.trim() || baseUrl.trim() !== provider.baseUrl || modelInput.trim() !== provider.selectedModel) {
        await api.updateProvider(provider.id, {
          enabled: true,
          baseUrl: baseUrl.trim(),
          selectedModel: modelInput.trim(),
          apiKey: apiKeyInput.trim() || undefined,
        });
        setApiKeyInput('');
      }
      const res = await api.testProvider(provider.id);
      setTestMessage(res.message);
      onUpdated();
      onNotify(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      setTestMessage(msg);
      onNotify(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A] space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-neutral-900 dark:text-[#F0F2F5]">{provider.name}</div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            {provider.isLocal ? 'Local inference server' : 'Cloud API'} · Status:{' '}
            <span
              className={
                provider.lastStatus === 'ready'
                  ? 'text-green-700 dark:text-green-400 font-medium'
                  : provider.lastStatus === 'error'
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : ''
              }
            >
              {provider.lastStatus}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleTest}
          disabled={testing}
          className="min-h-[38px] px-3 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C] hover:bg-neutral-50 dark:hover:bg-[#1A2028] whitespace-nowrap self-start sm:self-auto"
        >
          {testing ? 'Testing...' : 'Test Connection'}
        </button>
      </div>

      {provider.usingServerEnvKey && (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Configured automatically via server secret. Optionally add a personal key below to override.
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(provider.kind === 'custom' || provider.isLocal) && (
          <div className="sm:col-span-2">
            <label className="block text-xs text-neutral-500 mb-1">Server / Base URL</label>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={provider.kind === 'ollama' ? 'http://localhost:11434' : 'https://api.example.com/v1'}
              className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent font-mono"
            />
          </div>
        )}

        {!provider.isLocal && (
          <div>
            <label className="block text-xs text-neutral-500 mb-1">
              Personal API key {provider.maskedKey ? `(${provider.maskedKey})` : ''}
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={provider.hasKey ? 'Enter new key to replace' : 'Paste API key (stored encrypted)'}
                autoComplete="off"
                className="flex-1 min-w-0 min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent"
              />
              {provider.maskedKey && !provider.usingServerEnvKey && (
                <button
                  type="button"
                  onClick={handleRemoveKey}
                  className="min-h-[40px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#2A313C] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  title="Remove stored API key"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className={provider.isLocal ? 'sm:col-span-2' : ''}>
          <label className="block text-xs text-neutral-500 mb-1">Model identifier</label>
          <input
            type="text"
            list={`models_${provider.id}`}
            value={modelInput}
            onChange={(e) => setModelInput(e.target.value)}
            placeholder="Select or type model ID"
            className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent font-mono"
          />
          <datalist id={`models_${provider.id}`}>
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </datalist>
        </div>
      </div>

      {testMessage && (
        <p
          className={`text-xs ${
            provider.lastStatus === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-neutral-600 dark:text-neutral-400'
          }`}
        >
          {testMessage}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="min-h-[38px] px-4 text-xs font-medium rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10]"
        >
          {saving ? 'Saving...' : 'Save Provider'}
        </button>
      </div>
    </div>
  );
}

export function SettingsView({
  settings,
  providers,
  browserOnlyMode = false,
  onSettingsChanged,
  onProvidersChanged,
  onBackendChanged,
  onNotify,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [processingDraft, setProcessingDraft] = useState(settings.processing);
  const [remoteUrlDraft, setRemoteUrlDraft] = useState(() => getBackendUrl());
  const restoreInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setProcessingDraft(settings.processing);
  }, [settings.processing]);

  const loadStorage = useCallback(() => {
    api.getStorageStats().then(setStorage).catch(() => {});
  }, []);

  useEffect(() => {
    if (tab === 'storage') loadStorage();
  }, [tab, loadStorage]);

  const updateSettingPatch = async (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    onSettingsChanged(next);
    try {
      await api.updateSettings(patch);
      onNotify('Settings saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    }
  };

  const handleExport = async () => {
    try {
      await api.exportBackup();
      onNotify('Backup archive downloaded (API keys excluded).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup export failed.', 'error');
    }
  };

  const handleRestore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const res = await api.restoreBackup(file);
      onNotify(`Backup restored (${res.restoredDocuments} document file(s)).`, 'success');
      loadStorage();
      onProvidersChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup restore failed.', 'error');
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const handleReindexAll = async () => {
    try {
      const res = await api.reindexAll();
      onNotify(`Queued ${res.queued} document(s) for re-indexing.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Re-index failed.', 'error');
    }
  };

  const handleDeleteAllData = async () => {
    try {
      await api.deleteAllData();
      setConfirmDeleteAll(false);
      loadStorage();
      onNotify('All personal study data deleted.', 'default');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete data.', 'error');
    }
  };

  const cloudProviders = providers.filter((p) => !p.isLocal);
  const localProviders = providers.filter((p) => p.isLocal);

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'appearance', label: 'Appearance' },
    { id: 'providers', label: 'Cloud AI' },
    { id: 'local', label: 'Local LLM' },
    { id: 'processing', label: 'Processing' },
    { id: 'storage', label: 'Storage & Backup' },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-[#F0F2F5]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Configure appearance, personal AI providers, local Ollama servers, document indexing, and backups.
        </p>
      </header>

      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-neutral-200 dark:border-[#1E242C] pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[36px] px-3 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
              tab === t.id
                ? 'bg-neutral-900 text-white dark:bg-[#E6E8EC] dark:text-[#0B0D10]'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#171C23]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'appearance' && (
        <div className="space-y-6">
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Theme</h2>
            <div className="grid grid-cols-3 gap-2 max-w-sm">
              {(['light', 'dark', 'system'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => updateSettingPatch({ theme: t })}
                  className={`min-h-[44px] capitalize text-sm font-medium rounded-lg border transition-colors ${
                    settings.theme === t
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                      : 'border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Interface font size</h2>
            <div className="grid grid-cols-3 gap-2 max-w-sm">
              {(['small', 'medium', 'large'] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => updateSettingPatch({ fontSize: size })}
                  className={`min-h-[44px] capitalize text-sm font-medium rounded-lg border transition-colors ${
                    settings.fontSize === size
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                      : 'border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A]'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-4 border-t border-neutral-200 dark:border-[#1E242C]">
            <h2 className="text-sm font-semibold">Default AI provider & engine</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg">
              <select
                value={settings.defaultProviderId}
                onChange={(e) => {
                  const p = providers.find((item) => item.id === e.target.value);
                  updateSettingPatch({
                    defaultProviderId: e.target.value,
                    defaultModelId: p?.selectedModel || settings.defaultModelId,
                    inferenceMode: p?.isLocal ? 'local' : 'cloud',
                  });
                }}
                className="min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#14181F]"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.isLocal ? `[Local] ${p.name}` : p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={settings.defaultModelId}
                onChange={(e) => onSettingsChanged({ ...settings, defaultModelId: e.target.value })}
                onBlur={() => updateSettingPatch({ defaultModelId: settings.defaultModelId })}
                placeholder="Default model ID"
                className="min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent font-mono"
              />
            </div>
          </div>
        </div>
      )}

      {tab === 'providers' && (
        <div className="space-y-6">
          <div className="space-y-4">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {browserOnlyMode
                ? 'Browser-only mode: your API keys are stored locally in this browser (localStorage), are never included in backup archives, and requests go directly to your chosen provider.'
                : 'Personal API keys are encrypted on the backend with AES-256-GCM before being saved to SQLite, are never returned to the browser, and are excluded from backup archives.'}
            </p>
            {cloudProviders.map((provider) => (
              <ProviderEditorCard
                key={provider.id}
                provider={provider}
                onUpdated={onProvidersChanged}
                onNotify={onNotify}
              />
            ))}
          </div>

          <div className="pt-6 border-t border-neutral-200 dark:border-[#1E242C] space-y-3">
            <div>
              <h2 className="text-sm font-semibold">Task-specific model routing</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                Assign preferred providers and models for specific study tasks.
              </p>
            </div>
            <div className="space-y-2.5">
              {(
                [
                  { key: 'general', label: 'General conversation' },
                  { key: 'documentAnalysis', label: 'Document analysis' },
                  { key: 'mathReasoning', label: 'Mathematical reasoning' },
                  { key: 'summarization', label: 'Summarization & flashcards' },
                  { key: 'embedding', label: 'Embeddings (RAG)' },
                ] as const
              ).map(({ key, label }) => {
                const current = settings.taskModels[key] ?? {
                  providerId: settings.defaultProviderId,
                  modelId: key === 'embedding' ? 'gemini-embedding-2' : settings.defaultModelId,
                };
                return (
                  <div key={key} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                    <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">{label}</span>
                    <select
                      value={current.providerId}
                      onChange={(e) => {
                        const nextTaskModels = {
                          ...settings.taskModels,
                          [key]: { ...current, providerId: e.target.value },
                        };
                        updateSettingPatch({ taskModels: nextTaskModels });
                      }}
                      className="min-h-[38px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#14181F]"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.isLocal ? `[Local] ${p.name}` : p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={current.modelId}
                      onChange={(e) =>
                        onSettingsChanged({
                          ...settings,
                          taskModels: {
                            ...settings.taskModels,
                            [key]: { ...current, modelId: e.target.value },
                          },
                        })
                      }
                      onBlur={() => updateSettingPatch({ taskModels: settings.taskModels })}
                      className="min-h-[38px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent font-mono"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'local' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A] flex items-start gap-3">
            <Server className="w-4 h-4 text-neutral-500 mt-0.5 shrink-0" />
            <div className="text-xs text-neutral-600 dark:text-neutral-400 space-y-1 leading-relaxed">
              <div className="font-medium text-neutral-900 dark:text-[#E6E8EC]">
                How Local LLM routing works
              </div>
              <p>
                Requests flow from your browser (including Android Chrome) to the StudyOS backend, then to your Ollama or local OpenAI-compatible server. When a local provider is selected, prompts are never sent to cloud APIs.
              </p>
            </div>
          </div>
          {localProviders.map((provider) => (
            <ProviderEditorCard
              key={provider.id}
              provider={provider}
              onUpdated={onProvidersChanged}
              onNotify={onNotify}
            />
          ))}
        </div>
      )}

      {tab === 'processing' && (
        <div className="max-w-lg space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Chunk size (chars)</label>
              <input
                type="number"
                min={300}
                max={4000}
                step={100}
                value={processingDraft.chunkSize}
                onChange={(e) => setProcessingDraft({ ...processingDraft, chunkSize: Number(e.target.value) || 1200 })}
                className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Chunk overlap</label>
              <input
                type="number"
                min={0}
                max={1000}
                step={50}
                value={processingDraft.chunkOverlap}
                onChange={(e) => setProcessingDraft({ ...processingDraft, chunkOverlap: Number(e.target.value) || 200 })}
                className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-neutral-500 mb-1">Max source chunks per AI answer</label>
            <input
              type="number"
              min={1}
              max={16}
              value={processingDraft.maxChunksPerQuery}
              onChange={(e) =>
                setProcessingDraft({ ...processingDraft, maxChunksPerQuery: Number(e.target.value) || 6 })
              }
              className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent tabular-nums"
            />
          </div>

          <label className="flex items-center justify-between py-2 cursor-pointer">
            <div>
              <div className="text-sm font-medium">Image OCR transcription</div>
              <div className="text-xs text-neutral-500">Extract text and LaTeX from uploaded images using Gemini Vision</div>
            </div>
            <input
              type="checkbox"
              checked={processingDraft.enableOcr}
              onChange={(e) => setProcessingDraft({ ...processingDraft, enableOcr: e.target.checked })}
              className="w-4 h-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between py-2 cursor-pointer">
            <div>
              <div className="text-sm font-medium">Vector embeddings</div>
              <div className="text-xs text-neutral-500">Generate semantic embeddings for RAG document retrieval</div>
            </div>
            <input
              type="checkbox"
              checked={processingDraft.enableEmbeddings}
              onChange={(e) => setProcessingDraft({ ...processingDraft, enableEmbeddings: e.target.checked })}
              className="w-4 h-4 accent-blue-600"
            />
          </label>

          <button
            type="button"
            onClick={() => updateSettingPatch({ processing: processingDraft })}
            className="min-h-[40px] px-4 text-sm font-medium rounded-lg bg-blue-600 text-white"
          >
            Save Processing Settings
          </button>
        </div>
      )}

      {tab === 'storage' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-6 border-b border-neutral-200 dark:border-[#1E242C]">
            <div>
              <div className="text-lg font-semibold tabular-nums">{storage ? formatBytes(storage.databaseBytes) : '—'}</div>
              <div className="text-xs text-neutral-500">{browserOnlyMode ? 'Browser storage' : 'SQLite database'}</div>
            </div>
            <div>
              <div className="text-lg font-semibold tabular-nums">{storage ? formatBytes(storage.documentsBytes) : '—'}</div>
              <div className="text-xs text-neutral-500">Document files</div>
            </div>
            <div>
              <div className="text-lg font-semibold tabular-nums">{storage?.chunkCount ?? '—'}</div>
              <div className="text-xs text-neutral-500">Text chunks</div>
            </div>
            <div>
              <div className="text-lg font-semibold tabular-nums">{storage?.embeddingCount ?? '—'}</div>
              <div className="text-xs text-neutral-500">Vector embeddings</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 text-sm font-medium rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10]"
            >
              <Download className="w-4 h-4" />
              <span>Export Backup ZIP</span>
            </button>
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 text-sm font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C]"
            >
              <Upload className="w-4 h-4" />
              <span>Restore Backup</span>
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => handleRestore(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={handleReindexAll}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 text-sm font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Rebuild Index</span>
            </button>
          </div>
          <p className="text-xs text-neutral-500">
            Backup archives contain documents, notes, conversations, workspaces, flashcards, quizzes, and non-secret settings. API credentials are never exported.
          </p>

          <div className="pt-6 border-t border-neutral-200 dark:border-[#1E242C] space-y-2 max-w-md">
            <h2 className="text-sm font-semibold">Optional remote backend server</h2>
            <p className="text-xs text-neutral-500">
              StudyOS currently runs in {browserOnlyMode ? 'standalone browser mode' : 'connected server mode'}. Optionally connect a self-hosted backend URL later.
            </p>
            <div className="flex gap-2">
              <input
                type="url"
                value={remoteUrlDraft}
                onChange={(e) => setRemoteUrlDraft(e.target.value)}
                placeholder="https://your-backend.example.com"
                className="flex-1 min-w-0 min-h-[40px] px-3 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  setBackendUrl(remoteUrlDraft);
                  onBackendChanged?.();
                  onNotify(remoteUrlDraft.trim() ? 'Checking backend URL...' : 'Switched to local mode.', 'default');
                }}
                className="min-h-[40px] px-3 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C]"
              >
                {remoteUrlDraft.trim() ? 'Connect' : 'Use Local'}
              </button>
            </div>
          </div>

          <div className="pt-6 border-t border-neutral-200 dark:border-[#1E242C] space-y-2">
            <h2 className="text-sm font-semibold text-red-600 dark:text-red-400">Danger zone</h2>
            <p className="text-xs text-neutral-500">
              Permanently delete all uploaded documents, indexes, notes, conversations, workspaces, flashcards, and history.
            </p>
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(true)}
              className="min-h-[40px] px-4 text-xs font-medium rounded-lg border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              Delete All Personal Data
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmDeleteAll}
        title="Delete all personal data"
        description="This permanently removes all documents, vector indexes, notes, conversations, flashcards, quizzes, workspaces, and study history. Export a backup first if you want a copy."
        confirmLabel="Delete Everything"
        destructive
        onConfirm={handleDeleteAllData}
        onCancel={() => setConfirmDeleteAll(false)}
      />
    </div>
  );
}
