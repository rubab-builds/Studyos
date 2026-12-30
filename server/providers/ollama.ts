import { validateProviderBaseUrl } from '../security.ts';
import type { AIProviderAdapter, ProviderConfig, ProviderModelInfo, StreamOptions } from './types.ts';

function normalizeOllamaUrl(baseUrl: string, path: string): string {
  const parsed = validateProviderBaseUrl(baseUrl || 'http://localhost:11434', {
    allowLocalNetwork: true,
  });
  return `${parsed.toString().replace(/\/+$/, '')}${path}`;
}

function formatMessages(options: StreamOptions) {
  const msgs: Array<Record<string, unknown>> = [];
  if (options.systemInstruction) {
    msgs.push({ role: 'system', content: options.systemInstruction });
  }
  for (const m of options.messages) {
    const entry: Record<string, unknown> = { role: m.role, content: m.content };
    if (m.attachments?.length) {
      const images = m.attachments.filter((a) => a.mimeType.startsWith('image/')).map((a) => a.dataBase64);
      if (images.length) entry.images = images;
    }
    msgs.push(entry);
  }
  return msgs;
}

export const ollamaAdapter: AIProviderAdapter = {
  async chat(config: ProviderConfig, options: StreamOptions): Promise<string> {
    const model = options.model || config.selectedModel;
    if (!model) throw new Error('No Ollama model selected. Test connection and choose an available model.');
    const endpoint = normalizeOllamaUrl(config.baseUrl, '/api/chat');
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: formatMessages(options),
          stream: false,
          format: options.jsonMode ? 'json' : undefined,
        }),
        signal: options.signal,
      });
    } catch (err) {
      throw new Error(
        `Could not reach Ollama at ${config.baseUrl}. Ensure Ollama is running and reachable from this server. (${err instanceof Error ? err.message : 'network error'})`
      );
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Ollama returned HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const json = (await res.json()) as { message?: { content?: string } };
    return json.message?.content ?? '';
  },

  async streamChat(
    config: ProviderConfig,
    options: StreamOptions,
    onDelta: (text: string) => void
  ): Promise<string> {
    const model = options.model || config.selectedModel;
    if (!model) throw new Error('No Ollama model selected. Test connection and choose an available model.');
    const endpoint = normalizeOllamaUrl(config.baseUrl, '/api/chat');
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: formatMessages(options),
          stream: true,
        }),
        signal: options.signal,
      });
    } catch (err) {
      throw new Error(
        `Could not reach Ollama at ${config.baseUrl}. Ensure Ollama is running and accessible on the configured URL. (${err instanceof Error ? err.message : 'network error'})`
      );
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Ollama returned HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    if (!res.body) throw new Error('Ollama returned an empty response stream.');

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
        if (!line) continue;
        try {
          const parsed = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
          if (parsed.message?.content) {
            fullText += parsed.message.content;
            onDelta(parsed.message.content);
          }
        } catch {
          // ignore malformed line
        }
      }
    }
    return fullText;
  },

  async listModels(config: ProviderConfig): Promise<ProviderModelInfo[]> {
    const endpoint = normalizeOllamaUrl(config.baseUrl, '/api/tags');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(endpoint, { method: 'GET', signal: controller.signal });
      if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name: string; size?: number; details?: { parameter_size?: string } }>;
      };
      return (json.models ?? []).map((m) => ({
        id: m.name,
        displayName: m.details?.parameter_size ? `${m.name} (${m.details.parameter_size})` : m.name,
        capabilities: m.name.toLowerCase().includes('embed') ? ['embedding'] : ['chat'],
      }));
    } finally {
      clearTimeout(timeout);
    }
  },

  async testConnection(config: ProviderConfig) {
    try {
      const models = await this.listModels(config);
      return {
        ok: true,
        message: `Connected to Ollama at ${config.baseUrl}. Detected ${models.length} local model(s).`,
        models,
      };
    } catch (err) {
      return {
        ok: false,
        message: `Cannot reach Ollama at ${config.baseUrl}. Check that the server is running and accepts connections from the StudyOS backend. (${err instanceof Error ? err.message : 'unreachable'})`,
      };
    }
  },

  async embed(config: ProviderConfig, model: string, texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];
    const endpoint = normalizeOllamaUrl(config.baseUrl, '/api/embed');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: texts }),
    });
    if (!res.ok) {
      throw new Error(`Ollama embedding endpoint returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as { embeddings?: number[][] };
    return json.embeddings ?? [];
  },
};
