import { describeEngineError, isEngineError } from '@/bestiaire/i18n/errors';
import { t, type MessageKey } from './index';

/**
 * Message lisible, dans la langue courante, pour une erreur du moteur (`{ code, subject?,
 * detail? }`, `src-tauri/src/error.rs`) ou de JavaScript. Textes : `locales/*\/errors.ts`.
 */
export function describeError(error: unknown): string {
  // Sans sujet, la variante courte quand elle existe (« Erreur réseau » plutôt que « … () »).
  if (isEngineError(error) && !error.subject) {
    const bare = `errorsBare.${error.code}` as MessageKey;
    const text = t(bare);
    if (text !== bare)
      return error.detail ? t('errors.withDetail', { message: text, detail: error.detail }) : text;
  }
  return describeEngineError(error, (key, params) => t(key as MessageKey, params));
}
