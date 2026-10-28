// Miroir des types de `notylus-ai`.

export type ProviderConfig =
  | { provider: 'anthropic'; apiKey: string; model?: string | null }
  | { provider: 'openAiCompatible'; baseUrl: string; apiKey?: string | null; model: string };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
}

export interface Completion {
  text: string;
  model: string;
}

export const AI_PROVIDER_KEY = 'ai.provider';
export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';
