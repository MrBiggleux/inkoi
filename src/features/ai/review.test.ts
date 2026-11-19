import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { batchSegments, parseReview, reviewSegments, type ReviewSegment } from './review';
import { AiReview, currentAnchors, reviewKey, reviewState } from './reviewPlugin';

const doc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'une fote dans la frase, une fote.' }] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'fote()' }] },
    { type: 'paragraph' },
    { type: 'paragraph', content: [{ type: 'text', text: 'Rien à dire.' }] },
  ],
};
const editor = () =>
  new Editor({ extensions: [...documentExtensions('page'), AiReview], content: doc as never });
let n = 0;
const id = () => `p${++n}`;

describe('relecture : blocs envoyés', () => {
  it('prend les blocs de texte non vides, sans le code', () => {
    const e = editor();
    const segments = reviewSegments(e.state.doc);
    expect(segments.map((s) => s.text)).toEqual([
      'une fote dans la frase, une fote.',
      'Rien à dire.',
    ]);
    for (const s of segments)
      expect(e.state.doc.textBetween(s.from, s.from + s.text.length)).toBe(s.text);
    e.destroy();
  });

  it('découpe en demandes de taille bornée', () => {
    const seg = (i: number, size: number): ReviewSegment => ({
      i,
      from: 0,
      text: 'x'.repeat(size),
    });
    const batches = batchSegments([seg(0, 40), seg(1, 40), seg(2, 90), seg(3, 10)], 100);
    expect(batches.map((b) => b.map((s) => s.i))).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });
});

describe('relecture : réponse du modèle', () => {
  const segments: ReviewSegment[] = [{ i: 0, from: 1, text: 'une fote dans la frase, une fote.' }];

  it('retrouve chaque extrait, même entouré de texte ou de ```', () => {
    const answer =
      'Voici :\n```json\n[{"i":0,"find":"fote","replace":"faute","reason":"orthographe"},' +
      '{"i":0,"find":"fote","replace":"faute"},{"i":0,"find":"frase","replace":"phrase"}]\n```';
    const found = parseReview(answer, segments, id);
    expect(found.map((p) => [p.from, p.to, p.replacement])).toEqual([
      [5, 9, 'faute'],
      [18, 23, 'phrase'],
      [29, 33, 'faute'],
    ]);
    expect(found[0].reason).toBe('orthographe');
  });

  it('écarte les propositions invalides', () => {
    const answer = JSON.stringify([
      { i: 3, find: 'fote', replace: 'faute' },
      { i: 0, find: 'absent', replace: 'x' },
      { i: 0, find: 'dans', replace: 'dans' },
      { i: 0, find: 'fote dans', replace: 'faute dans' },
      { i: 0, find: 'fote', replace: 'faute' },
    ]);
    expect(parseReview(answer, segments, id).map((p) => p.original)).toEqual(['fote dans', 'fote']);
    expect(parseReview('pas de JSON', segments, id)).toEqual([]);
  });
});

describe('relecture : propositions dans la page', () => {
  it('suivent le texte, disparaissent si l’extrait change, s’acceptent en une transaction', () => {
    const e = editor();
    const segments = reviewSegments(e.state.doc);
    e.view.dispatch(e.state.tr.setMeta(reviewKey, { type: 'start', anchors: segments }));
    const live = currentAnchors(e.state);
    const proposals = parseReview(
      JSON.stringify([
        { i: 0, find: 'fote', replace: 'faute' },
        { i: 0, find: 'frase', replace: 'phrase' },
      ]),
      live,
      id,
    );
    e.view.dispatch(e.state.tr.setMeta(reviewKey, { type: 'add', proposals }));
    expect(reviewState(e.state).proposals).toHaveLength(2);

    // Texte ajouté avant : les propositions suivent.
    e.view.dispatch(e.state.tr.insertText('Note : ', 1));
    const [first] = reviewState(e.state).proposals;
    expect(e.state.doc.textBetween(first.from, first.to)).toBe('fote');

    // L'extrait « frase » modifié : sa proposition disparaît.
    const second = reviewState(e.state).proposals[1];
    e.view.dispatch(e.state.tr.insertText('p', second.from + 1, second.from + 2));
    expect(reviewState(e.state).proposals.map((p) => p.original)).toEqual(['fote']);

    // Accepter : le texte change, la proposition part.
    const p = reviewState(e.state).proposals[0];
    e.view.dispatch(
      e.state.tr
        .insertText(p.replacement, p.from, p.to)
        .setMeta(reviewKey, { type: 'remove', ids: [p.id] }),
    );
    expect(e.state.doc.firstChild?.textContent).toBe('Note : une faute dans la fpase, une fote.');
    expect(reviewState(e.state).proposals).toEqual([]);
    e.destroy();
  });
});
