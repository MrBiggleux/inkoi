import { describe, expect, it } from 'vitest';
import { createI18n, systemLanguage, type Widen } from './index';
import { describeEngineError } from './errors';

const ref = {
  hello: 'Bonjour {name}',
  files: { one: '{count} fichier', other: '{count} fichiers' },
  errors: {
    boom: 'Boum : {subject}',
    unknown: 'Inconnue ({subject})',
    withDetail: '{message} — {detail}',
  },
};
const en: Widen<typeof ref> = {
  hello: 'Hello {name}',
  files: { one: '{count} file', other: '{count} files' },
  errors: {
    boom: 'Boom: {subject}',
    unknown: 'Unknown ({subject})',
    withDetail: '{message} — {detail}',
  },
};
const Flag = () => null;
let current = 'fr';
const i18n = createI18n({
  reference: ref,
  languages: [
    { code: 'fr', name: 'Français', locale: 'fr-FR', flag: Flag, messages: ref },
    { code: 'en', name: 'English', locale: 'en-GB', flag: Flag, messages: en },
  ],
  getLanguage: () => current,
  useLanguage: () => current,
});

describe('moteur i18n de la suite', () => {
  it('variables, pluriels et repli sur la référence', () => {
    expect(i18n.translate('fr', 'hello', { name: 'Léa' })).toBe('Bonjour Léa');
    expect(i18n.translate('en', 'files', { count: 2 })).toBe('2 files');
    // Langue inconnue : la première de la liste.
    expect(i18n.translate('de', 'files', { count: 1 })).toBe('1 fichier');
    current = 'en';
    expect(i18n.t('hello', { name: 'Ann' })).toBe('Hello Ann');
    expect(i18n.currentLocale()).toBe('en-GB');
    current = 'fr';
  });

  it('erreurs du moteur : texte connu, inconnu, avec détail', () => {
    const t = (key: string, params?: Record<string, string>) =>
      i18n.translate('fr', key as 'hello', params);
    expect(describeEngineError({ code: 'boom', subject: 'x' }, t)).toBe('Boum : x');
    expect(describeEngineError({ code: 'zut', detail: 'd' }, t)).toBe('Inconnue (zut) — d');
    expect(describeEngineError('texte', t)).toBe('texte');
  });

  it('langue du système parmi celles disponibles', () => {
    expect(systemLanguage(['fr', 'en', 'sr'], 'en')).toBe(
      navigator.language.toLowerCase().startsWith('fr')
        ? 'fr'
        : navigator.language.toLowerCase().startsWith('sr')
          ? 'sr'
          : 'en',
    );
    expect(systemLanguage(['xx'] as const, 'xx')).toBe('xx');
  });
});
