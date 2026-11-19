import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { cleanAnswer, languageName, tasksFromAnswer } from '@/lib/ai';
import { answerBlocks, applyRuns, pageRuns, roundTrips } from './pageAi';

const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks && { marks }) });
const para = (...content: unknown[]) => ({ type: 'paragraph', content });

const editor = () =>
  new Editor({
    extensions: documentExtensions('page'),
    content: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Réunion')] },
        para(text('Un point '), text('important', [{ type: 'bold' }])),
        { type: 'codeBlock', content: [text('npm test')] },
        para(text('rouge', [{ type: 'textStyle', attrs: { color: '#c00' } }])),
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [para(text('Relire le compte rendu'))],
            },
          ],
        },
        { type: 'paragraph' },
      ],
    } as never,
  });

describe('IA sur la page : morceaux envoyés', () => {
  it('n’envoie que les blocs rendus à l’identique par le Markdown', () => {
    const e = editor();
    const kinds = (i: number) => roundTrips(e, e.state.doc.child(i));
    expect([0, 1, 2, 3, 4].map(kinds)).toEqual([true, true, false, false, true]);
    const { runs, kept } = pageRuns(e);
    // Le code coupe la suite sans compter ; le texte en couleur est gardé tel quel.
    expect(kept).toBe(1);
    expect(runs.map((r) => r.markdown)).toEqual([
      '## Réunion\n\nUn point **important**',
      '- [ ] Relire le compte rendu',
    ]);
    e.destroy();
  });

  it('découpe un long morceau', () => {
    const e = editor();
    expect(pageRuns(e, 12).runs.map((r) => r.markdown)).toEqual([
      '## Réunion',
      'Un point **important**',
      '- [ ] Relire le compte rendu',
    ]);
    e.destroy();
  });

  it('remplace les morceaux en une transaction, sans toucher au reste', () => {
    const e = editor();
    const { runs } = pageRuns(e);
    const done = applyRuns(e, [
      {
        run: runs[0],
        blocks: answerBlocks(e, '```markdown\n## Meeting\n\nAn **important** point\n```'),
      },
      { run: runs[1], blocks: answerBlocks(e, '') },
    ]);
    expect(done).toBe(1);
    const doc = e.state.doc;
    expect(doc.child(0).textContent).toBe('Meeting');
    expect(
      doc
        .child(1)
        .child(1)
        .marks.map((m) => m.type.name),
    ).toEqual(['bold']);
    expect(doc.child(2).type.name).toBe('codeBlock');
    expect(doc.child(3).textContent).toBe('rouge');
    expect(doc.child(4).textContent).toBe('Relire le compte rendu');
    e.destroy();
  });
});

describe('IA : lecture des réponses', () => {
  it('retire le raisonnement et le bloc de code autour', () => {
    expect(cleanAnswer('```md\n- a\n- b\n```')).toBe('- a\n- b');
    expect(cleanAnswer('  texte  ')).toBe('texte');
  });

  it('lit les tâches extraites', () => {
    expect(
      tasksFromAnswer(
        '## Actions\n- [ ] Appeler Léa\n- [x] Envoyer le devis\n2. Appeler Léa\n\nRelire',
      ),
    ).toEqual(['Appeler Léa', 'Envoyer le devis', 'Relire']);
  });

  it('nomme les langues sans texte en dur', () => {
    expect(languageName('en', 'fr')).toBe('Anglais');
    expect(languageName('de', 'en')).toBe('German');
  });
});
