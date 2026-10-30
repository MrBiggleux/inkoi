/**
 * Catalogue des fournisseurs d'IA : modèles proposés, serveurs locaux courants, exemples de
 * points d'accès compatibles. Repris de Gitsune `src/lib/assist.ts` (0.5.0) ; corriger ensemble.
 */
import type { AiKeyedService, AiService } from './types';

/** Fournisseurs, dans l'ordre des réglages. */
export const AI_PROVIDERS: readonly AiService[] = [
  'anthropic',
  'openai',
  'gemini',
  'copilot',
  'local',
  'compatible',
];

/** Nom affiché de chaque fournisseur. */
export const PROVIDER_NAMES: Record<AiService, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  gemini: 'Gemini',
  copilot: 'GitHub Copilot',
  local: 'Modèle local',
  compatible: 'Compatible OpenAI',
};

/** Gamme d'un modèle. */
export type ModelTier = 'fast' | 'balanced' | 'capable';

export const TIER_NAMES: Record<ModelTier, string> = {
  fast: 'Rapide et économique',
  balanced: 'Équilibré',
  capable: 'Le plus capable',
};

/** Modèle proposé : identifiant, nom, prix par million de jetons (entrée / sortie), gamme. */
export interface AiModel {
  id: string;
  name: string;
  price: string;
  tier: ModelTier;
}

/**
 * Fournisseurs à clé d'API : modèles proposés (du plus rapide au plus capable ; le premier
 * par défaut), page où créer une clé et début des clés (exemple du champ).
 */
export const KEYED_SERVICES = {
  anthropic: {
    models: [
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', price: '0,10 $ / 0,50 $', tier: 'fast' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', price: '2 $ / 10 $', tier: 'balanced' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', price: '4 $ / 20 $', tier: 'capable' },
    ],
    keysUrl: 'https://platform.claude.com/settings/keys',
    keyPlaceholder: 'sk-ant-…',
  },
  openai: {
    models: [
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', price: '0,10 $ / 0,50 $', tier: 'fast' },
      { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', price: '2 $ / 10 $', tier: 'balanced' },
      { id: 'gpt-6-astra', name: 'GPT-6 Astra', price: '10 $ / 50 $', tier: 'capable' },
    ],
    keysUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-…',
  },
  gemini: {
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        name: 'Gemini 3.5 Flash-Lite',
        price: '0,30 $ / 2,50 $',
        tier: 'fast',
      },
      {
        id: 'gemini-3.8-flash',
        name: 'Gemini 3.8 Flash',
        price: '0,75 $ / 3,75 $',
        tier: 'balanced',
      },
      { id: 'gemini-4-argon', name: 'Gemini 4 Argon', price: '2 $ / 10 $', tier: 'capable' },
    ],
    keysUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: 'AIza…',
  },
} as const satisfies Record<
  AiKeyedService,
  { models: readonly AiModel[]; keysUrl: string; keyPlaceholder: string }
>;

export const isKeyed = (provider: AiService): provider is AiKeyedService =>
  provider in KEYED_SERVICES;

/** Serveurs de modèles locaux courants (API compatible OpenAI) et leur adresse par défaut. */
export const LOCAL_SERVERS = [
  {
    id: 'lmstudio',
    name: 'LM Studio',
    url: 'http://localhost:1234/v1',
    site: 'https://lmstudio.ai',
  },
  { id: 'ollama', name: 'Ollama', url: 'http://localhost:11434/v1', site: 'https://ollama.com' },
  { id: 'jan', name: 'Jan', url: 'http://localhost:1337/v1', site: 'https://jan.ai' },
  {
    id: 'llamacpp',
    name: 'llama.cpp',
    url: 'http://localhost:8080/v1',
    site: 'https://github.com/ggml-org/llama.cpp',
  },
] as const;

/** Adresse du modèle local par défaut (LM Studio). */
export const DEFAULT_LOCAL_URL: string = LOCAL_SERVERS[0].url;

/** Serveur connu dont c'est l'adresse (à la barre oblique finale près). */
export const localServerOf = (url: string) =>
  LOCAL_SERVERS.find((s) => s.url === url.trim().replace(/\/+$/, ''));

/** Points d'accès compatibles OpenAI connus, proposés comme exemples d'adresse. */
export const COMPATIBLE_EXAMPLES = [
  'https://api.mistral.ai/v1',
  'https://openrouter.ai/api/v1',
  'https://<ressource>.openai.azure.com/openai/v1',
];

/** Copilot : `auto` laisse Copilot choisir le modèle (selon l'abonnement). */
export const COPILOT_AUTO = 'auto';

/** Modèle choisi par fournisseur, à défaut du réglage (comme `default_model` côté Rust). */
export const DEFAULT_MODELS: Record<AiService, string> = {
  anthropic: KEYED_SERVICES.anthropic.models[0].id,
  openai: KEYED_SERVICES.openai.models[0].id,
  gemini: KEYED_SERVICES.gemini.models[0].id,
  copilot: COPILOT_AUTO,
  // Modèle local ou compatible : choisi parmi ceux que propose le serveur.
  local: '',
  compatible: '',
};

/** Installation de GitHub Copilot CLI (documentation de GitHub). */
export const COPILOT_INSTALL_URL =
  'https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli';

/**
 * Texte reçu sans la réflexion que certains modèles locaux écrivent en tête
 * (`<think>…</think>`, Qwen, DeepSeek…) ; tant qu'elle n'est pas finie, rien n'est affiché.
 */
export function withoutThinking(text: string): string {
  if (!/^\s*<think>/.test(text)) return text;
  const end = text.indexOf('</think>');
  return end < 0 ? '' : text.slice(end + '</think>'.length).replace(/^\s+/, '');
}
