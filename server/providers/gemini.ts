import { GoogleGenAI } from '@google/genai';
import type { AIProviderAdapter, ChatMessageInput, ProviderConfig, ProviderModelInfo, StreamOptions } from './types.ts';

function createClient(config: ProviderConfig): GoogleGenAI {
  const apiKey = config.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    throw new Error('Google Gemini API key is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function formatMessagesForInteractions(messages: ChatMessageInput[]) {
  if (messages.length === 1 && !messages[0].attachments?.length) {
    return messages[0].content;
  }

  // Stateless multi-turn format using typed steps or single multimodal content array
  if (messages.length === 1 && messages[0].attachments?.length) {
    const blocks: Array<Record<string, unknown>> = [];
    for (const att of messages[0].attachments) {
      blocks.push({
        type: att.mimeType.startsWith('image/') ? 'image' : 'document',
        mime_type: att.mimeType,
        data: att.dataBase64,
      });
    }
    blocks.push({ type: 'text', text: messages[0].content });
    return blocks;
  }

  return messages.map((m) => {
    const contentBlocks: Array<Record<string, unknown>> = [];
    if (m.attachments?.length) {
      for (const att of m.attachments) {
        contentBlocks.push({
          type: att.mimeType.startsWith('image/') ? 'image' : 'document',
          mime_type: att.mimeType,
          data: att.dataBase64,
        });
      }
    }
    contentBlocks.push({ type: 'text', text: m.content });
    return {
      type: m.role === 'assistant' ? 'model_output' : 'user_input',
      content: contentBlocks,
    };
  });
}

export function formatGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return 'Gemini API key was rejected or lacks permission. Please verify your server key in Settings > Secrets or your personal provider key.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return 'Gemini rate limit or quota reached. Wait a moment or select a different model (e.g. gemini-helium or gemini-3.5-flash-lite).';
  }
  if (msg.includes('NOT_FOUND') || msg.includes('404')) {
    return `Selected Gemini model was not found. Try gemini-helium or gemini-3.5-flash-lite. (${msg})`;
  }
  return msg;
}

export const geminiAdapter: AIProviderAdapter = {
  async chat(config: ProviderConfig, options: StreamOptions): Promise<string> {
    const ai = createClient(config);
    const model = options.model || config.selectedModel || 'gemini-helium';
    try {
      const params: Record<string, unknown> = {
        model,
        input: formatMessagesForInteractions(options.messages),
        store: false,
      };
      if (options.systemInstruction) {
        params.system_instruction = options.systemInstruction;
      }
      if (options.jsonMode) {
        params.response_format = { type: 'text', mime_type: 'application/json' };
      }
      const interaction = await ai.interactions.create(params as Parameters<typeof ai.interactions.create>[0]);
      return (interaction as { output_text?: string }).output_text ?? '';
    } catch (err) {
      throw new Error(formatGeminiError(err));
    }
  },

  async streamChat(
    config: ProviderConfig,
    options: StreamOptions,
    onDelta: (text: string) => void
  ): Promise<string> {
    const ai = createClient(config);
    const model = options.model || config.selectedModel || 'gemini-helium';
    let fullText = '';
    try {
      const params: Record<string, unknown> = {
        model,
        input: formatMessagesForInteractions(options.messages),
        stream: true,
        store: false,
      };
      if (options.systemInstruction) {
        params.system_instruction = options.systemInstruction;
      }
      const stream = (await ai.interactions.create(
        params as Parameters<typeof ai.interactions.create>[0]
      )) as AsyncIterable<{
        event_type?: string;
        delta?: { type?: string; text?: string };
      }>;

      for await (const event of stream) {
        if (options.signal?.aborted) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          fullText += event.delta.text;
          onDelta(event.delta.text);
        }
      }
      return fullText;
    } catch (err) {
      if (options.signal?.aborted) return fullText;
      throw new Error(formatGeminiError(err));
    }
  },

  async listModels(): Promise<ProviderModelInfo[]> {
    return [
      { id: 'gemini-helium', displayName: 'Gemini Helium (Fast & Balanced)', capabilities: ['chat', 'vision', 'ocr'] },
      { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash Lite', capabilities: ['chat', 'vision'] },
      { id: 'gemini-4-neon', displayName: 'Gemini 4 Neon (STEM & Math)', capabilities: ['chat', 'vision'] },
      { id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon (Deep Reasoning)', capabilities: ['chat'] },
      { id: 'gemini-embedding-2', displayName: 'Gemini Embedding 2', capabilities: ['embedding'] },
    ];
  },

  async testConnection(config: ProviderConfig) {
    try {
      const reply = await this.chat(config, {
        model: config.selectedModel || 'gemini-helium',
        messages: [{ role: 'user', content: 'Respond with exactly: OK' }],
      });
      const models = await this.listModels(config);
      return {
        ok: true,
        message: `Connected to Google Gemini (${reply.trim().slice(0, 32) || 'ready'}).`,
        models,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Connection failed.' };
    }
  },

  async embed(config: ProviderConfig, model: string, texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];
    const ai = createClient(config);
    const embedModel = model || 'gemini-embedding-2';
    const vectors: number[][] = [];
    // Batch conservatively to stay within rate limits and request size caps
    const batchSize = 16;
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const result = await ai.models.embedContent({
        model: embedModel,
        contents: batch,
      });
      const embs = result.embeddings ?? [];
      for (const emb of embs) {
        vectors.push(emb.values ?? []);
      }
    }
    return vectors;
  },
};

export async function extractTextWithGeminiOcr(
  imageBuffer: Buffer,
  mimeType: string,
  config: ProviderConfig
): Promise<string> {
  const ai = createClient(config);
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: 'image',
        mime_type: mimeType,
        data: imageBuffer.toString('base64'),
      },
      {
        type: 'text',
        text: 'Transcribe all visible text, tables, headings, and mathematical equations (in LaTeX notation) accurately from this academic document image. Preserve reading order and formatting. Output only the extracted text.',
      },
    ],
    store: false,
  });
  return (interaction as { output_text?: string }).output_text ?? '';
}
