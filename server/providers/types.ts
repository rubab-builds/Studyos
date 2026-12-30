export interface ChatMessageInput {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: Array<{
    mimeType: string;
    dataBase64: string;
    name?: string;
  }>;
}

export interface ProviderConfig {
  id: string;
  name: string;
  kind: 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'custom' | 'ollama' | 'local-openai';
  isLocal: boolean;
  enabled: boolean;
  baseUrl: string;
  apiKey: string; // decrypted in memory only on backend
  selectedModel: string;
}

export interface StreamOptions {
  model: string;
  systemInstruction?: string;
  messages: ChatMessageInput[];
  signal?: AbortSignal;
  jsonMode?: boolean;
}

export interface ProviderModelInfo {
  id: string;
  displayName: string;
  capabilities: string[];
}

export interface AIProviderAdapter {
  chat(config: ProviderConfig, options: StreamOptions): Promise<string>;
  streamChat(config: ProviderConfig, options: StreamOptions, onDelta: (text: string) => void): Promise<string>;
  listModels(config: ProviderConfig): Promise<ProviderModelInfo[]>;
  testConnection(config: ProviderConfig): Promise<{ ok: boolean; message: string; models?: ProviderModelInfo[] }>;
  embed?(config: ProviderConfig, model: string, texts: string[]): Promise<number[][]>;
}
