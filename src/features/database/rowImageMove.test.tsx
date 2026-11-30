// Image déplacée entre le contenu d'une ligne et sa couverture, geste complet : vraie vue de la
// base (ligne en pleine page), vraie fiche (`RowContentEditor`), moteur de démonstration. Une
// seule écriture porte la couverture et le contenu ; l'éditeur ne suit qu'après elle.
import type { Editor, JSONContent } from '@tiptap/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageCoverAction } from '@/features/editor/imageCover';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { DatabaseView } from './DatabaseView';
import type { Row } from './model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const OLD = '9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png';
const at = '2026-11-20T08:00:00.000Z';
const text = (value: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const photo = { attachment: PHOTO, alt: 'Quais', caption: 'Au lever du jour', width: 60 };
const body = {
  type: 'doc',
  content: [text('Avant'), { type: 'image', attrs: photo }, text('Après')],
};

let id = '';
let root: Root;
let host: HTMLDivElement;
let mounted = false;

/** La ligne `r1` en pleine page, telle que l'affiche `PageView`. */
async function mount(look: Partial<Row> = {}) {
  const created = await backend.createPage(
    { kind: 'database', parentId: null, title: 'Carnet', icon: null },
    null,
  );
  id = created.id;
  await backend.updatePage(id, {
    content: {
      properties: [{ id: 't', name: 'Note', type: 'title' }],
      rows: [
        {
          id: 'r1',
          cells: { t: 'Club photo' },
          createdAt: at,
          updatedAt: at,
          content: body,
          ...look,
        },
        { id: 'r2', cells: { t: 'Potager' }, createdAt: at, updatedAt: at },
      ],
      views: [{ id: 'v', name: 'Tableau', type: 'table' }],
      activeViewId: 'v',
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: 'r1' });
  const page = (await backend.getPage(id)) as Page;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  mounted = true;
  await act(async () => root.render(<DatabaseView page={page} rowId="r1" />));
  // L'éditeur de la fiche est chargé à la demande, puis son contenu lu.
  for (let i = 0; i < 100 && !editor()?.isInitialized; i++) await settle(20);
  await settle(20);
}

function unmount() {
  if (!mounted) return;
  mounted = false;
  act(() => root.unmount());
  host.remove();
}

beforeEach(() => {
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  unmount();
  vi.restoreAllMocks();
});

const editor = () =>
  (host.querySelector('.ProseMirror.row-content') as (HTMLElement & { editor?: Editor }) | null)
    ?.editor ?? null;
const blocks = () => editor()!.getJSON().content ?? [];
const imagesIn = (doc: unknown) =>
  JSON.stringify(doc ?? null).match(/"type":"image"/g)?.length ?? 0;
const stored = async () => {
  const rows = (await backend.getPage(id)).content as { rows: Row[] };
  const row = rows.rows.find((r) => r.id === 'r1')!;
  return { row, content: (await backend.getRowContent(id, 'r1')) as JSONContent | null };
};
const imagePos = () => {
  let pos = -1;
  editor()!.state.doc.descendants((node, at) => {
    if (node.type.name === 'image' && pos < 0) pos = at;
    return pos < 0;
  });
  return pos;
};
/** « Mettre en couverture » sur la première image, comme le bouton de l'image. */
async function toCover() {
  await act(async () => imageCoverAction(editor()!)!(imagePos()));
  await settle(50);
}
/** « Déplacer dans le contenu », le bouton de la couverture. */
async function toContent() {
  const button = host.querySelector<HTMLButtonElement>(
    '.page-cover .cover-actions button[aria-label="Déplacer dans le contenu"]',
  );
  expect(button).toBeTruthy();
  await act(async () => button!.click());
  await settle(50);
}
const lastToast = () => useToasts.getState().toasts.at(-1);
async function undo() {
  await act(async () => lastToast()!.action!.run());
  await settle(50);
}

describe('du contenu vers la couverture', () => {
  it('l’image devient la couverture et quitte le contenu, en une écriture', async () => {
    await mount();
    expect(host.querySelector('.page-cover')).toBeNull();
    const writes = vi.spyOn(backend, 'updatePage');
    const saved = vi.spyOn(backend, 'saveAttachment');
    await toCover();

    // Une seule écriture de la base, qui porte la couverture et le contenu de la ligne.
    expect(writes).toHaveBeenCalledTimes(1);
    const sent = (writes.mock.calls[0][1].content as { rows: Row[] }).rows[0];
    expect(sent.cover).toBe(PHOTO);
    expect(imagesIn(sent.content)).toBe(0);
    // Aucun fichier créé : seule la référence bouge.
    expect(saved).not.toHaveBeenCalled();

    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(row.coverLook).toEqual({
      image: { alt: 'Quais', caption: 'Au lever du jour', width: 60 },
    });
    expect(imagesIn(content)).toBe(0);
    expect(blocks().map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
    expect(host.querySelector('.page-cover')).toBeTruthy();
    expect(lastToast()).toMatchObject({ kind: 'success', message: 'Image mise en couverture.' });
    // Le focus reste dans le contenu (docs/UI.md §4).
    expect(document.activeElement).toBe(host.querySelector('.ProseMirror.row-content'));
  });

  it('⌘/Ctrl + Z ne ramène pas l’image dans le contenu : elle n’y serait qu’en double', async () => {
    await mount();
    await toCover();
    await act(async () => editor()!.commands.undo());
    await settle(700);
    expect(imagesIn(editor()!.getJSON())).toBe(0);
    expect(imagesIn((await stored()).content)).toBe(0);
    expect((await stored()).row.cover).toBe(PHOTO);
  });

  it('une couverture image déjà en place prend la place de l’image dans le contenu', async () => {
    await mount({ cover: OLD, coverLook: { y: 20, height: 'small' } });
    await toCover();
    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(row.coverLook).toMatchObject({ height: 'small' });
    expect(content?.content?.[1]).toMatchObject({ type: 'image', attrs: { attachment: OLD } });
    expect(lastToast()?.message).toMatch(/l’ancienne couverture a pris sa place/);
  });

  it('« Annuler » remet tout comme avant : couverture d’avant, image à sa place avec sa légende', async () => {
    await mount({ coverLook: { type: 'gradient', value: 'aurore', height: 'large' } });
    await toCover();
    await undo();
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(row.coverLook).toEqual({ type: 'gradient', value: 'aurore', height: 'large' });
    expect(content?.content?.map((b) => b.type)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(content?.content?.[1].attrs).toMatchObject(photo);
    // Une seconde fois (le bouton du même message, ou de la cloche) : plus rien à annuler, et
    // c'est dit.
    await undo();
    expect(lastToast()?.message).toMatch(/Rien à annuler/);
    expect(imagesIn((await stored()).content)).toBe(1);
  });
});

describe('de la couverture vers le contenu', () => {
  it('l’image arrive en tête du contenu, la couverture est retirée', async () => {
    await mount({ cover: OLD, coverLook: { y: 30, height: 'large' } });
    await toContent();
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(row.coverLook).toBeUndefined();
    expect(content?.content?.[0]).toMatchObject({ type: 'image', attrs: { attachment: OLD } });
    expect(imagesIn(content)).toBe(2);
    expect(host.querySelector('.page-cover')).toBeNull();
    // Le focus va à l'image arrivée, pas sur <body>.
    expect(document.activeElement).toBe(host.querySelector('.ProseMirror.row-content'));
    expect(editor()!.state.selection.from).toBe(0);
    // « Annuler » : la couverture revient, position et hauteur comprises.
    await undo();
    const back = await stored();
    expect(back.row).toMatchObject({ cover: OLD, coverLook: { y: 30, height: 'large' } });
    expect(imagesIn(back.content)).toBe(1);
  });

  it('pas d’entrée pour un dégradé, une couleur ou une image intégrée', async () => {
    await mount({ coverLook: { type: 'gradient', value: 'aurore' } });
    expect(host.querySelector('.page-cover')).toBeTruthy();
    expect(host.querySelector('[aria-label="Déplacer dans le contenu"]')).toBeNull();
    unmount();
    await mount({ cover: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(host.querySelector('[aria-label="Déplacer dans le contenu"]')).toBeNull();
  });

  it('aller-retour : la même image, une seule fois, avec sa légende et sa largeur ; aucun fichier', async () => {
    await mount();
    const saved = vi.spyOn(backend, 'saveAttachment');
    await toCover();
    await toContent();
    await settle(700);
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(row.coverLook).toBeUndefined();
    expect(imagesIn(content)).toBe(1);
    expect(content?.content?.[0]).toMatchObject({ type: 'image', attrs: photo });
    expect(saved).not.toHaveBeenCalled();
  });
});

describe('aucune perte', () => {
  it('l’écriture refusée : rien ne bouge, ni à l’écran ni en base, et le message le dit', async () => {
    await mount();
    vi.spyOn(backend, 'updatePage').mockRejectedValueOnce(new Error('disque plein'));
    await toCover();
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(imagesIn(content)).toBe(1);
    expect(imagesIn(editor()!.getJSON())).toBe(1);
    expect(host.querySelector('.page-cover')).toBeNull();
    expect(lastToast()).toMatchObject({
      kind: 'error',
      message: 'L’image n’a pas été déplacée : disque plein',
    });
    // Ce que la vue réécrit ensuite n'ajoute pas la couverture refusée.
    await settle(700);
    expect((await stored()).row.cover).toBeUndefined();
  });

  it('l’enregistrement de la fiche qui suit échoue : la base a déjà le geste entier', async () => {
    await mount();
    vi.spyOn(backend, 'setRowContent').mockRejectedValue(new Error('disque plein'));
    await toCover();
    await settle(700);
    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(imagesIn(content)).toBe(0);
  });

  it('la fiche fermée pendant l’écriture : le geste est entier en base, l’image à un seul endroit', async () => {
    await mount();
    let release = () => {};
    const real = backend.updatePage.bind(backend);
    vi.spyOn(backend, 'updatePage').mockImplementationOnce(
      (...args) =>
        new Promise((resolve, reject) => {
          release = () => void real(...args).then(resolve, reject);
        }),
    );
    let gesture: Promise<void> = Promise.resolve();
    await act(async () => {
      gesture = Promise.resolve(imageCoverAction(editor()!)!(imagePos()));
    });
    await settle(10);
    unmount();
    release();
    await gesture;
    await settle(50);
    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(imagesIn(content)).toBe(0);
  });

  it('une image déjà écrite par le contenu, puis frappe pendant l’écriture : rien n’est perdu', async () => {
    await mount();
    // Une saisie en attente d'enregistrement part avant le geste, dans l'ordre.
    await act(async () => editor()!.chain().focus('end').insertContent(' encore').run());
    await toCover();
    await settle(700);
    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(imagesIn(content)).toBe(0);
    expect(JSON.stringify(content)).toContain('Après encore');
  });
});
