import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_MODELS } from './providers';
import type { AiConfig, AiRequest, AiText } from './types';

/** Modèles qui acceptent le repli automatique côté serveur en cas de refus. */
const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];

/**
 * Appels IA depuis le navigateur (version web uniquement) : Claude par son SDK, modèle local ou
 * point d'accès compatible OpenAI par `fetch`. Dans l'application, tout passe par Rust
 * (`bestiaire-ai`) et la clé reste au trousseau. Réponse en un seul morceau.
 */
export async function completeInBrowser(
  config: AiConfig,
  request: AiRequest,
  signal: AbortSignal,
): Promise<AiText | null> {
  if (config.provider === 'anthropic') {
    const client = new Anthropic({ apiKey: config.apiKey ?? '', dangerouslyAllowBrowser: true });
    const model = config.model || DEFAULT_MODELS.anthropic;
    const message = await client.beta.messages.create(
      {
        model,
        max_tokens: request.maxTokens ?? 4096,
        system: request.system,
        messages: [{ role: 'user', content: request.prompt }],
        ...(FALLBACK_MODELS.includes(model) && {
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default' as const,
        }),
      },
      { signal },
    );
    if (message.stop_reason === 'refusal') throw new Error('le modèle a refusé la demande');
    const text = message.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    return { text, cancelled: false };
  }

  if (config.provider === 'local' || config.provider === 'compatible') {
    const endpoint = (config.endpoint ?? '').replace(/\/+$/, '');
    const response = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          ...(request.system ? [{ role: 'system', content: request.system }] : []),
          { role: 'user', content: request.prompt },
        ],
        max_tokens: request.maxTokens,
      }),
    });
    if (!response.ok)
      throw new Error(`le fournisseur a répondu ${response.status} : ${await response.text()}`);
    const json = await response.json();
    return { text: json.choices?.[0]?.message?.content ?? '', cancelled: false };
  }

  // OpenAI, Gemini, Copilot : seulement dans l'application.
  return null;
}

/** Modèles d'un serveur local (le serveur doit autoriser les requêtes du navigateur). */
export async function localModelsInBrowser(endpoint: string, key?: string): Promise<string[]> {
  const response = await fetch(`${endpoint.replace(/\/+$/, '')}/models`, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
  });
  if (!response.ok) throw new Error(`le serveur a répondu ${response.status}`);
  const json = await response.json();
  return ((json.data ?? []) as { id: string }[])
    .map((m) => m.id)
    .filter((id) => !id.toLowerCase().includes('embed'))
    .sort((a, b) => a.localeCompare(b));
}
