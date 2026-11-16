import { describeEngineError, isEngineError } from '@/bestiaire/i18n/errors';
import { t, type MessageKey } from './index';

/**
 * Message lisible, dans la langue courante, pour une erreur du moteur (`{ code, subject?,
 * detail? }`, `src-tauri/src/error.rs`) ou de JavaScript. Textes : `locales/*\/errors.ts`.
 */
export function describeError(error: unknown): string {
  error = withProviderName(error);
  // Sans sujet, la variante courte quand elle existe (« Erreur réseau » plutôt que « … () »).
  if (isEngineError(error) && !error.subject) {
    const bare = `errorsBare.${error.code}` as MessageKey;
    const text = t(bare);
    if (text !== bare)
      return error.detail ? t('errors.withDetail', { message: text, detail: error.detail }) : text;
  }
  return describeEngineError(error, (key, params) => t(key as MessageKey, params));
}

/**
 * Sujets que la couche IA du kit (`bestiaire-ai`) laisse à traduire : le modèle local et le point
 * d'accès compatible n'ont pas de nom de marque (`Provider::label`), seulement leur identifiant.
 */
const AI_SUBJECTS = {
  local: 'settings.ai.providers.local',
  compatible: 'settings.ai.providers.compatible',
} as const satisfies Record<string, MessageKey>;

function withProviderName(error: unknown): unknown {
  if (!isEngineError(error) || !error.code.startsWith('ai') || !error.subject) return error;
  const key = AI_SUBJECTS[error.subject as keyof typeof AI_SUBJECTS];
  return key ? { ...error, subject: t(key) } : error;
}
