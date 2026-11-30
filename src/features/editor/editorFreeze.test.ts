import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { freezeEnd, freezePage, holdSave, isFrozen, rewritesOf, trackEditor } from './editorFreeze';

// Chaque éditeur est détruit après son test (minuteur de l'observateur DOM de ProseMirror).
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));
const editor = (editable = true) => {
  const created = new Editor({ extensions: [StarterKit], editable });
  editors.push(created);
  return created;
};

describe('gel des éditeurs d’une page', () => {
  it('ne gèle que les éditeurs de la page, et leur rend la saisie', () => {
    const [mine, other] = [editor(), editor()];
    const untrack = [trackEditor('a', mine), trackEditor('b', other)];
    const frozen = freezePage('a');
    expect([mine.isEditable, other.isEditable]).toEqual([false, true]);
    frozen.thaw();
    expect(mine.isEditable).toBe(true);
    untrack.forEach((stop) => stop());
  });

  it('laisse en lecture seule un éditeur qui l’était déjà', () => {
    const readOnly = editor(false);
    const untrack = trackEditor('a', readOnly);
    freezePage('a').thaw();
    expect(readOnly.isEditable).toBe(false);
    untrack();
  });

  it('n’a plus rien à geler une fois l’éditeur retiré', () => {
    const closed = editor();
    trackEditor('a', closed)();
    freezePage('a').thaw();
    expect(closed.isEditable).toBe(true);
  });

  it('page réécrite : la fiche relue reprend la saisie, le document attend son remplaçant', async () => {
    const [sheet, doc, broken] = [editor(), editor(), editor()];
    let reloaded = 0;
    const untrack = [
      trackEditor('a', sheet, { reload: async () => void reloaded++ }),
      trackEditor('a', doc, { replaced: true }),
      // Relecture en échec : la fiche reste en lecture seule plutôt que d'écrire l'ancien contenu.
      trackEditor('a', broken, { reload: () => Promise.reject(new Error('illisible')) }),
    ];
    const frozen = freezePage('a');
    expect(await frozen.rewritten()).toBe(false);
    expect(reloaded).toBe(1);
    expect([sheet.isEditable, doc.isEditable, broken.isEditable]).toEqual([true, false, false]);
    untrack.forEach((stop) => stop());
  });
});

describe('garde à l’enregistrement', () => {
  it('hors gel, rien n’est retenu', () => {
    expect(holdSave('libre', () => expect.unreachable())).toBe(false);
  });

  it('retient l’enregistrement jusqu’à la fin du gel, et lui dit si la page a été réécrite', async () => {
    const outcomes: string[] = [];
    const first = freezePage('p');
    expect(holdSave('p', (outcome) => outcomes.push(outcome))).toBe(true);
    expect(holdSave('p', (outcome) => outcomes.push(outcome))).toBe(true);
    await Promise.resolve();
    expect(outcomes).toEqual([]);
    first.thaw();
    await freezeEnd('p');
    expect(outcomes).toEqual(['thawed', 'thawed']);

    const second = freezePage('p');
    holdSave('p', (outcome) => outcomes.push(outcome));
    expect(await second.rewritten()).toBe(false);
    expect(outcomes).toEqual(['thawed', 'thawed', 'rewritten']);
    // Le gel fini, plus rien n'est retenu.
    expect(holdSave('p', () => {})).toBe(false);
  });

  it('relâche les enregistrements un par un, dans l’ordre, et tient la page gelée entre-temps', async () => {
    const log: string[] = [];
    const slow = (name: string, ms: number) => async () => {
      log.push(`début ${name}`);
      await new Promise((done) => setTimeout(done, ms));
      log.push(`fin ${name}`);
    };
    const frozen = freezePage('file');
    holdSave('file', slow('un', 30));
    holdSave('file', slow('deux', 0));
    frozen.thaw();
    // Le premier est en cours : la page est encore tenue pour gelée, ce qui arrive prend la file.
    await Promise.resolve();
    expect(isFrozen('file')).toBe(true);
    expect(holdSave('file', slow('trois', 0))).toBe(true);
    await freezeEnd('file');
    expect(log).toEqual([
      'début un',
      'fin un',
      'début deux',
      'fin deux',
      'début trois',
      'fin trois',
    ]);
    expect(isFrozen('file')).toBe(false);
  });

  it('une écriture retenue qui échoue n’arrête pas les suivantes', async () => {
    const sent: string[] = [];
    const frozen = freezePage('échec');
    holdSave('échec', () => Promise.reject(new Error('base occupée')));
    holdSave('échec', () => void sent.push('suivante'));
    expect(await frozen.rewritten()).toBe(false);
    expect(sent).toEqual(['suivante']);
  });

  it('page réécrite : attend la fin des écritures retenues avant de rendre la main', async () => {
    let landed = false;
    const frozen = freezePage('attente');
    holdSave('attente', async () => {
      await new Promise((done) => setTimeout(done, 30));
      landed = true;
    });
    await frozen.rewritten();
    expect(landed).toBe(true);
  });

  it('fiche modifiée pendant sa relecture : elle garde son contenu, la page est à reconvertir', async () => {
    const sheet = editor();
    const untrack = trackEditor('relue', sheet, { reload: async () => true });
    const frozen = freezePage('relue');
    expect(await frozen.rewritten()).toBe(true);
    expect(sheet.isEditable).toBe(true);
    untrack();
  });

  it('`freezeEnd` : tout de suite hors gel, à la fin du gel sinon', async () => {
    await freezeEnd('libre');
    const frozen = freezePage('gelée');
    let over = false;
    void freezeEnd('gelée').then(() => (over = true));
    await Promise.resolve();
    expect(over).toBe(false);
    frozen.thaw();
    await freezeEnd('gelée');
    await Promise.resolve();
    expect(over).toBe(true);
  });

  it('compte les réécritures d’une page avant de relâcher ce qui était retenu', async () => {
    const before = rewritesOf('compte');
    freezePage('compte').thaw();
    expect(rewritesOf('compte')).toBe(before);
    const seen: number[] = [];
    const frozen = freezePage('compte');
    holdSave('compte', () => seen.push(rewritesOf('compte')));
    await frozen.rewritten();
    // L'enregistrement retenu se sait déjà dépassé quand il repart.
    expect(seen).toEqual([before + 1]);
    expect(rewritesOf('autre')).toBe(0);
  });

  it('contenu sans fusion retenu : la page est à reconvertir, et la fiche garde le sien', async () => {
    const sheet = editor();
    let reloaded = 0;
    const untrack = trackEditor('base', sheet, { reload: async () => void reloaded++ });
    const frozen = freezePage('base');
    const sent: string[] = [];
    holdSave('base', (outcome) => sent.push(outcome), { redo: true });
    expect(await frozen.rewritten()).toBe(true);
    expect(sent).toEqual(['rewritten']);
    // Ce qu'elle porte vient de repartir dans la base : elle ne relit rien par-dessus.
    expect(reloaded).toBe(0);
    expect(sheet.isEditable).toBe(true);
    untrack();
  });

  it('une ligne réécrite : seules ses fiches relisent, et seule l’une d’elles fait refaire', async () => {
    const [mine, other] = [editor(), editor()];
    const reloaded: string[] = [];
    const untrack = [
      trackEditor('lignes', mine, { row: 'r2', reload: async () => void reloaded.push('r2') }),
      trackEditor('lignes', other, { row: 'r1', reload: async () => void reloaded.push('r1') }),
    ];
    // La fiche de r1 écrivait pendant le gel : son contenu repart, mais r2 n'est pas écrasée.
    let frozen = freezePage('lignes');
    holdSave('lignes', () => {}, { redo: true, row: 'r1' });
    expect(await frozen.rewritten('r2')).toBe(false);
    expect(reloaded).toEqual(['r2']);
    expect([mine.isEditable, other.isEditable]).toEqual([true, true]);
    // La fiche de r2 écrivait : son contenu d'avant écrase la réécriture, elle est à refaire.
    frozen = freezePage('lignes');
    holdSave('lignes', () => {}, { redo: true, row: 'r2' });
    expect(await frozen.rewritten('r2')).toBe(true);
    // Toute la page réécrite (« Alléger les pages ») : n'importe quelle fiche fait refaire.
    frozen = freezePage('lignes');
    holdSave('lignes', () => {}, { redo: true, row: 'r1' });
    expect(await frozen.rewritten()).toBe(true);
    untrack.forEach((stop) => stop());
  });
});
