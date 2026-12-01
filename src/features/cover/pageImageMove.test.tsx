// Image déplacée entre le contenu d'une page ordinaire et sa couverture, geste complet : vraie
// page (`PageView`), vrai éditeur de document, moteur de démonstration. Le cœur fait le
// déplacement (`movePageImage`) ; la page est gelée pendant ce temps, puis rechargée.
import type { Editor } from '@tiptap/core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageView } from '@/app/PageView';
import { useMenu, type MenuEntry } from '@/bestiaire/contextMenu';
import { pageEditor } from '@/features/editor/activeEditor';
import { paragraph, settle, typeCaption } from '@/features/lighten/testEditors';
import { isAttachmentId } from '@/lib/attachmentId';
import { backend } from '@/lib/backend';
import { demoBackend } from '@/lib/backend/demo';
import type { PageCover } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { pageMoveToContent, pageMoveToCover, undoToContent, undoToCover } from './pageImageMove';

// Une vraie pièce jointe du moteur : une image introuvable n'a pas d'entrée allumée.
let PHOTO = '';
const WEB = 'https://exemple.org/ancienne.jpg';
const DATA = 'data:image/png;base64,iVBORw0KGgo=';
const image = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });
const photoAttrs = () => ({
  attachment: PHOTO,
  alt: 'Quais',
  caption: 'Au lever du jour',
  width: 60,
});
/** Le bloc image de la pièce jointe d'essai. */
const photo = () => image(photoAttrs());
const doc = (...content: unknown[]) => ({ type: 'doc', content });

let id = '';
let host: HTMLDivElement;
let cleanup = () => {};

/** Une page ordinaire avec ce contenu et cette couverture, ouverte comme dans l'application. */
async function open(content: unknown, cover: PageCover | null = null) {
  const created = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Carnet de bord', icon: null },
    null,
  );
  id = created.id;
  await backend.updatePage(id, { content, ...(cover ? { cover } : {}) });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
  // `main` : le focus rendu à la page y cherche sa surface de contenu (`app/focus.ts`).
  const main = document.body.appendChild(document.createElement('main'));
  main.className = 'main';
  host = main.appendChild(document.createElement('div'));
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    main.remove();
  };
  await act(async () => root.render(<PageView />));
  await loaded();
}

/** L'éditeur du document est monté et son contenu enregistré (amorce du moteur de démonstration). */
async function loaded() {
  for (let i = 0; i < 100 && !pageEditor()?.isInitialized; i++) await settle(20);
  await settle(750);
}

beforeAll(async () => {
  PHOTO = await backend.saveAttachment(new Blob(['octets'], { type: 'image/jpeg' }), 'quais.jpg');
});
beforeEach(() => {
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  act(() => useMenu.getState().hide());
  cleanup();
  vi.restoreAllMocks();
});

const editor = () => pageEditor() as Editor;
const refsIn = (content: unknown) =>
  [...JSON.stringify(content ?? null).matchAll(/"(?:attachment|src)":"([^"]+)"/g)].map((m) => m[1]);
/** Ce qui est enregistré pour la page : sa couverture et les images de son contenu, dans l'ordre. */
const stored = async () => {
  const page = await backend.getPage(id);
  return { cover: page.cover ?? null, refs: refsIn(page.content), content: page.content };
};
const lastToast = () => useToasts.getState().toasts.at(-1);
const banner = () => host.querySelector<HTMLElement>('.page-cover');
const toContentButton = () =>
  host.querySelector<HTMLButtonElement>(
    '.page-cover .cover-actions button[aria-label="Déplacer dans le contenu"]',
  );
/** Entrées du menu de la n-ième image du document. */
async function menuOf(index = 0) {
  const button = host.querySelectorAll<HTMLButtonElement>('.image-actions button')[index];
  await act(async () => button.click());
  const items = (useMenu.getState().menu?.items ?? []).filter(
    (item): item is MenuEntry => !!item && typeof item === 'object',
  );
  act(() => useMenu.getState().hide());
  return items;
}
/** « Mettre en couverture », par le menu de l'image. */
async function toCover(index = 0) {
  const entry = (await menuOf(index)).find((item) => item.label === 'Mettre en couverture')!;
  expect(entry?.disabled).toBeFalsy();
  await act(async () => entry.onClick!());
  await loaded();
}
async function toContent() {
  expect(toContentButton()).toBeTruthy();
  await act(async () => toContentButton()!.click());
  await loaded();
}
async function undo() {
  await act(async () => lastToast()!.action!.run());
  await loaded();
}

describe('page ordinaire : du contenu vers la couverture', () => {
  it('l’entrée du menu met l’image en couverture, et elle quitte le contenu', async () => {
    await open(doc(paragraph('Avant'), photo(), paragraph('Après')));
    expect(banner()).toBeNull();
    const before = editor();
    await toCover();
    const { cover, refs } = await stored();
    // Légende, texte de remplacement et largeur suivent la couverture, pour son retour.
    expect(cover).toEqual({
      type: 'image',
      value: PHOTO,
      image: { alt: 'Quais', caption: 'Au lever du jour', width: 60 },
    });
    expect(refs).toEqual([]);
    // La page est rechargée : un éditeur neuf, sans l'image, et le bandeau.
    expect(editor()).not.toBe(before);
    expect(editor().isEditable).toBe(true);
    expect(refsIn(editor().getJSON())).toEqual([]);
    expect(banner()).toBeTruthy();
    expect(lastToast()?.message).toBe('Image mise en couverture.');
    // Le focus n'est pas retombé sur `<body>` (docs/UI.md §4).
    expect(document.activeElement).not.toBe(document.body);
  });

  it('« Annuler » remet l’image à sa place, avec ce qu’elle avait', async () => {
    await open(doc(paragraph('Avant'), photo(), paragraph('Après')));
    await toCover();
    await undo();
    const { cover, content } = await stored();
    expect(cover).toBeNull();
    const blocks = (content as { content: { type: string; attrs?: unknown }[] }).content;
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(blocks[1].attrs).toMatchObject(photoAttrs());
    expect(banner()).toBeNull();
    expect(refsIn(editor().getJSON())).toEqual([PHOTO]);
    // Une seconde fois : plus rien à annuler, et c'est dit.
    await act(async () =>
      useToasts
        .getState()
        .toasts.find((t) => t.action)!
        .action!.run(),
    );
    await settle(200);
    expect(lastToast()?.message).toMatch(/Rien à annuler/);
    expect((await stored()).refs).toEqual([PHOTO]);
  });

  it('image intégrée (data:) d’une page : elle devient la couverture, en pièce jointe', async () => {
    await open(doc(paragraph('Avant'), image({ src: DATA, caption: 'Phare' })));
    await toCover();
    const { cover, refs, content } = await stored();
    expect(cover?.type).toBe('image');
    expect(isAttachmentId(cover!.value)).toBe(true);
    expect(cover!.image).toEqual({ caption: 'Phare' });
    expect(refs).toEqual([]);
    // Plus aucune `data:` dans la page ; le fichier est cité par elle.
    expect(JSON.stringify([cover, content])).not.toContain('data:');
    const file = (await demoBackend.attachmentInventory()).files.find((f) => f.id === cover!.value);
    expect(file?.status).toBe('cited');
    // Le bandeau montre la pièce jointe, par l'adresse que donne le moteur.
    await settle(50);
    expect(banner()!.style.backgroundImage).toContain('blob:');
    // « Annuler » : elle revient dans le contenu, en pièce jointe.
    await undo();
    const back = await stored();
    expect(back.cover).toBeNull();
    expect(back.refs).toEqual([cover!.value]);
  });

  it('une image de couverture déjà là prend sa place ; « Annuler » rend les deux', async () => {
    const old: PageCover = { type: 'image', value: WEB, y: 20, height: 'small', title: true };
    await open(doc(paragraph('Avant'), photo()), old);
    await toCover();
    const { cover, refs } = await stored();
    // La hauteur du bandeau et le titre posé dessus restent ; l'image est centrée.
    expect(cover).toMatchObject({ type: 'image', value: PHOTO, height: 'small', title: true });
    expect(cover!.y).toBeUndefined();
    expect(refs).toEqual([WEB]);
    expect(lastToast()?.message).toMatch(/l’ancienne couverture a pris sa place/);
    await undo();
    const back = await stored();
    expect(back.cover).toMatchObject(old);
    expect(back.refs).toEqual([PHOTO]);
  });

  it('un dégradé est remplacé, et « Annuler » le rend', async () => {
    const gradient: PageCover = { type: 'gradient', value: 'aurore', height: 'large' };
    await open(doc(photo(), paragraph('Après')), gradient);
    await toCover();
    expect((await stored()).cover).toMatchObject({ type: 'image', value: PHOTO, height: 'large' });
    await undo();
    const back = await stored();
    expect(back.cover).toEqual(gradient);
    expect(back.refs).toEqual([PHOTO]);
  });

  it('adresse http: : l’entrée reste, éteinte, avec sa raison', async () => {
    await open(doc(image({ src: 'http://exemple.org/c.jpg' }), photo()));
    const labels = (await menuOf(0)).map((item) => [item.label, !!item.disabled]);
    expect(labels).toContainEqual(['Mettre en couverture : adresse http: non sécurisée', true]);
    expect((await menuOf(1)).map((item) => item.label)).toContain('Mettre en couverture');
  });
});

describe('page ordinaire : de la couverture vers le contenu', () => {
  it('le bouton du bandeau met l’image en tête du contenu, avec ce qui avait été gardé', async () => {
    await open(doc(paragraph('Texte')), {
      type: 'image',
      value: PHOTO,
      y: 30,
      image: { caption: 'Au lever du jour', width: 60 },
    });
    await toContent();
    const { cover, content } = await stored();
    expect(cover).toBeNull();
    const [first] = (content as { content: { type: string; attrs: unknown }[] }).content;
    expect(first.type).toBe('image');
    expect(first.attrs).toMatchObject({
      attachment: PHOTO,
      caption: 'Au lever du jour',
      width: 60,
    });
    expect(banner()).toBeNull();
    expect(lastToast()?.message).toBe('Couverture déplacée en tête du contenu.');
    expect(document.activeElement).not.toBe(document.body);
    // « Annuler » : la couverture revient, avec son cadrage.
    await undo();
    const back = await stored();
    expect(back.cover).toMatchObject({ type: 'image', value: PHOTO, y: 30 });
    expect(back.refs).toEqual([]);
  });

  it('une couverture importée (data:) entre dans le contenu en pièce jointe', async () => {
    await open(doc(paragraph('Texte')), { type: 'image', value: DATA, y: 50 });
    await toContent();
    const { cover, refs, content } = await stored();
    expect(cover).toBeNull();
    expect(refs).toHaveLength(1);
    expect(isAttachmentId(refs[0])).toBe(true);
    expect(JSON.stringify(content)).not.toContain('data:');
  });

  it('pas de bouton pour un dégradé, ni sur une page qui n’est pas un document', async () => {
    await open(doc(paragraph('Texte')), { type: 'gradient', value: 'aurore' });
    expect(banner()).toBeTruthy();
    expect(toContentButton()).toBeNull();
  });
});

describe('page ordinaire : rien ne se perd', () => {
  it('le cœur refuse ou échoue : rien ne bouge, la page reste modifiable, c’est dit', async () => {
    await open(doc(paragraph('Avant'), photo()));
    const before = editor();
    vi.spyOn(demoBackend, 'movePageImage').mockRejectedValue(new Error('disque plein'));
    const entry = (await menuOf()).find((item) => item.label === 'Mettre en couverture')!;
    await act(async () => entry.onClick!());
    await settle(200);
    expect(await stored()).toMatchObject({ cover: null, refs: [PHOTO] });
    // Ni rechargée ni gelée : le même éditeur, de nouveau modifiable.
    expect(editor()).toBe(before);
    expect(editor().isEditable).toBe(true);
    expect(refsIn(editor().getJSON())).toEqual([PHOTO]);
    expect(lastToast()).toMatchObject({ kind: 'error' });
    expect(lastToast()!.message).toMatch(/L’image n’a pas été déplacée : disque plein/);
  });

  it('une couverture changée entre-temps refuse le geste, sans rien écraser', async () => {
    await open(doc(paragraph('Avant'), photo()));
    // Posée ailleurs (autre appareil, autre fenêtre) sans que cette page l'ait vue.
    const other: PageCover = { type: 'gradient', value: 'lagon' };
    await demoBackend.updatePage(id, { cover: other });
    const entry = (await menuOf()).find((item) => item.label === 'Mettre en couverture')!;
    await act(async () => entry.onClick!());
    await settle(200);
    expect(await stored()).toMatchObject({ cover: other, refs: [PHOTO] });
    expect(lastToast()!.message).toMatch(/a changé entre-temps/);
  });

  it('ce qui est saisi pendant le geste est gardé, et l’image ne revient pas dans le contenu', async () => {
    await open(doc(paragraph('Avant'), photo(), image({ src: WEB, caption: 'Autre' })));
    const real = demoBackend.movePageImage.bind(demoBackend);
    vi.spyOn(demoBackend, 'movePageImage').mockImplementation(async (...args) => {
      // La page est gelée ; la légende d'une image est un champ que la lecture seule n'arrête pas.
      const captions = host.querySelectorAll<HTMLInputElement>('input.image-caption');
      expect(captions).toHaveLength(2);
      await typeCaption(
        captions[1].closest<HTMLElement>('.image-block')!,
        'Tapée pendant le geste',
      );
      // L'enregistrement de cette frappe est retenu par le gel : rien n'est parti.
      await settle(700);
      return real(...args);
    });
    const save = vi.spyOn(demoBackend, 'saveDoc');
    const entry = (await menuOf(0)).find((item) => item.label === 'Mettre en couverture')!;
    await act(async () => entry.onClick!());
    await loaded();
    const { cover, refs, content } = await stored();
    expect(cover).toMatchObject({ type: 'image', value: PHOTO });
    expect(refs).toEqual([WEB]);
    expect(JSON.stringify(content)).toContain('Tapée pendant le geste');
    // Le JSON d'avant le geste, qui portait encore l'image, n'a jamais été écrit après lui.
    for (const [, , written] of save.mock.calls) expect(refsIn(written)).not.toContain(PHOTO);
  });

  it('document en lecture seule : ni entrée dans le menu, ni geste depuis le bandeau', async () => {
    await open(doc(paragraph('Avant'), photo()), { type: 'image', value: WEB });
    const move = vi.spyOn(demoBackend, 'movePageImage');
    act(() => editor().setEditable(false, false));
    expect((await menuOf()).map((item) => item.label)).toEqual([
      'Enregistrer sous…',
      "Copier l'image",
      'Ouvrir en grand',
    ]);
    await act(async () => toContentButton()!.click());
    await settle(100);
    expect(move).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ cover: { value: WEB }, refs: [PHOTO] });
    act(() => editor().setEditable(true, false));
  });
});

describe('page ordinaire : le geste voulu', () => {
  const kept = { alt: 'Quais', caption: 'Au lever du jour', width: 60 };

  it('vers la couverture : pièce jointe, adresse https:, image intégrée ; pas une adresse http:', () => {
    expect(pageMoveToCover(null, { attachment: PHOTO, ...kept }, [1])).toEqual({
      expect: [null],
      take: { value: PHOTO, path: [1] },
      put: null,
      cover: { type: 'image', value: PHOTO, image: kept },
    });
    expect(pageMoveToCover(null, { src: WEB }, [0])?.cover).toEqual({ type: 'image', value: WEB });
    expect(pageMoveToCover(null, { src: DATA }, [0])?.take).toEqual({ value: DATA, path: [0] });
    expect(pageMoveToCover(null, { src: 'http://exemple.org/a.jpg' }, [0])).toBeNull();
    expect(pageMoveToCover(null, { src: null }, [0])).toBeNull();
  });

  it('une image de couverture déjà là s’échange ; la même image ne s’échange pas', () => {
    const old: PageCover = { type: 'image', value: WEB, y: 20, image: { caption: 'Vieille' } };
    const swap = pageMoveToCover(old, { attachment: PHOTO }, [2])!;
    expect(swap.expect).toEqual([old]);
    expect(swap.put).toEqual({
      node: { type: 'image', attrs: { src: WEB, caption: 'Vieille' } },
      path: [2],
    });
    const same: PageCover = { type: 'image', value: PHOTO, y: 20 };
    const again = pageMoveToCover(same, { attachment: PHOTO }, [0])!;
    expect(again.put).toBeNull();
    // Déjà cette image : son cadrage reste.
    expect(again.cover).toEqual({ type: 'image', value: PHOTO, y: 20 });
  });

  it('vers le contenu : seulement une image de couverture', () => {
    expect(pageMoveToContent(null)).toBeNull();
    expect(pageMoveToContent({ type: 'color', value: 'teal' })).toBeNull();
    const cover: PageCover = { type: 'image', value: PHOTO, image: kept };
    expect(pageMoveToContent(cover)).toEqual({
      expect: [cover],
      take: null,
      put: { node: { type: 'image', attrs: { attachment: PHOTO, ...kept } }, path: [0] },
      cover: null,
    });
  });

  it('« Annuler » ne fait rien si la couverture ou l’image a changé depuis', () => {
    const written: PageCover = { type: 'image', value: PHOTO };
    const moved = { cover: written, put: null };
    const content = doc(paragraph('Texte'));
    // La couverture a été changée, ou retirée.
    expect(
      undoToCover({ cover: { type: 'image', value: WEB }, content }, moved, null, [0]),
    ).toBeNull();
    expect(undoToCover({ cover: null, content }, moved, null, [0])).toBeNull();
    expect(undoToCover({ cover: written, content }, moved, null, [1])).toMatchObject({
      take: null,
      put: { path: [1] },
      cover: null,
    });
    // Vers le contenu : la page a repris une couverture, ou l'image a quitté le contenu.
    const back = { cover: null, put: PHOTO };
    const withImage = doc(image({ attachment: PHOTO }));
    expect(undoToContent({ cover: written, content: withImage }, back, written)).toBeNull();
    expect(undoToContent({ cover: null, content }, back, written)).toBeNull();
    expect(undoToContent({ cover: null, content: withImage }, back, { ...written, y: 30 })).toEqual(
      {
        expect: [null],
        take: { value: PHOTO, path: [0] },
        put: null,
        cover: { ...written, y: 30 },
      },
    );
  });
});
