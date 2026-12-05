import { describe, expect, it } from 'vitest';
import { LANGUAGES, translate } from '@/i18n';
import type { Translate } from '@/i18n';
import {
  comboOf,
  matchesQuery,
  matchesShortcut,
  SHORTCUT_GROUPS,
  SHORTCUTS,
  shortcutText,
  type KeyInput,
  type ShortcutName,
} from './shortcuts';

const t = ((key, params) => translate('fr', key, params)) as Translate;
const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('raccourcis nommés (#73)', () => {
  it('Ctrl+Maj+Z rétablit, et n’annule plus', () => {
    const ctrlShiftZ = key('Z', { ctrlKey: true, shiftKey: true });
    expect(matchesShortcut(ctrlShiftZ, 'undo', false)).toBe(false);
    expect(matchesShortcut(ctrlShiftZ, 'redo', false)).toBe(true);
    expect(matchesShortcut(key('z', { ctrlKey: true }), 'undo', false)).toBe(true);
    expect(matchesShortcut(key('y', { ctrlKey: true }), 'redo', false)).toBe(true);
    // macOS : ⌘⇧Z rétablit, ⌘Z annule.
    const cmdShiftZ = key('z', { metaKey: true, shiftKey: true });
    expect(matchesShortcut(cmdShiftZ, 'redo', true)).toBe(true);
    expect(matchesShortcut(cmdShiftZ, 'undo', true)).toBe(false);
  });

  it('modificateurs exacts, Maj libre pour « + »', () => {
    expect(matchesShortcut(key('k', { ctrlKey: true }), 'palette', false)).toBe(true);
    expect(matchesShortcut(key('k', { ctrlKey: true, altKey: true }), 'palette', false)).toBe(
      false,
    );
    expect(matchesShortcut(key('k'), 'palette', false)).toBe(false);
    expect(matchesShortcut(key('=', { ctrlKey: true }), 'uiLarger', false)).toBe(true);
    expect(matchesShortcut(key('+', { ctrlKey: true, shiftKey: true }), 'uiLarger', false)).toBe(
      true,
    );
    expect(matchesShortcut(key('F2'), 'rename', false)).toBe(true);
  });

  it('affichés selon le système, sens inverse après « / »', () => {
    expect(shortcutText('palette', t, false)).toBe('Ctrl+K');
    expect(shortcutText('palette', t, true)).toBe('⌘K');
    expect(shortcutText('redo', t, false)).toBe('Ctrl+Y');
    expect(shortcutText('redo', t, true)).toBe('⌘⇧Z');
    expect(shortcutText('submit', t, false)).toBe('Ctrl+Entrée');
    expect(shortcutText('movePage', t, false)).toBe('Alt+↑ / Alt+↓');
    expect(shortcutText('openLink', t, true)).toBe('⌘clic');
  });

  it('filtre par action ou par touche, sans casse ni accents', () => {
    const keys = ['Ctrl', 'B'];
    expect(matchesQuery('', 'Gras', keys)).toBe(true);
    expect(matchesQuery('GRAS', 'Gras', keys)).toBe(true);
    expect(matchesQuery('ctrl b', 'Gras', keys)).toBe(true);
    expect(matchesQuery('ctrl+b', 'Gras', keys)).toBe(true);
    expect(matchesQuery('⌘B', 'Gras', ['⌘', 'B'])).toBe(true);
    expect(matchesQuery('detail tache', 'Détails de la tâche', [])).toBe(true);
    // Règle commune du repli (#520) : apostrophes, tirets et lettres doubles.
    expect(matchesQuery('l element', 'Renommer l’élément', [])).toBe(true);
    expect(matchesQuery('presse papiers', 'Coller le presse-papiers', [])).toBe(true);
    expect(matchesQuery('oeil', 'Afficher l’œil', [])).toBe(true);
    expect(matchesQuery('italique', 'Gras', keys)).toBe(false);
  });

  it('exposant, indice, casse, effacer et espace insécable ne prennent la touche de personne', () => {
    const ours = ['superscript', 'subscript', 'clearFormatting', 'changeCase', 'nbsp'] as const;
    // Une même touche avec ou sans Maj compte pour une : sur AZERTY, « . » se tape avec Maj (il
    // arrive comme ⌘/Ctrl + Maj + « . »), sur QWERTZ « ; » aussi. D'où des lettres ou des touches
    // nommées, jamais une ponctuation.
    const sameKey = (a: ShortcutName, b: ShortcutName, mac: boolean) => {
      const x = comboOf(a, mac);
      const y = comboOf(b, mac);
      return (
        !!x.mod === !!y.mod && !!x.alt === !!y.alt && x.key.toLowerCase() === y.key.toLowerCase()
      );
    };
    for (const name of ours) {
      for (const mac of [false, true]) {
        expect(comboOf(name, mac).key, name).toMatch(/^([A-Z]|Space|F\d+)$/);
        for (const other of Object.keys(SHORTCUTS) as ShortcutName[])
          if (other !== name) expect(sameKey(name, other, mac), `${name} / ${other}`).toBe(false);
      }
    }
    // ⌘/Ctrl + « , » (Réglages) reste à l'application.
    expect(matchesShortcut(key(',', { ctrlKey: true }), 'settings', false)).toBe(true);
    expect(matchesShortcut(key('A', { metaKey: true, shiftKey: true }), 'superscript', true)).toBe(
      true,
    );
    expect(matchesShortcut(key('n', { ctrlKey: true, shiftKey: true }), 'subscript', false)).toBe(
      true,
    );
    expect(matchesShortcut(key(' ', { ctrlKey: true, shiftKey: true }), 'nbsp', false)).toBe(true);
    expect(
      matchesShortcut(key('M', { ctrlKey: true, shiftKey: true }), 'clearFormatting', false),
    ).toBe(true);
    expect(shortcutText('superscript', t, true)).toBe('⌘⇧A');
    expect(shortcutText('subscript', t, false)).toBe('Ctrl+Maj+N');
    expect(shortcutText('clearFormatting', t, true)).toBe('⌘⇧M');
    expect(shortcutText('nbsp', t, true)).toBe('⌘⇧␣');
  });

  it('chaque raccourci est listé une fois, avec un libellé dans chaque langue', () => {
    const listed = SHORTCUT_GROUPS.flatMap((g) => g.names);
    expect([...listed].sort()).toEqual(Object.keys(SHORTCUTS).sort());
    for (const language of LANGUAGES)
      for (const name of listed as ShortcutName[])
        expect(translate(language.code, `shortcuts.names.${name}`)).not.toBe(
          `shortcuts.names.${name}`,
        );
  });

  it('aucune touche de commande écrite en dur dans les textes traduits', () => {
    const strings = (node: unknown, path = ''): [string, string][] =>
      typeof node === 'string'
        ? [[path, node]]
        : Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
            strings(v, path ? `${path}.${k}` : k),
          );
    for (const language of LANGUAGES) {
      const fautifs = strings(language.messages)
        // Noms des touches : la seule place où « Ctrl » s'écrit.
        .filter(([path]) => !path.startsWith('common.keys.') && !path.startsWith('shortcuts.hint'))
        .filter(([, text]) => /\bCtrl\b|⌘|\bCmd\b/.test(text))
        .map(([path, text]) => `${language.code} ${path}: ${text}`);
      expect(fautifs).toEqual([]);
    }
  });
});
