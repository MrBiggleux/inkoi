import Anthropic from '@anthropic-ai/sdk';
import type { Completion, CompletionRequest, ProviderConfig } from './types';
import { DEFAULT_CLAUDE_MODEL } from './types';

/** Modèles qui acceptent le repli automatique côté serveur en cas de refus. */
const FALLBACK_MODELS = [
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-fable-5-1',
  'claude-sonnet-5-5',
];

/**
 * Appels IA depuis le navigateur (version web uniquement).
 * Dans l'app Tauri, ces appels passent par Rust : la clé ne quitte pas le cœur.
 */
export async function completeInBrowser(
  config: ProviderConfig,
  request: CompletionRequest,
): Promise<Completion> {
  if (config.provider === 'anthropic') {
    const client = new Anthropic({ apiKey: config.apiKey, dangerouslyAllowBrowser: true });
    const model = config.model || DEFAULT_CLAUDE_MODEL;
    const withFallback = FALLBACK_MODELS.includes(model);
    const message = await client.beta.messages.create({
      model,
      max_tokens: request.maxTokens ?? 16000,
      system: request.system,
      messages: request.messages,
      ...(withFallback && {
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default' as const,
      }),
    });
    if (message.stop_reason === 'refusal') throw new Error('le modèle a refusé la demande');
    const text = message.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    return { text, model: message.model };
  }

  // API compatible OpenAI (Ollama, LM Studio…) : pas de SDK dédié, simple fetch.
  const messages = [
    ...(request.system ? [{ role: 'system', content: request.system }] : []),
    ...request.messages,
  ];
  const response = await fetch(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
    },
    body: JSON.stringify({ model: config.model, messages, max_tokens: request.maxTokens }),
  });
  if (!response.ok)
    throw new Error(`le fournisseur a répondu ${response.status} : ${await response.text()}`);
  const json = await response.json();
  return { text: json.choices?.[0]?.message?.content ?? '', model: json.model ?? config.model };
}
