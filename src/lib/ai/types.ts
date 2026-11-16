// Contrat de l'IA : types de la couche IA du kit du Bestiaire (`@bestiaire/ai`, miroir du crate
// `bestiaire-ai`) et ceux propres à Notylus (réglage, demande), miroir de `src-tauri/src/ai.rs`.
// Types seulement : les moteurs (`tauri.ts`, `demo.ts`) l'importent (`scripts/check-bundle.mjs`).
import type { AiProvider } from '@bestiaire/ai';

export type {
  AiKeyedService,
  AiText,
  CopilotStatus,
  DeviceCode,
  KnownModel,
  ModelTier,
} from '@bestiaire/ai';

/** Fournisseurs, dans l'ordre des réglages (`AiProvider` du kit). */
export type AiService = AiProvider;

/** Clés présentes au trousseau, par fournisseur (jamais les clés elles-mêmes). */
export type { AiKeyStatus as AiStatus } from '@bestiaire/ai';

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

/**
 * Demande : consigne, texte choisi par l'utilisateur, longueur et effort. Forme courte de
 * Notylus (une consigne, un message), envoyée par `ai_complete` comme `Prompt` du kit.
 */
export interface AiRequest {
  system?: string;
  prompt: string;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
}

export const AI_PROVIDER_KEY = 'ai.provider';
