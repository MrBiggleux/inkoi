import { describe, expect, it } from 'vitest';
import { translate, type MessageKey } from '@/i18n';
import { SHORTCUT_GROUPS, SHORTCUTS, shortcutText, type ShortcutName } from '@/lib/shortcuts';
import { en } from './en';
import { fr } from './fr';
import {
  fill,
  HELP_GROUPS,
  HELP_TOPICS,
  helpContent,
  parseInline,
  searchTopics,
  TOPIC_GROUP,
} from './index';
import { sr } from './sr';

describe('aide intégrée', () => {
  it('fournit tous les sujets dans chaque langue, avec des liens et raccourcis valides', () => {
    for (const content of [fr, en, sr]) {
      for (const id of HELP_TOPICS) {
        const topic = content.topics[id];
        expect(topic.title, id).toBeTruthy();
        expect(topic.blocks.length, id).toBeGreaterThan(0);
        // Un lien [texte](#sujet) vers un sujet inconnu resterait du texte brut.
        const texts = JSON.stringify(topic.blocks);
        for (const [, target] of texts.matchAll(/\]\(#([\w-]+)\)/g)) {
          expect(HELP_TOPICS, `${id} → ${target}`).toContain(target);
        }
        // Mêmes blocs d'une langue à l'autre (la traduction ne perd rien).
        const shape = (blocks: typeof topic.blocks) =>
          blocks.map((b) => [
            b.type,
            'items' in b ? b.items.length : 'rows' in b ? b.rows.length : 0,
          ]);
        expect(shape(topic.blocks), id).toEqual(shape(fr.topics[id].blocks));
      }
      expect(content.shortcuts.extra).toHaveLength(fr.shortcuts.extra.length);
      // Chaque texte cite les mêmes raccourcis que le français.
      const keys = (value: unknown) =>
        [...JSON.stringify(value).matchAll(/\{key:(\w+)\}/g)].map(([, name]) => name).sort();
      for (const name of keys(content)) {
        expect([...Object.keys(SHORTCUTS), 'mod'], name).toContain(name);
      }
      for (const id of HELP_TOPICS)
        expect(keys(content.topics[id]), id).toEqual(keys(fr.topics[id]));
    }
    expect(helpContent('sr')).toBe(sr);
    expect(helpContent('en')).toBe(en);
    // Le sommaire suit les groupes : l'ordre des sujets est celui des boutons « suivant ».
    const order = HELP_TOPICS.map((id) => HELP_GROUPS.indexOf(TOPIC_GROUP[id]));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('a un libellé traduit et un groupe pour chaque raccourci nommé', () => {
    for (const language of ['fr', 'en', 'sr'])
      for (const name of Object.keys(SHORTCUTS) as ShortcutName[]) {
        const key = `shortcuts.names.${name}` as MessageKey;
        expect(translate(language, key), `${language} ${name}`).not.toBe(key);
      }
    expect(SHORTCUT_GROUPS.flatMap((g) => g.names)).toContain('help');
    const t = (key: MessageKey) => translate('fr', key);
    expect(shortcutText('help', t, false)).toBe('F1');
    expect(shortcutText('help', t, true)).toBe('⌘⇧?');
  });

  it('remplace les raccourcis, pas les autres accolades', () => {
    const keys = (name: string) => ({ palette: 'Ctrl+K', mod: 'Ctrl' })[name];
    expect(fill('{key:palette} puis {key:mod} + clic', keys)).toBe('Ctrl+K puis Ctrl + clic');
    expect(fill('{key:inconnu} {version}', keys)).toBe('{key:inconnu} {version}');
  });

  it('cherche sans tenir compte des accents ni de la casse, titres en tête', () => {
    expect(searchTopics(fr, '')).toEqual([...HELP_TOPICS]);
    expect(searchTopics(fr, 'CORBEILLE')[0]).toBe('pages');
    expect(searchTopics(fr, 'reglages')).not.toEqual([]);
    expect(searchTopics(fr, 'diagramme')[0]).toBe('diagrams');
    expect(searchTopics(fr, 'zscaler')).toContain('connectors');
    expect(searchTopics(en, 'spreadsheet')[0]).toBe('spreadsheet');
    expect(searchTopics(sr, 'sinhronizacija')[0]).toBe('sync');
    expect(searchTopics(fr, 'zzz introuvable')).toEqual([]);
    // Règle commune du repli (#520) : « œ » sans sa ligature, un mot composé sans son tiret.
    expect(searchTopics(fr, 'noeud')).not.toEqual([]);
    expect(searchTopics(fr, 'noeud')).toEqual(searchTopics(fr, 'nœud'));
    expect(searchTopics(fr, 'glisser deposer')).not.toEqual([]);
    expect(searchTopics(fr, 'glisser deposer')).toEqual(searchTopics(fr, 'glisser-déposer'));
  });

  it('met en forme le code, le gras et les liens', () => {
    expect(parseInline('Voir **la corbeille** `/` et [les pages](#pages).')).toEqual([
      { kind: 'text', text: 'Voir ' },
      { kind: 'bold', text: 'la corbeille' },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: '/' },
      { kind: 'text', text: ' et ' },
      { kind: 'link', text: 'les pages', topic: 'pages' },
      { kind: 'text', text: '.' },
    ]);
    expect(parseInline('[inconnu](#nulle-part)')).toEqual([
      { kind: 'text', text: '[inconnu](#nulle-part)' },
    ]);
  });
});
