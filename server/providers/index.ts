import { decryptSecret, maskSecret } from '../crypto.ts';
import { getDb, getSetting } from '../db.ts';
import { anthropicAdapter } from './anthropic.ts';
import { geminiAdapter } from './gemini.ts';
import { ollamaAdapter } from './ollama.ts';
import { openaiCompatibleAdapter } from './openaiCompatible.ts';
import type { AIProviderAdapter, ProviderConfig } from './types.ts';

interface DbProviderRow {
  id: string;
  name: string;
  kind: ProviderConfig['kind'];
  is_local: number;
  enabled: number;
  base_url: string;
  encrypted_api_key: string;
  selected_model: string;
  last_status: string;
  last_error: string | null;
  last_checked_at: string | null;
  updated_at: string;
}

export function getAdapter(kind: ProviderConfig['kind']): AIProviderAdapter {
  switch (kind) {
    case 'gemini':
      return geminiAdapter;
    case 'anthropic':
      return anthropicAdapter;
    case 'ollama':
      return ollamaAdapter;
    case 'openai':
    case 'openrouter':
    case 'custom':
    case 'local-openai':
      return openaiCompatibleAdapter;
  }
}

export function getProviderConfigInternal(providerId: string): ProviderConfig | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(providerId) as DbProviderRow | undefined;
  if (!row) return null;

  let apiKey = decryptSecret(row.encrypted_api_key);
  if (row.kind === 'gemini' && !apiKey) {
    apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  }

  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    isLocal: row.is_local === 1,
    enabled: row.enabled === 1,
    baseUrl: row.base_url,
    apiKey,
    selectedModel: row.selected_model,
  };
}

export interface PublicProviderView {
  id: string;
  name: string;
  kind: ProviderConfig['kind'];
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

export function listPublicProviders(): PublicProviderView[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM ai_providers ORDER BY is_local ASC, name ASC').all() as unknown as DbProviderRow[];
  const modelStmt = db.prepare(
    'SELECT id, display_name, capabilities_json FROM ai_models WHERE provider_id = ? ORDER BY display_name ASC'
  );

  return rows.map((row) => {
    const personalKey = decryptSecret(row.encrypted_api_key);
    const hasEnvGemini = row.kind === 'gemini' && Boolean(process.env.GEMINI_API_KEY?.trim());
    const models = (modelStmt.all(row.id) as Array<{ id: string; display_name: string; capabilities_json: string }>).map(
      (m) => ({
        id: m.id,
        displayName: m.display_name,
        capabilities: JSON.parse(m.capabilities_json || '["chat"]') as string[],
      })
    );

    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      isLocal: row.is_local === 1,
      enabled: row.enabled === 1,
      baseUrl: row.base_url,
      selectedModel: row.selected_model,
      hasKey: Boolean(personalKey) || hasEnvGemini,
      usingServerEnvKey: row.kind === 'gemini' && !personalKey && hasEnvGemini,
      maskedKey: personalKey ? maskSecret(personalKey) : hasEnvGemini ? 'Configured via server secret' : '',
      lastStatus: row.last_status === 'unconfigured' && hasEnvGemini ? 'ready' : row.last_status,
      lastError: row.last_error,
      lastCheckedAt: row.last_checked_at,
      updatedAt: row.updated_at,
      models,
    };
  });
}

export function resolveActiveProvider(requestedProviderId?: string, requestedModelId?: string): {
  config: ProviderConfig;
  adapter: AIProviderAdapter;
  model: string;
} {
  const fallbackProviderId = getSetting<string>('defaultProviderId', 'gemini');
  const fallbackModelId = getSetting<string>('defaultModelId', 'gemini-helium');

  const providerId = requestedProviderId || fallbackProviderId;
  const config = getProviderConfigInternal(providerId);
  if (!config) {
    throw new Error(`AI provider "${providerId}" was not found.`);
  }

  // Strictly enforce Local LLM isolation: never silently fall back from local to cloud!
  if (config.isLocal && !config.baseUrl.trim()) {
    throw new Error(`Local provider "${config.name}" requires a server URL configured in Settings.`);
  }

  const adapter = getAdapter(config.kind);
  const model = requestedModelId || config.selectedModel || fallbackModelId;
  return { config, adapter, model };
}
