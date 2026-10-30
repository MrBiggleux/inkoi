// Miroir de `src-tauri/src/ai.rs` et du crate `bestiaire-ai`.

/** Fournisseurs, dans l'ordre des réglages (comme Gitsune). */
export type AiService = 'anthropic' | 'openai' | 'gemini' | 'copilot' | 'local' | 'compatible';

/** Fournisseurs à clé d'API dont on propose les modèles. */
export type AiKeyedService = 'anthropic' | 'openai' | 'gemini';

/**
 * Réglage `ai.provider` (`null` : IA désactivée). Dans l'application, la clé n'est jamais
 * renvoyée : `hasKey` dit si le trousseau en a une pour ce fournisseur. Envoyer `apiKey`
 * l'enregistre (vide : l'efface) ; l'omettre garde celle du trousseau.
 */
export interface AiConfig {
  provider: AiService;
  model?: string | null;
  /** Adresse d'un modèle local ou d'un point d'accès compatible OpenAI. */
  endpoint?: string | null;
  apiKey?: string | null;
  hasKey?: boolean;
}

/** Demande : consigne, texte choisi par l'utilisateur, longueur et effort. */
export interface AiRequest {
  system?: string;
  prompt: string;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
}

/** Réponse complète, et si l'utilisateur l'a interrompue (le début est gardé). */
export interface AiText {
  text: string;
  cancelled: boolean;
}

/** Clés présentes au trousseau, par fournisseur (jamais les clés elles-mêmes). */
export interface AiStatus {
  anthropicKey: boolean;
  openaiKey: boolean;
  geminiKey: boolean;
  compatibleKey: boolean;
}

/** GitHub Copilot CLI : installée ou non, sa version et d'où vient sa connexion. */
export interface CopilotStatus {
  installed: boolean;
  version?: string | null;
  auth?: { source: 'env' | 'login' | 'gh'; login?: string | null; detail?: string | null } | null;
}

export const AI_PROVIDER_KEY = 'ai.provider';
