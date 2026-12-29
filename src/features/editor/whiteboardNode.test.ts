// Le nœud « Tableau blanc » dans son document (ADR 0023, lot W1.7) : il ne porte que sa référence,
// et elle suit partout où un bloc va (collage, duplication, colonne, bloc dépliant, annulation,
// autre appareil). Retrouver le bloc d'où l'on est parti, et cadrer le tableau ouvert.
import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { backend } from '@/lib/backend';
import { aimedView } from '@/features/whiteboard/aimedView';
import type { View } from '@/features/whiteboard/geometry';
import { readItems } from '@/features/whiteboard/model';
import { openFrame, useSearchTarget } from '@/store/searchTarget';
import { useTabs } from '@/store/tabs';
import { useWorkspace } from '@/store/workspace';
import { devices, editorOn, p, press, sync } from '@/test/twoDevices';
import { blockRange } from './blockRange';
import { filterItems, runSlash, slashItems } from './slashCommands';

const view = (pageId: string | null, frameId: string | null = null): JSONContent => ({
  type: 'whiteboardView',
  attrs: { pageId, frameId },
});
const details = (open: boolean, ...content: JSONContent[]): JSONContent => ({
  type: 'details',
  attrs: { open },
  content: [
    { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
    { type: 'detailsContent', content },
  ],
});
const columns = (...content: JSONContent[][]): JSONContent => ({
  type: 'columns',
  content: content.map((blocks) => ({ type: 'column', content: blocks })),
});

/** Références du document, dans l'ordre : « page/cadre ». */
function views(doc: PMNode): string[] {
  const found: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'whiteboardView')
      found.push(`${node.attrs.pageId}/${node.attrs.frameId ?? 'tout'}`);
  });
  return found;
}
// ProseMirror crée un `ClipboardEvent` pour coller du HTML (`pasteHTML`) ; jsdom n'en a pas.
(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {};

const editorWith = (...content: JSONContent[]) => {
  const editor = editorOn(new Y.Doc());
  editor.commands.setContent({ type: 'doc', content });
  // Le geste qui suit s'annule seul, sans le contenu de départ.
  yUndoPluginKey.getState(editor.state)!.undoManager.stopCapturing();
  return editor;
};
const posOf = (doc: PMNode, nth = 0) => {
  const at: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'whiteboardView') at.push(pos);
  });
  return at[nth];
};

describe('le nœud ne porte que sa référence', () => {
  it('deux attributs, rien du tableau', () => {
    const editor = editorWith(view('b1', 'f1'));
    const json = editor.getJSON().content![0];
    // `blockId` : l'identifiant de tout bloc de l'éditeur (blocs cités), pas une donnée du tableau.
    const { blockId: _, ...attrs } = json.attrs as Record<string, unknown>;
    expect(attrs).toEqual({ pageId: 'b1', frameId: 'f1' });
    expect(json.content).toBeUndefined();
  });

  it('écrit en HTML : ce qui n’est pas choisi n’est pas écrit', () => {
    expect(editorWith(view('b1')).getHTML()).not.toContain('data-frame');
    expect(editorWith(view(null)).getHTML()).not.toMatch(/data-page|data-frame|null/);
  });

  it('un contenu glissé dans ses attributs n’est pas gardé', () => {
    const editor = editorWith({
      ...view('b1', 'f1'),
      attrs: { pageId: 'b1', frameId: 'f1', items: [{ id: 'n' }], title: 'Copie' },
    });
    expect(JSON.stringify(editor.getJSON())).not.toContain('Copie');
    expect(JSON.stringify(editor.getJSON())).not.toContain('items');
  });

  it('proposé par « / », en trois mots clés, et inséré sans tableau', () => {
    for (const query of ['tableau blanc', 'cadre', 'whiteboard'])
      expect(filterItems(query).map((item) => item.key)).toContain('whiteboardView');
    const editor = editorWith(p('avant'));
    editor.commands.setTextSelection(6);
    const item = slashItems().find((i) => i.key === 'whiteboardView')!;
    runSlash(editor, item, { from: 6, to: 6 });
    expect(views(editor.state.doc)).toEqual(['null/tout']);
  });
});

describe('la référence suit le bloc', () => {
  it('copié puis collé dans un autre document', () => {
    const source = editorWith(p('a'), view('b1', 'f1'), view('b2'));
    const html = source.getHTML();
    // Ce que porte le presse-papiers : deux identifiants, pas une image ni un objet.
    expect(html).toContain('data-page="b1" data-frame="f1" data-type="whiteboard-view"></div>');
    expect(html.match(/b1/g)).toHaveLength(1);
    const target = editorWith(p('ailleurs'));
    target.view.pasteHTML(html);
    expect(views(target.state.doc)).toEqual(['b1/f1', 'b2/tout']);
  });

  it('dupliqué : deux blocs du même cadre', () => {
    const editor = editorWith(view('b1', 'f1'));
    const node = editor.state.doc.nodeAt(posOf(editor.state.doc))!;
    editor.commands.insertContentAt(posOf(editor.state.doc) + node.nodeSize, node.toJSON());
    expect(views(editor.state.doc)).toEqual(['b1/f1', 'b1/f1']);
  });

  it('dans une colonne et dans un bloc dépliant fermé', () => {
    const editor = editorWith(
      columns([view('b1', 'f1')], [p('à côté')]),
      details(false, view('b1', 'f2')),
    );
    expect(views(editor.state.doc)).toEqual(['b1/f1', 'b1/f2']);
    // Annuler puis rétablir une suppression : la même référence revient.
    editor.commands.setNodeSelection(posOf(editor.state.doc));
    editor.commands.deleteSelection();
    expect(views(editor.state.doc)).toEqual(['b1/f2']);
    editor.commands.undo();
    expect(views(editor.state.doc)).toEqual(['b1/f1', 'b1/f2']);
    editor.commands.redo();
    expect(views(editor.state.doc)).toEqual(['b1/f2']);
  });

  it('un cadre changé s’annule comme une frappe', () => {
    const editor = editorWith(view('b1', 'f1'), p('fin'));
    editor.commands.setNodeSelection(posOf(editor.state.doc));
    editor.commands.updateAttributes('whiteboardView', { frameId: 'f2' });
    expect(views(editor.state.doc)).toEqual(['b1/f2']);
    editor.commands.undo();
    expect(views(editor.state.doc)).toEqual(['b1/f1']);
  });
});

describe('deux appareils', () => {
  it('le cadre changé ici, le document écrit là-bas : les deux restent', () => {
    const { a, b, ea, eb } = devices(p('début'), view('b1', 'f1'), p('fin'));
    ea.commands.setNodeSelection(posOf(ea.state.doc));
    ea.commands.updateAttributes('whiteboardView', { frameId: 'f2' });
    eb.commands.insertContentAt(0, p('écrit là-bas'));
    sync(a, b);
    for (const editor of [ea, eb]) {
      expect(views(editor.state.doc)).toEqual(['b1/f2']);
      expect(editor.state.doc.textContent).toContain('écrit là-bas');
    }
  });

  it('deux cadres choisis en même temps : le même des deux côtés, un seul bloc', () => {
    const { a, b, ea, eb } = devices(view('b1', 'f1'), p('fin'));
    ea.commands.setNodeSelection(posOf(ea.state.doc));
    ea.commands.updateAttributes('whiteboardView', { frameId: 'f2' });
    eb.commands.setNodeSelection(posOf(eb.state.doc));
    eb.commands.updateAttributes('whiteboardView', { frameId: 'f3' });
    sync(a, b);
    expect(views(ea.state.doc)).toEqual(views(eb.state.doc));
    expect(views(ea.state.doc)).toHaveLength(1);
    expect(['b1/f2', 'b1/f3']).toContain(views(ea.state.doc)[0]);
  });
});

describe('au clavier', () => {
  const { open: realOpen } = useWorkspace.getState();
  const open = vi.fn();
  afterEach(() => useWorkspace.setState({ open: realOpen }));
  beforeEach(() => {
    open.mockClear();
    useSearchTarget.setState({ target: null, frameTarget: null });
    useWorkspace.setState({
      pages: [{ id: 'b1', kind: 'whiteboard', title: 'Tableau' }] as never,
      currentId: 'doc',
      open,
    });
  });

  it('Entrée sur le bloc choisi ouvre le tableau sur son cadre', () => {
    const editor = editorWith(p('a'), view('b1', 'f1'), p('b'));
    editor.commands.setNodeSelection(posOf(editor.state.doc));
    press(editor, 'Enter');
    expect(open.mock.calls.map(([id]) => id)).toEqual(['b1']);
    expect(useSearchTarget.getState().frameTarget).toEqual({ pageId: 'b1', frameId: 'f1' });
    // Aucun paragraphe ajouté : le document n'a pas changé.
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  });

  it('Ctrl + Entrée l’ouvre dans un nouvel onglet', () => {
    const newTab = vi.spyOn(useTabs.getState(), 'openInNewTab').mockImplementation(() => undefined);
    const editor = editorWith(p('a'), view('b1', 'f1'));
    editor.commands.setNodeSelection(posOf(editor.state.doc));
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(newTab.mock.calls.map(([id]) => id)).toEqual(['b1']);
    expect(open).not.toHaveBeenCalled();
    newTab.mockRestore();
  });

  it('Entrée sur un bloc dont la page n’est pas un tableau ne l’ouvre pas', () => {
    useWorkspace.setState({
      pages: [{ id: 'b1', kind: 'document', title: 'Note' }] as never,
    });
    const editor = editorWith(p('a'), view('b1', 'f1'));
    editor.commands.setNodeSelection(posOf(editor.state.doc));
    press(editor, 'Enter');
    expect(open).not.toHaveBeenCalled();
    expect(useSearchTarget.getState().frameTarget).toBeNull();
  });

  it('Entrée ailleurs reste une nouvelle ligne', () => {
    const editor = editorWith(p('a'), view('b1', 'f1'));
    editor.commands.setTextSelection(2);
    const before = editor.state.doc.childCount;
    press(editor, 'Enter');
    expect(open).not.toHaveBeenCalled();
    expect(editor.state.doc.childCount).toBe(before + 1);
  });
});

describe('retour au bloc d’où l’on est parti', () => {
  const doc = () =>
    editorWith(view('b1', 'f1'), p('milieu'), view('b1', 'f2'), p('fin'), view('b1', 'f1')).state
      .doc;

  it('le bloc qui cite ce cadre, au plus près du départ', () => {
    const d = doc();
    const at = (near: number, frameId: string | null = 'f1') =>
      blockRange(d, { board: { pageId: 'b1', frameId }, near })?.from;
    expect(at(0)).toBe(posOf(d, 0));
    expect(at(d.content.size)).toBe(posOf(d, 2));
    expect(at(d.content.size, 'f2')).toBe(posOf(d, 1));
    // Le bloc a disparu pendant ce temps : nulle part où revenir.
    expect(at(0, null)).toBeUndefined();
  });

  it('noté à l’ouverture ici, oublié dès qu’une autre page s’ouvre', () => {
    useWorkspace.setState({ currentId: 'doc' });
    openFrame({ pageId: 'b1', frameId: 'f1' }, false, { pageId: 'doc', near: 12 });
    expect(useWorkspace.getState().currentId).toBe('b1');
    expect(useSearchTarget.getState().peek('doc')).toEqual({
      board: { pageId: 'b1', frameId: 'f1' },
      near: 12,
    });
    // Retour direct : le document la trouve encore.
    useWorkspace.setState({ currentId: 'doc' });
    expect(useSearchTarget.getState().peek('doc')).not.toBeNull();
    // Un détour par une autre page : le document commencera en haut.
    useWorkspace.setState({ currentId: 'autre' });
    expect(useSearchTarget.getState().target).toBeNull();
  });

  it('dans un nouvel onglet : le document garde sa place, rien à noter', () => {
    vi.spyOn(useTabs.getState(), 'openInNewTab').mockImplementation(() => undefined);
    useSearchTarget.setState({ target: null });
    openFrame({ pageId: 'b1', frameId: null }, true, { pageId: 'doc', near: 12 });
    expect(useSearchTarget.getState().target).toBeNull();
    // « Tout le tableau » est une vue demandée, pas une absence de cadre.
    expect(useSearchTarget.getState().peekFrame('b1')).toBeNull();
    expect(useSearchTarget.getState().peekFrame('b2')).toBeUndefined();
    useSearchTarget.getState().doneFrame();
    expect(useSearchTarget.getState().peekFrame('b1')).toBeUndefined();
  });
});

describe('le tableau ouvert sur ce cadre', () => {
  const { objects } = readItems([
    { id: 'f1', type: 'frame', z: 'a', x: 0, y: 0, width: 400, height: 300, title: '' },
    { id: 'loin', type: 'frame', z: 'b', x: 990_000, y: 0, width: 400, height: 300, title: '' },
    { id: 'n', type: 'note', z: 'c', x: 5000, y: 0, width: 100, height: 100, text: '' },
  ]);
  const session = {
    frames: objects.filter((o) => o.kind === 'frame'),
    bounds: () => ({ x0: 0, y0: 0, x1: 990_400, y1: 300 }),
  } as unknown as Parameters<typeof aimedView>[0];

  /** Centre du plan montré par une vue. */
  const centre = (v: View) => [
    Math.round((800 / 2 - v.tx) / v.zoom),
    Math.round((600 / 2 - v.ty) / v.zoom),
  ];

  it('le cadre entier, au centre', () => {
    const shown = aimedView(session, 'f1', 800, 600)!;
    expect(centre(shown)).toEqual([200, 150]);
    expect(shown.zoom * 400).toBeLessThanOrEqual(800);
    expect(centre(aimedView(session, 'loin', 800, 600)!)).toEqual([990_200, 150]);
  });

  it('tout le tableau, ou pas de vue visée si le cadre a disparu', () => {
    expect(aimedView(session, null, 800, 600)).not.toBeNull();
    expect(aimedView(session, 'parti', 800, 600)).toBeNull();
    expect(aimedView(session, undefined, 800, 600)).toBeNull();
  });
});

describe('la page citée dans les liens', () => {
  it('le tableau rend le document dans ses rétroliens (moteur de démonstration)', async () => {
    const board = await backend.createPage({ parentId: null, title: 'T', kind: 'whiteboard' });
    const doc = await backend.createPage({ parentId: null, title: 'D', kind: 'document' });
    await backend.updatePage(doc.id, {
      content: { type: 'doc', content: [view(board.id, 'f1'), view(board.id, 'f2')] },
    });
    // Cité deux fois, une seule source.
    expect(await backend.backlinks(board.id)).toEqual([doc.id]);
  });
});
