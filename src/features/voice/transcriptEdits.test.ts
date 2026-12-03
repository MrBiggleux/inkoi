import { describe, expect, it } from 'vitest';
import { applyEdits, phrasesOf } from './transcriptEdits';

const phrase = (start: number, text: string) => ({ start, end: start + 900, text });
const all = [phrase(0, 'Un'), phrase(1000, 'Deux'), phrase(2000, 'Trois')];
const none = new Map();
const keys = phrasesOf(all, none).map((p) => p.key);
const edit = (i: number, text: string) => new Map([[keys[i], { segment: all[i], text }]]);
const texts = (segments: { text: string }[]) => segments.map((s) => s.text);

describe('corrections d’une transcription', () => {
  it('rien de changé : les mêmes phrases, sans copie (aucune écriture)', () => {
    expect(applyEdits(all, none, edit(1, ' Deux\n'), true).segments).toBe(all);
  });

  it('vidée : gardée tant que l’on n’a pas fini, puis retirée, et rendue si on la retape', () => {
    expect(applyEdits(all, none, edit(1, ' '), false).segments).toBe(all);
    const { segments, removed } = applyEdits(all, none, edit(1, ' '), true);
    expect(texts(segments)).toEqual(['Un', 'Trois']);
    // Son champ reste à sa place, avec la même clé.
    expect(phrasesOf(segments, removed).map((p) => p.key)).toEqual(keys);
    const back = applyEdits(segments, removed, edit(1, 'Dos'), true);
    expect(texts(back.segments)).toEqual(['Un', 'Dos', 'Trois']);
    expect(back.removed.size).toBe(0);
  });

  it('retirée ailleurs pendant sa correction : le texte tapé revient à sa place', () => {
    const { segments } = applyEdits([all[0], all[2]], none, edit(1, 'Dos'), false);
    expect(texts(segments)).toEqual(['Un', 'Dos', 'Trois']);
  });

  it('une transcription garde au moins une phrase', () => {
    expect(applyEdits([all[0]], none, edit(0, ''), true).segments).toEqual([all[0]]);
    const emptied = new Map(all.map((segment, i) => [keys[i], { segment, text: '' }]));
    const { segments, removed } = applyEdits(all, none, emptied, true);
    expect(texts(segments)).toEqual(['Trois']);
    // Les autres gardent leur champ jusqu'à la fin.
    expect(phrasesOf(segments, removed).map((p) => p.key)).toEqual(keys);
  });

  it('deux phrases au même instant ont chacune leur clé', () => {
    expect(new Set(phrasesOf([all[0], all[0]], none).map((p) => p.key)).size).toBe(2);
  });
});
