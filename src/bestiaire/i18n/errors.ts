// Repris de Gitsune `src/i18n/errors.ts` (ae2c599) ; écart : la fonction de traduction est
// passée en paramètre, avec des clés quelconques (le moteur ne connaît pas les textes).

/** Erreur structurée renvoyée par le moteur : `{ code, subject?, detail? }`. */
export interface EngineError {
  code: string;
  subject?: string;
  detail?: string;
}

export const isEngineError = (error: unknown): error is EngineError =>
  typeof error === 'object' && error !== null && typeof (error as EngineError).code === 'string';

/**
 * Message lisible dans la langue courante, pour une erreur du moteur ou de JavaScript. Les
 * textes sont `errors.<code>` (variable `{subject}`), `errors.unknown` et `errors.withDetail`
 * (`{message}`, `{detail}`).
 */
export function describeEngineError(
  error: unknown,
  t: (key: string, params?: Record<string, string>) => string,
): string {
  if (isEngineError(error)) {
    const key = `errors.${error.code}`;
    const message = t(key, { subject: error.subject ?? '' });
    const text = message !== key ? message : t('errors.unknown', { subject: error.code });
    if (!error.detail || error.detail === text) return text;
    return t('errors.withDetail', { message: text, detail: error.detail });
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
