// Image déplacée entre le contenu d'une ligne et sa couverture, geste complet : vraie vue de la
// base (ligne en pleine page), vraie fiche (`RowContentEditor`), moteur de démonstration. Le cœur
// fait le déplacement (`moveRowImage`) ; les fiches sont gelées et les vues retenues pendant ce
// temps. Les écritures lentes sont simulées **dans le moteur** (`demoBackend`), sous la règle
// d'ordre des écritures (`readAfterWrite`) : un espion posé sur `backend` la contournerait.
import type { Editor, JSONContent } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMenu, type MenuEntry } from '@/bestiaire/contextMenu';
import { normalizePm } from '@/features/editor/collab';
import { imageCoverAction } from '@/features/editor/imageCover';
import { settle } from '@/features/lighten/testEditors';
import { isAttachmentId } from '@/lib/attachmentId';
import { backend, type RowImageMove } from '@/lib/backend';
import { demoBackend } from '@/lib/backend/demo';
import type { Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { rewriteTimeout } from './rowRewrite';
import { rowWritten } from './rowSync';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { DatabaseView } from './DatabaseView';
import type { Row } from './model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const OLD = '9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png';
const DATA = 'data:image/png;base64,iVBORw0KGgo=';
const at = '2026-11-20T08:00:00.000Z';
const text = (value: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const photo = { attachment: PHOTO, alt: 'Quais', caption: 'Au lever du jour', width: 60 };
const doc = (...content: JSONContent[]) => ({ type: 'doc', content });
const body = doc(text('Avant'), { type: 'image', attrs: photo }, text('Après'));

let id = '';
const views: { root: Root; host: HTMLDivElement }[] = [];
let host: HTMLDivElement;

/** Une vue de la base, la ligne `rowId` en pleine page, telle que l'affiche `PageView`. */
async function show(rowId: string) {
  const page = (await backend.getPage(id)) as Page;
  const view = { host: document.body.appendChild(document.createElement('div')), root: null! };
  view.root = createRoot(view.host);
  views.push(view as { root: Root; host: HTMLDivElement });
  await act(async () => view.root.render(<DatabaseView page={page} rowId={rowId} />));
  return view.host;
}

/** La base, puis la ligne `r1` en pleine page. */
async function mount(look: Partial<Row> = {}, content: unknown = body) {
  const created = await backend.createPage(
    { kind: 'database', parentId: null, title: 'Carnet', icon: null },
    null,
  );
  id = created.id;
  await backend.updatePage(id, {
    content: {
      properties: [{ id: 't', name: 'Note', type: 'title' }],
      rows: [
        { id: 'r1', cells: { t: 'Club photo' }, createdAt: at, updatedAt: at, content, ...look },
        { id: 'r2', cells: { t: 'Potager' }, createdAt: at, updatedAt: at },
      ],
      views: [{ id: 'v', name: 'Tableau', type: 'table' }],
      activeViewId: 'v',
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: 'r1' });
  host = await show('r1');
  // L'éditeur de la fiche est chargé à la demande, puis son contenu lu.
  for (let i = 0; i < 100 && !editor()?.isInitialized; i++) await settle(20);
  await settle(20);
}

/** Ferme les vues (la fiche avec). */
function close() {
  for (const view of views.splice(0)) {
    act(() => view.root.unmount());
    view.host.remove();
  }
}

beforeEach(() => {
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  close();
  vi.restoreAllMocks();
});

const editor = (scope: HTMLElement = host) =>
  (scope?.querySelector('.ProseMirror.row-content') as (HTMLElement & { editor?: Editor }) | null)
    ?.editor ?? null;
/** Références d'image d'un contenu, dans l'ordre. */
const refsIn = (content: unknown) =>
  [...JSON.stringify(content ?? null).matchAll(/"(?:attachment|src)":"([^"]+)"/g)].map((m) => m[1]);
/**
 * Ce qui est enregistré pour `r1`. `engine` : lu dans le moteur même, sans attendre les écritures
 * en cours (depuis une écriture du moteur, attendre les écritures attendrait celle-ci).
 */
const stored = async (engine = false) => {
  const source = engine ? demoBackend : backend;
  const rows = (await source.getPage(id)).content as { rows: Row[] };
  const row = rows.rows.find((r) => r.id === 'r1')!;
  return { row, content: (await source.getRowContent(id, 'r1')) as JSONContent | null };
};
/** Où est l'image `value` dans ce qui est enregistré : couverture, contenu (combien de fois). */
const whereIs = async (value: string, engine = false) => {
  const { row, content } = await stored(engine);
  return {
    cover: row.cover === value,
    inContent: refsIn(content).filter((r) => r === value).length,
  };
};
const imagePos = (value = PHOTO) => {
  let pos = -1;
  editor()!.state.doc.descendants((node, at) => {
    if (
      pos < 0 &&
      node.type.name === 'image' &&
      (node.attrs.attachment ?? node.attrs.src) === value
    )
      pos = at;
    return pos < 0;
  });
  return pos;
};
/** « Mettre en couverture » sur une image, comme son bouton. */
async function toCover(value = PHOTO) {
  await act(async () => imageCoverAction(editor()!)!(imagePos(value)));
  await settle(50);
}
const toContentButton = () =>
  host.querySelector<HTMLButtonElement>(
    '.page-cover .cover-actions button[aria-label="Déplacer dans le contenu"]',
  );
/** « Déplacer dans le contenu », le bouton de la couverture. */
async function toContent() {
  expect(toContentButton()).toBeTruthy();
  await act(async () => toContentButton()!.click());
  await settle(50);
}
const lastToast = () => useToasts.getState().toasts.at(-1);
async function undo() {
  await act(async () => lastToast()!.action!.run());
  await settle(80);
}
/** Frappe dans la fiche, comme le fait une commande (le gel n'arrête pas les commandes). */
const typeInFiche = (value: string) =>
  act(async () => {
    editor()?.commands.insertContentAt(editor()!.state.doc.content.size, text(value));
  });
/** Écriture du cœur retenue jusqu'à `release` : une grosse base, l'écrivain pris ailleurs. */
function slowMove() {
  const control = { release: () => {} };
  const real = demoBackend.moveRowImage.bind(demoBackend);
  vi.spyOn(demoBackend, 'moveRowImage').mockImplementationOnce(
    (...args) =>
      new Promise((resolve, reject) => {
        control.release = () => void real(...args).then(resolve, reject);
      }),
  );
  return control;
}

describe('du contenu vers la couverture', () => {
  it('le cœur déplace l’image : couverture posée, contenu sans elle, fiche relue', async () => {
    await mount();
    expect(host.querySelector('.page-cover')).toBeNull();
    const move = vi.spyOn(demoBackend, 'moveRowImage');
    const writes = vi.spyOn(demoBackend, 'updatePage');
    const saved = vi.spyOn(demoBackend, 'saveAttachment');
    await toCover();

    expect(move).toHaveBeenCalledTimes(1);
    // Ni écriture de la base entière, ni fichier : seule la référence bouge.
    expect(writes).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(row.coverLook).toEqual({
      image: { alt: 'Quais', caption: 'Au lever du jour', width: 60 },
    });
    expect(refsIn(content)).toEqual([]);
    expect(refsIn(editor()!.getJSON())).toEqual([]);
    expect(host.querySelector('.page-cover')).toBeTruthy();
    expect(lastToast()).toMatchObject({ kind: 'success', message: 'Image mise en couverture.' });
    // Le focus reste dans le contenu (docs/UI.md §4).
    expect(document.activeElement).toBe(host.querySelector('.ProseMirror.row-content'));
  });

  it('⌘/Ctrl + Z ne ramène pas l’image dans le contenu', async () => {
    await mount();
    await typeInFiche('avant le geste');
    await settle(700);
    await toCover();
    await act(async () => editor()!.commands.undo());
    await settle(700);
    expect(refsIn(editor()!.getJSON())).toEqual([]);
    expect(await whereIs(PHOTO)).toEqual({ cover: true, inContent: 0 });
  });

  it('une couverture image prend sa place, même intégrée en data: (sonde S12)', async () => {
    for (const old of [OLD, DATA]) {
      close();
      await mount({ cover: old, coverLook: { y: 20, height: 'small' } });
      await toCover();
      const { row, content } = await stored();
      expect(row.cover).toBe(PHOTO);
      expect(row.coverLook).toMatchObject({ height: 'small' });
      // Une couverture intégrée entre dans le contenu en pièce jointe, jamais en `data:`.
      const [entered, ...others] = refsIn(content);
      expect(others).toEqual([]);
      if (old === DATA) expect(isAttachmentId(entered)).toBe(true);
      else expect(entered).toBe(old);
      expect(lastToast()?.message).toMatch(/l’ancienne couverture a pris sa place/);
      // « Annuler » la retrouve là où elle est entrée, sous son nouveau nom.
      await undo();
      const back = await stored();
      expect(back.row.cover).toBe(entered);
      expect(refsIn(back.content)).toEqual([PHOTO]);
    }
  });

  it('image intégrée (data:) d’une fiche : elle devient la couverture, en pièce jointe', async () => {
    // Le cas d'une base importée : toutes ses images sont dans le contenu des fiches, en `data:`.
    await mount({}, doc(text('Avant'), { type: 'image', attrs: { src: DATA, caption: 'Phare' } }));
    /** Le fichier de cette pièce jointe, tel que le voit la vue « Pièces jointes ». */
    const file = async (ref: unknown) =>
      (await demoBackend.attachmentInventory()).files.find((f) => f.id === ref);
    await toCover(DATA);
    const { row, content } = await stored();
    expect(isAttachmentId(String(row.cover))).toBe(true);
    expect(row.coverLook).toEqual({ image: { caption: 'Phare' } });
    expect(JSON.stringify(row)).not.toContain('data:');
    expect(refsIn(content)).toEqual([]);
    expect(refsIn(editor()!.getJSON())).toEqual([]);
    // L'image est maintenant un fichier, cité par la ligne ; le bandeau le montre.
    expect((await file(row.cover))?.status).toBe('cited');
    expect(host.querySelector('.page-cover')).toBeTruthy();
    expect(lastToast()?.message).toBe('Image mise en couverture.');
    // « Annuler » : l'image revient dans le contenu, en pièce jointe, toujours citée.
    await undo();
    const back = await stored();
    expect(back.row.cover).toBeUndefined();
    expect(refsIn(back.content)).toEqual([row.cover]);
    expect((await file(row.cover))?.status).toBe('cited');
  });

  it('déjà la couverture : l’image quitte le contenu, rien ne s’échange (sonde S10)', async () => {
    await mount({ cover: PHOTO, coverLook: { y: 30, image: { caption: 'ancienne' } } });
    await toCover();
    const { row, content } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(row.coverLook).toEqual({
      y: 30,
      image: { alt: 'Quais', caption: 'Au lever du jour', width: 60 },
    });
    expect(refsIn(content)).toEqual([]);
    expect(lastToast()?.message).toBe('Image mise en couverture.');
  });

  it('« Annuler » : couverture d’avant et image à sa place ; une seconde fois, rien', async () => {
    await mount({ coverLook: { type: 'gradient', value: 'aurore', height: 'large' } });
    await toCover();
    await undo();
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(row.coverLook).toEqual({ type: 'gradient', value: 'aurore', height: 'large' });
    expect(content?.content?.map((b) => b.type)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(content?.content?.[1].attrs).toMatchObject(photo);
    await undo();
    expect(lastToast()?.message).toMatch(/Rien à annuler/);
    expect(await whereIs(PHOTO)).toEqual({ cover: false, inContent: 1 });
  });

  it('« Annuler » d’un échange : chaque image reprend sa place', async () => {
    await mount({ cover: OLD, coverLook: { y: 20, height: 'small' } });
    await toCover();
    await undo();
    const { row, content } = await stored();
    expect(row.cover).toBe(OLD);
    expect(row.coverLook).toMatchObject({ y: 20, height: 'small' });
    expect(refsIn(content)).toEqual([PHOTO]);
    expect(content?.content?.[1].attrs).toMatchObject(photo);
  });
});

describe('relecture de la PR 551 : la même image en couverture et dans le contenu', () => {
  it('D1 : « Déplacer dans le contenu » alors que le contenu a déjà un bloc de l’image qui porte tout : rien n’entre, « Annuler » ne retire pas le bloc qui y était', async () => {
    const look = { y: 30 };
    await mount({ cover: PHOTO, coverLook: look });
    const before = await stored();
    await toContent();
    const mid = await stored();
    expect(mid.row.cover).toBeUndefined();
    expect(refsIn(mid.content)).toEqual([PHOTO]);
    expect(normalizePm(mid.content)).toEqual(normalizePm(before.content));
    expect(lastToast()?.message).toBe('Couverture retirée : son image est déjà dans le contenu.');
    await undo();
    const after = await stored();
    expect(after.row).toMatchObject({ cover: PHOTO, coverLook: look });
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });

  it('relecture de la PR 570 : la couverture porte une légende que le contenu n’a pas : un bloc entre, rien ne se perd', async () => {
    const look = { y: 30, image: { caption: 'Légende de la couverture', blockId: 'b9' } };
    await mount({ cover: PHOTO, coverLook: look });
    const before = await stored();
    await toContent();
    const mid = await stored();
    expect(mid.row.cover).toBeUndefined();
    // Le bloc entré en tête porte la légende et le repère ; celui qui y était reste.
    expect(refsIn(mid.content)).toEqual([PHOTO, PHOTO]);
    expect((mid.content as JSONContent).content![0].attrs).toMatchObject({
      attachment: PHOTO,
      caption: 'Légende de la couverture',
      blockId: 'b9',
    });
    expect(lastToast()?.message).toBe('Couverture déplacée en tête du contenu.');
    await undo();
    const after = await stored();
    expect(after.row).toMatchObject({ cover: PHOTO, coverLook: look });
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });

  it('relecture de la PR 570 : « Annuler » remet le bloc sorti même si l’image est citée ailleurs', async () => {
    const mine = { type: 'image', attrs: { attachment: PHOTO, caption: 'À moi', blockId: 'b1' } };
    await mount(
      {},
      doc(mine, text('milieu'), { type: 'image', attrs: { attachment: PHOTO } }, text('fin')),
    );
    const before = await stored();
    await toCover();
    expect((await stored()).row.coverLook).toMatchObject({
      image: { caption: 'À moi', blockId: 'b1' },
    });
    await undo();
    const after = await stored();
    expect(after.row.cover).toBeUndefined();
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });

  it('D2 : échange alors que le contenu cite déjà l’ancienne couverture : « Annuler » rend la disposition', async () => {
    const old = { type: 'image', attrs: { attachment: OLD, caption: 'A' } };
    await mount(
      { cover: OLD },
      // Un texte en dernier : l'éditeur n'a pas de ligne vide à ajouter après une image finale.
      doc(old, text('milieu'), { type: 'image', attrs: { attachment: PHOTO } }, text('fin')),
    );
    const before = await stored();
    await toCover();
    const mid = await stored();
    expect(mid.row.cover).toBe(PHOTO);
    // L'ancienne couverture était déjà dans le contenu : aucun second bloc n'y entre.
    expect(refsIn(mid.content)).toEqual([OLD]);
    expect(lastToast()?.message).toBe('Image mise en couverture.');
    await undo();
    const after = await stored();
    expect(after.row.cover).toBe(OLD);
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });
});

describe('relecture de 2322d65 : deux blocs identiques de la même image', () => {
  it('« Annuler » remet le bloc sorti, même si son double identique est encore dans le contenu', async () => {
    const twin = { type: 'image', attrs: { attachment: PHOTO, ratio: 1.5 } };
    await mount({}, doc(twin, text('milieu'), twin, text('fin')));
    const before = await stored();
    await toCover();
    expect(refsIn((await stored()).content)).toEqual([PHOTO]);
    await undo();
    const after = await stored();
    expect(after.row.cover).toBeUndefined();
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });

  it('le compte des doubles du bloc remis est celui que le cœur rend avec le geste', async () => {
    const twin = { type: 'image', attrs: { attachment: PHOTO, ratio: 1.5 } };
    await mount({}, doc(twin, text('milieu'), twin, text('fin')));
    const real = demoBackend.moveRowImage.bind(demoBackend);
    const requests: RowImageMove[] = [];
    // Le cœur rend un compte que l'interface ne retrouverait pas en recomptant (le contenu a un
    // double, pas sept) : s'il part tel quel avec « Annuler », c'est qu'elle ne recompte pas.
    vi.spyOn(demoBackend, 'moveRowImage').mockImplementation(async (...args) => {
      requests.push(args[2]);
      const moved = await real(...args);
      return requests.length === 1 ? { ...moved, twins: 7 } : moved;
    });
    await toCover();
    await undo();
    expect(requests[1].put?.twins).toBe(7);
    expect(refsIn((await stored()).content)).toEqual([PHOTO, PHOTO]);
  });

  it('relecture de la PR 587 : la couverture a perdu ce qu’elle gardait depuis le geste, « Annuler » remet le bloc que le cœur a compté', async () => {
    // Le bloc sorti porte une légende ; l'autre bloc de la même image n'en a pas : pas un double.
    const mine = { type: 'image', attrs: { attachment: PHOTO, caption: 'Quais' } };
    const other = { type: 'image', attrs: { attachment: PHOTO } };
    await mount({}, doc(mine, text('milieu'), other, text('fin')));
    const before = await stored();
    await toCover();
    const mid = await stored();
    expect(mid.row).toMatchObject({ cover: PHOTO, coverLook: { image: { caption: 'Quais' } } });
    // La ligne réécrite d'ailleurs (autre appareil) : même image, sans ce qu'elle gardait. Les
    // vues la reçoivent comme toute ligne écrite hors d'elles.
    const base = (await backend.getPage(id)).content as { rows: Row[] };
    const elsewhere: Row = { ...mid.row, coverLook: { y: 50 } };
    await backend.updatePage(id, {
      content: { ...base, rows: base.rows.map((r) => (r.id === 'r1' ? elsewhere : r)) },
    });
    await act(async () => rowWritten(id, elsewhere));
    await settle(50);
    expect((await stored()).row.coverLook).toEqual({ y: 50 });
    // Le cœur a compté les doubles du bloc **avec** sa légende : c'est lui qui revient, pas un
    // bloc refait depuis la couverture de maintenant, que l'autre bloc couvrirait.
    await undo();
    const after = await stored();
    expect(after.row.cover).toBeUndefined();
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });
});

describe('relecture de 597b8dd : « Annuler » deux fois, et reprise par la fiche', () => {
  it('un second « Annuler » est sans effet (l’image était déjà la couverture)', async () => {
    await mount({ cover: PHOTO });
    const before = await stored();
    await toCover();
    expect(refsIn((await stored()).content)).toEqual([]);
    // Le bouton « Annuler » reste dans le centre de notifications : il peut servir deux fois.
    const action = lastToast()!.action!;
    await act(async () => action.run());
    await settle(80);
    await act(async () => action.run());
    await settle(80);
    // Le second clic le dit ; le cœur, lui, n'aurait pas remis de second bloc (cas partagés).
    expect(lastToast()?.message).toMatch(/Rien à annuler/);
    const after = await stored();
    expect(refsIn(after.content)).toEqual([PHOTO]);
    expect(normalizePm(after.content)).toEqual(normalizePm(before.content));
  });

  it('doubles comptés sur le contenu d’après le geste : une copie collée entre-temps tient lieu du bloc', async () => {
    // Choix assumé : sans historique, rien ne distingue une copie collée du bloc déjà remis par un
    // premier « Annuler ». Le cœur ne remet pas le bloc ; l'image reste dans le contenu, une fois.
    await mount();
    await toCover();
    await act(async () => {
      const e = editor()!;
      e.commands.insertContentAt(e.state.doc.content.size, { type: 'image', attrs: photo });
    });
    await settle(700);
    await undo();
    const after = await stored();
    expect(after.row.cover).toBeUndefined();
    expect(refsIn(after.content)).toEqual([PHOTO]);
  });

  it('« Annuler » pendant que la fiche enregistre (reprise par `over`) : le bloc remis entre malgré son double', async () => {
    const twin = { type: 'image', attrs: { attachment: PHOTO, ratio: 1.5 } };
    await mount({}, doc(twin, text('milieu'), twin, text('fin')));
    await toCover();
    expect(refsIn((await stored()).content)).toEqual([PHOTO]);
    // L'écriture de l'annulation est lente ; la fiche enregistre une frappe pendant ce temps : le
    // cœur rejoue l'annulation sur ce contenu-là (`over`), qui n'a pas encore le bloc remis.
    const overs: unknown[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = true;
    const real = demoBackend.moveRowImage.bind(demoBackend);
    vi.spyOn(demoBackend, 'moveRowImage').mockImplementation(async (...args) => {
      if (held) {
        held = false;
        await gate;
      }
      if (args[2].over) overs.push(args[2].over.content);
      return real(...args);
    });
    await act(async () => lastToast()!.action!.run());
    await settle(10);
    await typeInFiche('frappe');
    await settle(900);
    release();
    await settle(900);
    expect(overs).toHaveLength(1);
    const after = await stored();
    expect(after.row.cover).toBeUndefined();
    expect(refsIn(after.content)).toEqual([PHOTO, PHOTO]);
    expect(JSON.stringify(after.content)).toContain('frappe');
  }, 10_000);
});

describe('de la couverture vers le contenu', () => {
  it('l’image arrive en tête du contenu, la couverture est retirée ; « Annuler » la rend', async () => {
    await mount({ cover: OLD, coverLook: { y: 30, height: 'large' } });
    await toContent();
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(row.coverLook).toBeUndefined();
    expect(content?.content?.[0]).toMatchObject({ type: 'image', attrs: { attachment: OLD } });
    expect(refsIn(content)).toEqual([OLD, PHOTO]);
    expect(host.querySelector('.page-cover')).toBeNull();
    // Le focus va à l'image arrivée, pas sur <body>.
    expect(document.activeElement).toBe(host.querySelector('.ProseMirror.row-content'));
    expect(editor()!.state.selection).toBeInstanceOf(NodeSelection);
    await undo();
    const back = await stored();
    expect(back.row).toMatchObject({ cover: OLD, coverLook: { y: 30, height: 'large' } });
    expect(refsIn(back.content)).toEqual([PHOTO]);
  });

  it('« Annuler » ne fait rien si la ligne a repris une couverture depuis', async () => {
    await mount({ cover: OLD });
    await toContent();
    const action = lastToast()!.action!;
    // Une autre couverture choisie entre-temps (un dégradé).
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('button.add-cover')]
        .find((b) => b.textContent?.includes('Ajouter une couverture'))
        ?.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.cover-picker .cover-tile')?.click();
    });
    await settle(800);
    expect((await stored()).row.coverLook).toMatchObject({ type: 'gradient' });
    await act(async () => action.run());
    await settle(80);
    expect(lastToast()?.message).toMatch(/Rien à annuler/);
    expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
  });

  it('« Annuler » garde ce qui a été saisi sur l’image entre-temps (sonde S9)', async () => {
    await mount({ cover: OLD, coverLook: { y: 30, height: 'large' } });
    await toContent();
    await act(async () => {
      editor()!
        .chain()
        .setNodeSelection(0)
        .updateAttributes('image', { caption: 'LÉGENDE TAPÉE' })
        .run();
    });
    await settle(700);
    await undo();
    const { row } = await stored();
    expect(row).toMatchObject({
      cover: OLD,
      coverLook: { y: 30, height: 'large', image: { caption: 'LÉGENDE TAPÉE' } },
    });
  });

  it('une couverture data: se déplace aussi, en pièce jointe ; pas d’entrée pour un dégradé', async () => {
    await mount({ cover: DATA });
    await toContent();
    const [entered, kept] = refsIn((await stored()).content);
    expect(isAttachmentId(entered)).toBe(true);
    expect(kept).toBe(PHOTO);
    close();
    await mount({ coverLook: { type: 'gradient', value: 'aurore' } });
    expect(host.querySelector('.page-cover')).toBeTruthy();
    expect(toContentButton()).toBeNull();
  });

  it('deux appels avant le rendu suivant : une seule image (sonde S7)', async () => {
    await mount({ cover: OLD });
    const button = toContentButton()!;
    await act(async () => {
      button.click();
      button.click();
    });
    await settle(100);
    expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
    // Le second appel attend le premier, puis n'a plus rien à faire : aucun message d'erreur.
    expect(useToasts.getState().toasts.filter((t) => t.kind === 'error')).toEqual([]);
  });

  it('aller-retour : la même image, une seule fois, avec sa légende et sa largeur ; aucun fichier', async () => {
    await mount();
    const saved = vi.spyOn(demoBackend, 'saveAttachment');
    await toCover();
    await toContent();
    await settle(700);
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    expect(row.coverLook).toBeUndefined();
    expect(refsIn(content)).toEqual([PHOTO]);
    expect(content?.content?.[0]).toMatchObject({ type: 'image', attrs: photo });
    expect(saved).not.toHaveBeenCalled();
  });
});

describe('aucune perte, même avec une écriture lente', () => {
  it('frappe pendant l’écriture puis fiche fermée : l’image reste dans le contenu (sonde S1)', async () => {
    await mount({ cover: OLD });
    const slow = slowMove();
    await act(async () => toContentButton()!.click());
    await settle(10);
    await typeInFiche('frappe');
    close();
    await settle(300);
    slow.release();
    await settle(800);
    expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
    expect(JSON.stringify((await stored()).content)).toContain('frappe');
  });

  it('échange, frappe pendant l’écriture puis fiche fermée : chaque image à un endroit (sonde S11)', async () => {
    await mount({ cover: OLD });
    const slow = slowMove();
    await act(async () => imageCoverAction(editor()!)!(imagePos()));
    await settle(10);
    await typeInFiche('frappe');
    close();
    await settle(300);
    slow.release();
    await settle(800);
    expect(await whereIs(PHOTO)).toEqual({ cover: true, inContent: 0 });
    expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
    expect(JSON.stringify((await stored()).content)).toContain('frappe');
  });

  it(
    'fiche ouverte, écriture de plus de 600 ms : à chaque écriture, l’image est quelque part (sonde S2)',
    { timeout: 10_000 },
    async () => {
      await mount({ cover: OLD });
      // Après chaque écriture du moteur sur cette ligne : où est l'image ?
      const seen: { cover: boolean; inContent: number }[] = [];
      const overs: unknown[] = [];
      const realSet = demoBackend.setRowContent.bind(demoBackend);
      vi.spyOn(demoBackend, 'setRowContent').mockImplementation(async (...args) => {
        const preview = await realSet(...args);
        seen.push(await whereIs(OLD, true));
        return preview;
      });
      // La première écriture du geste attend `release` (écriture lente).
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let first = true;
      const realMove = demoBackend.moveRowImage.bind(demoBackend);
      vi.spyOn(demoBackend, 'moveRowImage').mockImplementation(async (...args) => {
        if (first) {
          first = false;
          await gate;
        }
        if (args[2].over) overs.push(args[2].over.content);
        const moved = await realMove(...args);
        seen.push(await whereIs(OLD, true));
        return moved;
      });
      await act(async () => toContentButton()!.click());
      await settle(10);
      await typeInFiche('frappe');
      await settle(900);
      release();
      await settle(900);
      // La saisie retenue pendant le geste a été écrite par le cœur, geste appliqué.
      expect(overs).toHaveLength(1);
      expect(JSON.stringify(overs[0])).toContain('frappe');
      expect(seen.length).toBeGreaterThan(1);
      expect(seen.every((s) => s.cover || s.inContent > 0)).toBe(true);
      expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
      expect(refsIn(editor()!.getJSON())).toEqual([OLD, PHOTO]);
      expect(JSON.stringify(editor()!.getJSON())).toContain('frappe');
    },
  );

  it(
    'la vue « Pièces jointes » voit chaque fichier cité par la ligne à chaque écriture du geste',
    { timeout: 20_000 },
    async () => {
      // De vraies pièces jointes : l'inventaire ne parle que des fichiers du dossier.
      const save = (name: string) =>
        backend.saveAttachment(new Blob(['x'], { type: 'image/png' }), name);
      const cover = await save('couverture.png');
      const image = await save('image.png');
      await mount({ cover }, doc(text('Avant'), { type: 'image', attrs: { attachment: image } }));
      /** Les deux fichiers, cités par la ligne `r1`, après chaque écriture du moteur. */
      const seen: string[] = [];
      const look = async (when: string) => {
        const inventory = await demoBackend.attachmentInventory();
        for (const id of [cover, image]) {
          const use = inventory.files.find((f) => f.id === id);
          const byRow = use?.citations.some((c) => c.place === 'row' && c.rowId === 'r1');
          if (use?.status !== 'cited' || !byRow) seen.push(`${when} : ${id} ${use?.status}`);
        }
      };
      const realSet = demoBackend.setRowContent.bind(demoBackend);
      vi.spyOn(demoBackend, 'setRowContent').mockImplementation(async (...args) => {
        const preview = await realSet(...args);
        await look('setRowContent');
        return preview;
      });
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let first = true;
      const realMove = demoBackend.moveRowImage.bind(demoBackend);
      vi.spyOn(demoBackend, 'moveRowImage').mockImplementation(async (...args) => {
        if (first) {
          first = false;
          await gate;
        }
        const moved = await realMove(...args);
        await look('moveRowImage');
        return moved;
      });
      // Vers la couverture, avec échange, frappe pendant l'écriture, puis retour et « Annuler ».
      await act(async () => imageCoverAction(editor()!)!(imagePos(image)));
      await settle(10);
      await typeInFiche('frappe');
      await settle(700);
      release();
      await settle(1500);
      await toContent();
      await settle(800);
      await undo();
      await settle(800);
      await look('fin');
      expect(seen).toEqual([]);
      expect(await whereIs(image)).toEqual({ cover: true, inContent: 0 });
      expect(await whereIs(cover)).toEqual({ cover: false, inContent: 1 });
    },
  );

  it('« Annuler » après un changement du contenu : jamais dans un tableau, l’image reste (sonde S20)', async () => {
    const table = {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableCell', content: [text('a')] }] },
        { type: 'tableRow', content: [{ type: 'tableCell', content: [text('c')] }] },
      ],
    };
    const columns = {
      type: 'columns',
      content: [
        { type: 'column', content: [text('Gauche')] },
        { type: 'column', content: [{ type: 'image', attrs: photo }] },
      ],
    };
    await mount({}, doc(columns, table));
    await toCover();
    // Le bloc de colonnes supprimé : le tableau prend sa place, à l'indice où était l'image.
    await act(async () => {
      editor()!.commands.deleteRange({ from: 0, to: editor()!.state.doc.child(0).nodeSize });
    });
    await settle(700);
    await undo();
    const { row, content } = await stored();
    expect(row.cover).toBeUndefined();
    // En tête du document, pas dans une rangée du tableau ; l'éditeur l'a gardée.
    expect(content?.content?.[0]).toMatchObject({ type: 'image', attrs: photo });
    expect(refsIn(editor()!.getJSON())).toEqual([PHOTO]);
    // La frappe suivante l'enregistre telle quelle.
    await typeInFiche('après');
    await settle(700);
    expect(await whereIs(PHOTO)).toEqual({ cover: false, inContent: 1 });
  });

  it('délai dépassé pendant l’écriture du cœur : son issue est attendue, rien n’est perdu (sonde S15)', async () => {
    const delay = rewriteTimeout.ms;
    rewriteTimeout.ms = 300;
    try {
      await mount({ cover: OLD });
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const real = demoBackend.moveRowImage.bind(demoBackend);
      vi.spyOn(demoBackend, 'moveRowImage').mockImplementationOnce(async (...args) => {
        await gate;
        return real(...args);
      });
      await act(async () => toContentButton()!.click());
      await settle(500);
      // Le délai est passé : le geste attend, et le dit ; aucun échec annoncé.
      expect(lastToast()?.message).toMatch(/attend la base de données/);
      expect(useToasts.getState().toasts.some((t) => t.kind === 'error')).toBe(false);
      await typeInFiche('frappe');
      release();
      await settle(900);
      expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
      expect(refsIn(editor()!.getJSON())).toEqual([OLD, PHOTO]);
      expect(host.querySelector('.page-cover')).toBeNull();
      await typeInFiche('encore');
      await settle(700);
      expect(await whereIs(OLD)).toEqual({ cover: false, inContent: 1 });
      expect(JSON.stringify((await stored()).content)).toContain('encore');
    } finally {
      rewriteTimeout.ms = delay;
    }
  });

  /** Renomme la ligne affichée dans `scope` par son champ de titre, puis le quitte. */
  const rename = async (scope: HTMLElement, title: string) => {
    const field = scope.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
    await act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        field,
        title,
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => field.blur());
  };

  it('la ligne renommée dans la fiche pendant l’écriture garde son nouveau titre (sonde S13)', async () => {
    await mount();
    const slow = slowMove();
    await act(async () => imageCoverAction(editor()!)!(imagePos()));
    await settle(10);
    await rename(host, 'Club photo renommé');
    await settle(700);
    slow.release();
    await settle(900);
    const { row } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(row.cells.t).toBe('Club photo renommé');
    expect(host.querySelector<HTMLTextAreaElement>('textarea.page-title')!.value).toBe(
      'Club photo renommé',
    );
  });

  it('la même ligne renommée depuis une autre vue pendant l’écriture garde son titre (sonde S14)', async () => {
    await mount();
    const other = await show('r1');
    await settle(80);
    const slow = slowMove();
    await act(async () => imageCoverAction(editor()!)!(imagePos()));
    await settle(10);
    await rename(other, 'Renommé ailleurs');
    await settle(700);
    slow.release();
    await settle(900);
    const { row } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(row.cells.t).toBe('Renommé ailleurs');
  });

  it('le cœur refuse : rien ne bouge, ni à l’écran ni en base, et le message le dit', async () => {
    await mount();
    vi.spyOn(demoBackend, 'moveRowImage').mockRejectedValueOnce(new Error('disque plein'));
    await toCover();
    expect(await whereIs(PHOTO)).toEqual({ cover: false, inContent: 1 });
    expect(refsIn(editor()!.getJSON())).toEqual([PHOTO]);
    expect(host.querySelector('.page-cover')).toBeNull();
    expect(lastToast()).toMatchObject({
      kind: 'error',
      message: 'L’image n’a pas été déplacée : disque plein',
    });
    // La fiche n'est pas restée gelée.
    expect(editor()!.isEditable).toBe(true);
  });

  it('une autre vue de la même base ne remet pas la ligne d’avant (point 4)', async () => {
    await mount();
    // Une seconde vue de la base, ouverte avant le geste, sur l'autre ligne.
    const other = await show('r2');
    await settle(50);
    await toCover();
    // Elle modifie la base (titre de sa ligne) : la base entière part de sa mémoire.
    const title = other.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
    await act(async () => {
      title.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        title,
        'Potager renommé',
      );
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => title.blur());
    await settle(800);
    const { row } = await stored();
    expect(row.cover).toBe(PHOTO);
    expect(((await backend.getPage(id)).content as { rows: Row[] }).rows[1].cells.t).toBe(
      'Potager renommé',
    );
  });
});

describe('clavier et bouton', () => {
  const WEB = 'https://exemple.org/a.jpg';
  const WEB2 = 'https://exemple.org/b.jpg';
  const imageAt = (src: string): JSONContent => ({ type: 'image', attrs: { src } });

  it('Tab sur une image sélectionnée va à son bouton, pas à celui d’une autre image', async () => {
    await mount(
      {},
      doc(imageAt(WEB), text('Entre'), {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [text('Premier')] },
          // Le second élément peut être décalé : Tab le ferait sans le raccourci de l'image.
          { type: 'listItem', content: [text('Élément'), imageAt(WEB2)] },
        ],
      }),
    );
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.image-actions button')];
    expect(buttons()).toHaveLength(2);
    // La seconde image, dans un élément de liste : Tab ne décale pas l'élément.
    const before = JSON.stringify(editor()!.getJSON());
    await act(async () => {
      editor()!.chain().setNodeSelection(imagePos(WEB2)).focus().run();
    });
    await act(async () => {
      editor()!.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }),
      );
    });
    await settle(10);
    expect(document.activeElement).toBe(buttons()[1]);
    expect(JSON.stringify(editor()!.getJSON())).toBe(before);
  });

  it('dans une cellule de tableau, Tab va aussi au bouton de l’image, pas à la cellule suivante', async () => {
    await mount(
      {},
      doc({
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [text('Photo'), imageAt(WEB)] },
              { type: 'tableCell', content: [text('Suivante')] },
            ],
          },
        ],
      }),
    );
    await act(async () => {
      editor()!.chain().setNodeSelection(imagePos(WEB)).focus().run();
    });
    await act(async () => {
      editor()!.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }),
      );
    });
    await settle(10);
    expect(document.activeElement).toBe(host.querySelector('.image-actions button'));
    expect(editor()!.state.selection).toBeInstanceOf(NodeSelection);
  });

  it('fiche en lecture seule : pas d’entrée dans le menu, et le bouton de la couverture ne fait rien', async () => {
    await mount({ cover: OLD }, doc(imageAt(WEB)));
    const move = vi.spyOn(demoBackend, 'moveRowImage');
    act(() => editor()!.setEditable(false, false));
    await act(async () => host.querySelector<HTMLButtonElement>('.image-actions button')!.click());
    // Seules les entrées qui ne modifient rien restent dans le menu de l'image.
    const labels = (useMenu.getState().menu?.items ?? []).flatMap((item) =>
      item && typeof item === 'object' ? [item.label] : [],
    );
    expect(labels).toEqual(['Enregistrer sous…', "Copier l'image", 'Ouvrir en grand']);
    act(() => useMenu.getState().hide());
    await act(async () => toContentButton()!.click());
    await settle(100);
    expect(move).not.toHaveBeenCalled();
    expect(await whereIs(OLD)).toEqual({ cover: true, inContent: 0 });
    act(() => editor()!.setEditable(true, false));
  });

  it('« Mettre en couverture » dans le menu de chaque image ; éteinte, avec sa raison, pour http:', async () => {
    await mount({}, doc(imageAt(WEB), imageAt(DATA), imageAt('http://exemple.org/c.jpg')));
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.image-actions button')];
    expect(buttons).toHaveLength(3);
    const entries = [];
    for (const button of buttons) {
      await act(async () => button.click());
      const items = useMenu.getState().menu?.items ?? [];
      const entry = items.find(
        (item): item is MenuEntry =>
          !!item && typeof item === 'object' && item.label.startsWith('Mettre en couverture'),
      );
      entries.push(entry && [entry.label, !!entry.disabled]);
      act(() => useMenu.getState().hide());
    }
    // Adresse `https:` et image intégrée : l'entrée est là, allumée. Adresse `http:` : éteinte.
    expect(entries).toEqual([
      ['Mettre en couverture', false],
      ['Mettre en couverture', false],
      ['Mettre en couverture : adresse http: non sécurisée', true],
    ]);
  });

  it('l’entrée du menu fait le geste', async () => {
    await mount({}, doc(text('Avant'), imageAt(WEB)));
    await act(async () => host.querySelector<HTMLButtonElement>('.image-actions button')!.click());
    const entry = (useMenu.getState().menu?.items ?? []).find(
      (item): item is MenuEntry =>
        !!item && typeof item === 'object' && item.label === 'Mettre en couverture',
    )!;
    await act(async () => {
      useMenu.getState().hide();
      entry.onClick!();
    });
    await settle(80);
    expect(await whereIs(WEB)).toEqual({ cover: true, inContent: 0 });
  });
});
