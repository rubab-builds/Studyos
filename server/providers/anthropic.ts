import { validateProviderBaseUrl } from '../security.ts';
import type { AIProviderAdapter, ProviderConfig, ProviderModelInfo, StreamOptions } from './types.ts';

function getMessagesEndpoint(baseUrl: string): string {
  const parsed = validateProviderBaseUrl(baseUrl || 'https://api.anthropic.com/v1', {
    allowLocalNetwork: false,
  });
  return `${parsed.toString().replace(/\/+$/, '')}/messages`;
}

function formatMessages(options: StreamOptions) {
  return options.messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      if (m.attachments?.length) {
        const blocks: Array<Record<string, unknown>> = [];
        for (const att of m.attachments) {
          if (att.mimeType.startsWith('image/')) {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: att.mimeType, data: att.dataBase64 },
            });
          }
        }
        blocks.push({ type: 'text', text: m.content });
        return { role: m.role, content: blocks };
      }
      return { role: m.role, content: m.content };
    });
}

function buildHeaders(config: ProviderConfig): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-api-key': config.apiKey.trim(),
    'anthropic-version': '2023-06-01',
  };
}

export const anthropicAdapter: AIProviderAdapter = {
  async chat(config: ProviderConfig, options: StreamOptions): Promise<string> {
    if (!config.apiKey?.trim()) throw new Error('Anthropic API key is not configured.');
    const res = await fetch(getMessagesEndpoint(config.baseUrl), {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify({
        model: options.model || config.selectedModel || 'claude-3-5-sonnet-latest',
        max_tokens: 4096,
        system: options.systemInstruction || undefined,
        messages: formatMessages(options),
      }),
      signal: options.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Anthropic returned HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
    };
    return (json.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('');
  },

  async streamChat(
    config: ProviderConfig,
    options: StreamOptions,
    onDelta: (text: string) => void
  ): Promise<string> {
    if (!config.apiKey?.trim()) throw new Error('Anthropic API key is not configured.');
    const res = await fetch(getMessagesEndpoint(config.baseUrl), {
      method: 'POST',
      headers: buildHeaders(config),
      body: JSON.stringify({
        model: options.model || config.selectedModel || 'claude-3-5-sonnet-latest',
        max_tokens: 4096,
        stream: true,
        system: options.systemInstruction || undefined,
        messages: formatMessages(options),
      }),
      signal: options.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Anthropic returned HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    if (!res.body) throw new Error('Anthropic returned an empty stream.');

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
        try {
          const parsed = JSON.parse(line.slice(5).trim()) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
            fullText += parsed.delta.text;
            onDelta(parsed.delta.text);
          }
        } catch {
          // ignore non-json event lines
        }
      }
    }
    return fullText;
  },

  async listModels(): Promise<ProviderModelInfo[]> {
    return [
      { id: 'claude-3-5-sonnet-latest', displayName: 'Claude 3.5 Sonnet', capabilities: ['chat'] },
      { id: 'claude-3-5-haiku-latest', displayName: 'Claude 3.5 Haiku', capabilities: ['chat'] },
      { id: 'claude-3-7-sonnet-latest', displayName: 'Claude 3.7 Sonnet', capabilities: ['chat'] },
    ];
  },

  async testConnection(config: ProviderConfig) {
    try {
      await this.chat(config, {
        model: config.selectedModel || 'claude-3-5-haiku-latest',
        messages: [{ role: 'user', content: 'Say OK' }],
      });
      const models = await this.listModels(config);
      return { ok: true, message: 'Connected to Anthropic.', models };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Anthropic connection failed.' };
    }
  },
};
