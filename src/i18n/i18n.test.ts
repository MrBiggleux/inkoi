import { afterEach, describe, expect, it } from 'vitest';
import { BackendError } from '@/lib/backend/errors';
import { formatSize } from '@/lib/attachments';
import { relativeTime } from '@/lib/time';
import { useLanguageStore } from '@/store/language';
import { formatPrice, knownModels, providerName, tierName } from '@/lib/ai';
import { currentLocale, describeError, LANGUAGES, t, translate } from './index';
import { fr } from './locales/fr';

/** Toutes les clés d'un objet de traductions (feuilles : textes et pluriels). */
function keys(node: unknown, prefix = ''): string[] {
  if (typeof node === 'string') return [prefix];
  const record = node as Record<string, unknown>;
  if ('one' in record && 'other' in record) return [prefix];
  return Object.entries(record).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

const leaf = (messages: unknown, key: string) =>
  key.split('.').reduce<unknown>((n, k) => (n as Record<string, unknown>)[k], messages);
const text = (value: unknown) =>
  typeof value === 'string' ? value : (value as { other: string }).other;

afterEach(() => useLanguageStore.setState({ language: 'fr' }));

describe('i18n', () => {
  it('chaque langue fournit toutes les clés du français', () => {
    const reference = keys(fr).sort();
    for (const language of LANGUAGES)
      expect(keys(language.messages).sort(), language.code).toEqual(reference);
  });

  it('chaque langue garde les mêmes variables {nom}', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const key of keys(fr))
      for (const language of LANGUAGES)
        expect(vars(text(leaf(language.messages, key))), `${language.code} : ${key}`).toBe(
          vars(text(leaf(fr, key))),
        );
  });

  it('pluriels selon la langue (few en serbe)', () => {
    expect(translate('fr', 'common.pages', { count: 1 })).toBe('1 page');
    expect(translate('fr', 'common.pages', { count: 3 })).toBe('3 pages');
    expect(translate('en', 'common.attachments', { count: 1 })).toBe('1 attachment');
    expect(translate('sr', 'common.pages', { count: 1 })).toBe('1 stranica');
    expect(translate('sr', 'common.pages', { count: 3 })).toBe('3 stranice');
    expect(translate('sr', 'common.pages', { count: 7 })).toBe('7 stranica');
    expect(translate('sr', 'common.pages', { count: 21 })).toBe('21 stranica');
  });

  it('nombres localisés dans les variables', () => {
    expect(translate('fr', 'common.pages', { count: 1200 })).toBe('1 200 pages');
    expect(translate('en', 'common.pages', { count: 1200 })).toBe('1,200 pages');
  });

  it('erreurs du moteur dans la langue courante, avec sujet, détail ou variante courte', () => {
    expect(describeError(new BackendError('connectorDisabled', 'Jira'))).toBe(
      "Le connecteur « Jira » n'est pas activé",
    );
    expect(describeError({ code: 'network' })).toBe('Erreur réseau');
    expect(describeError({ code: 'network', subject: 'dns' })).toBe('Erreur réseau (dns)');
    expect(describeError({ code: 'io', detail: 'disque plein' })).toBe(
      'Lecture ou écriture du fichier impossible : disque plein',
    );
    expect(describeError({ code: 'inconnu' })).toBe('Erreur inattendue (inconnu)');
    expect(describeError(new Error('brut'))).toBe('brut');

    useLanguageStore.setState({ language: 'en' });
    expect(describeError({ code: 'pageNotFound' })).toBe('Page not found');
    useLanguageStore.setState({ language: 'sr' });
    expect(describeError({ code: 'timeout' })).toBe('Vreme je isteklo');
  });

  it('erreurs de la couche IA du kit : codes traduits, modèle local et compatible nommés', () => {
    // Identifiants sans marque (`Provider::label` du kit) : traduits.
    expect(describeError({ code: 'aiKeyMissing', subject: 'compatible' })).toBe(
      'Aucune clé enregistrée pour Compatible OpenAI',
    );
    expect(describeError({ code: 'aiKeyMissing', subject: 'Claude' })).toBe(
      'Aucune clé enregistrée pour Claude',
    );
    // Hors IA, le sujet reste tel quel.
    expect(describeError({ code: 'connectorNotFound', subject: 'local' })).toBe(
      'Connecteur inconnu : local',
    );
    expect(describeError({ code: 'aiDisabled' })).toBe(
      "Les aides IA sont désactivées sur ce poste par l'administrateur",
    );
    useLanguageStore.setState({ language: 'en' });
    expect(describeError({ code: 'aiServerUnreachable', subject: 'local' })).toBe(
      'Server unreachable (Local model): is it running?',
    );
    expect(describeError({ code: 'aiApi' })).toBe('AI service error');
  });

  it('noms des fournisseurs et des gammes, prix dans la langue de l’interface', () => {
    expect(providerName('anthropic', t)).toBe('Claude');
    expect(providerName('local', t)).toBe('Modèle local');
    expect(tierName('fast', t)).toBe('Rapide et économique');
    const haiku = knownModels('anthropic')[0];
    expect(formatPrice(haiku, currentLocale()).replace(/\s/g, ' ')).toBe('0,10 $ / 0,50 $');
    useLanguageStore.setState({ language: 'sr' });
    expect(providerName('compatible', t)).toBe('Kompatibilno sa OpenAI');
    expect(tierName('capable', t)).toBe('Najsposobniji');
    useLanguageStore.setState({ language: 'en' });
    expect(formatPrice(haiku, currentLocale())).toBe('$0.10 / $0.50');
  });

  it('dates, tailles et durées relatives suivent la langue', () => {
    const now = Date.parse('2026-10-30T12:00:00Z');
    const fiveMinutesAgo = new Date(now - 5 * 60_000).toISOString();
    expect(formatSize(2.4 * 1024 * 1024)).toBe('2,4 Mo');
    expect(relativeTime(fiveMinutesAgo, now)).toBe('il y a 5 minutes');
    expect(relativeTime(new Date(now).toISOString(), now)).toBe("à l'instant");
    useLanguageStore.setState({ language: 'en' });
    expect(formatSize(2.4 * 1024 * 1024)).toBe('2.4 MB');
    expect(relativeTime(fiveMinutesAgo, now)).toBe('5 minutes ago');
    expect(t('common.justNow')).toBe('just now');
  });

  it('une clé inconnue ne compile pas', () => {
    // @ts-expect-error clé absente du français : refusée par TypeScript.
    expect(t('settings.inconnue')).toBe('settings.inconnue');
  });
});
