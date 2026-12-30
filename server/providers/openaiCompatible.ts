import { validateProviderBaseUrl } from '../security.ts';
import type { AIProviderAdapter, ProviderConfig, ProviderModelInfo, StreamOptions } from './types.ts';

function normalizeEndpoint(baseUrl: string, suffix: string, allowLocal: boolean): string {
  const parsed = validateProviderBaseUrl(baseUrl, { allowLocalNetwork: allowLocal });
  const base = parsed.toString().replace(/\/+$/, '');
  return `${base}${suffix.startsWith('/') ? suffix : '/' + suffix}`;
}

function buildMessages(options: StreamOptions) {
  const msgs: Array<Record<string, unknown>> = [];
  if (options.systemInstruction) {
    msgs.push({ role: 'system', content: options.systemInstruction });
  }
  for (const m of options.messages) {
    if (m.attachments?.length) {
      const parts: Array<Record<string, unknown>> = [{ type: 'text', text: m.content }];
      for (const att of m.attachments) {
        if (att.mimeType.startsWith('image/')) {
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
          });
        }
      }
      msgs.push({ role: m.role, content: parts });
    } else {
      msgs.push({ role: m.role, content: m.content });
    }
  }
  return msgs;
}

function buildHeaders(config: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey?.trim()) {
    headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
  }
  if (config.kind === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    headers['X-Title'] = 'StudyOS';
  }
  return headers;
}

async function parseErrorResponse(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof json.error === 'string') return json.error;
    if (json.error?.message) return json.error.message;
    if (json.message) return json.message;
  } catch {
    // ignore json parse failure
  }
  return `Provider returned HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`;
}

export const openaiCompatibleAdapter: AIProviderAdapter = {
  async chat(config: ProviderConfig, options: StreamOptions): Promise<string> {
    if (!config.baseUrl) throw new Error('Base URL is required for this provider.');
    if (!config.isLocal && !config.apiKey?.trim()) {
      throw new Error(`API key is not configured for ${config.name}.`);
    }
    const endpoint = normalizeEndpoint(config.baseUrl, '/chat/completions', config.isLocal);
    const body: Record<string, unknown> = {
      model: options.model || config.selectedModel,
      messages: buildMessages(options),
      stream: false,
    };
    if (options.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify(body),
      signal: options.signal,
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res));
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return json.choices?.[0]?.message?.content ?? '';
  },

  async streamChat(
    config: ProviderConfig,
    options: StreamOptions,
    onDelta: (text: string) => void
  ): Promise<string> {
    if (!config.baseUrl) throw new Error('Base URL is required for this provider.');
    if (!config.isLocal && !config.apiKey?.trim()) {
      throw new Error(`API key is not configured for ${config.name}.`);
    }
    const endpoint = normalizeEndpoint(config.baseUrl, '/chat/completions', config.isLocal);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify({
        model: options.model || config.selectedModel,
        messages: buildMessages(options),
        stream: true,
      }),
      signal: options.signal,
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res));
    if (!res.body) throw new Error('Provider returned an empty stream.');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return fullText;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const chunk = parsed.choices?.[0]?.delta?.content;
          if (chunk) {
            fullText += chunk;
            onDelta(chunk);
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
    return fullText;
  },

  async listModels(config: ProviderConfig): Promise<ProviderModelInfo[]> {
    if (!config.baseUrl) return [];
    const endpoint = normalizeEndpoint(config.baseUrl, '/models', config.isLocal);
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildHeaders(config),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res));
    const json = (await res.json()) as { data?: Array<{ id: string; name?: string }> };
    return (json.data ?? [])
      .slice(0, 100)
      .map((m) => ({
        id: m.id,
        displayName: m.name || m.id,
        capabilities: m.id.toLowerCase().includes('embed') ? ['embedding'] : ['chat'],
      }));
  },

  async testConnection(config: ProviderConfig) {
    try {
      const models = await this.listModels(config);
      return {
        ok: true,
        message: `Connected to ${config.name}. Found ${models.length} model(s).`,
        models,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Connection failed.' };
    }
  },

  async embed(config: ProviderConfig, model: string, texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];
    if (!config.baseUrl) throw new Error('Base URL is required for embeddings.');
    const endpoint = normalizeEndpoint(config.baseUrl, '/embeddings', config.isLocal);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify({ model, input: texts }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res));
    const json = (await res.json()) as { data?: Array<{ embedding: number[] }> };
    return (json.data ?? []).map((item) => item.embedding);
  },
};
