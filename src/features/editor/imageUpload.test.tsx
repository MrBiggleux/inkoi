// Images ajoutées à la main (ADR 0020 §2, lot M1.3) : par le bloc image (commande « / »), par
// collage et par glisser-déposer, elles vont en pièces jointes ; l'éditeur n'écrit plus de `data:`.
import { Editor, type JSONContent } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firstImage } from '@/features/database/cardImage';
import type { AttachmentRef } from '@/lib/attachments';
import { useToasts } from '@/store/toasts';
import { documentExtensions } from './extensions';
import { forgetClipboardImages, warmClipboardImage } from './imageClipboard';
import { FileDrop } from './media';

// Le moteur est remplacé : on compte ce qu'il enregistre, et il peut refuser.
const { saveAttachment, attachmentUrl } = vi.hoisted(() => ({
  saveAttachment: vi.fn<(file: File) => Promise<AttachmentRef>>(),
  attachmentUrl: vi.fn<(id: string) => Promise<string>>(),
}));
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  saveAttachment,
  attachmentUrl,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne mesure rien : ProseMirror demande ces rectangles pour suivre le curseur après un
// Annuler. Des rectangles vides lui suffisent.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const address = (id: string) => `asset://localhost/attachments/${id}`;
const file = (name: string, type: string, size = 2048) =>
  new File([new Uint8Array(size)], name, { type });

const image = (attrs: Record<string, unknown>): JSONContent => ({ type: 'image', attrs });
const paragraph = (value: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

/** Blocs du document, attributs nuls et identifiants de bloc retirés. */
function blocks(editor: Editor) {
  return (editor.getJSON().content ?? []).map((node) => {
    const attrs = Object.fromEntries(
      Object.entries(node.attrs ?? {}).filter(([key, value]) => value != null && key !== 'blockId'),
    );
    const text = (node.content ?? [])
      .map((child) => (child as { text?: string }).text ?? '')
      .join('');
    return { type: node.type, ...(text && { text }), ...(Object.keys(attrs).length && { attrs }) };
  });
}

/** Aucune image incorporée nulle part dans le contenu enregistré. */
const hasDataImage = (editor: Editor) => JSON.stringify(editor.getJSON()).includes('data:image');

let host: HTMLDivElement;
let editors: Editor[];
let unmounts: (() => void)[];
let serial: number;

async function mount(content: JSONContent) {
  const editor = new Editor({ extensions: documentExtensions('page'), content });
  editors.push(editor);
  // Un conteneur par éditeur : deux pages peuvent être ouvertes dans le même test.
  const root = createRoot(host.appendChild(document.createElement('div')));
  unmounts.push(() => act(() => root.unmount()));
  await act(async () => {
    root.render(<EditorContent editor={editor} />);
  });
  return editor;
}

/** Laisse passer les promesses en cours (préparation, enregistrement, adresse). */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await new Promise((done) => setTimeout(done, 0));
  });

const errors = () =>
  useToasts
    .getState()
    .toasts.filter((toast) => toast.kind === 'error')
    .map((toast) => toast.message);

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  editors = [];
  unmounts = [];
  serial = 0;
  useToasts.setState({ toasts: [] });
  forgetClipboardImages();
  saveAttachment.mockReset();
  saveAttachment.mockImplementation(async (saved) => ({
    // Comme le moteur : `uuid.ext`, l'extension étant celle du nom enregistré.
    id: `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}.${saved.name.split('.').pop()}`,
    name: saved.name,
    mime: saved.type,
    size: saved.size,
  }));
  attachmentUrl.mockReset();
  attachmentUrl.mockImplementation(async (id) => address(id));
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width: 800, height: 400, close: vi.fn() })),
  );
});
afterEach(() => {
  unmounts.forEach((unmount) => unmount());
  editors.forEach((editor) => editor.destroy());
  host.remove();
  vi.unstubAllGlobals();
});

/** Dépose un fichier dans la zone d'import du bloc image vide. */
function dropInBlock(dropped: File) {
  const zone = host.querySelector<HTMLElement>('.media-drop')!;
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [dropped], types: ['Files'] } });
  act(() => {
    zone.dispatchEvent(event);
  });
}

describe('bloc image (commande « / »)', () => {
  it('enregistre l’image en pièce jointe et la cite, sans rien écrire en `data:`', async () => {
    const editor = await mount(doc(paragraph('Avant'), image({ src: null })));
    let saved!: (ref: AttachmentRef) => void;
    saveAttachment.mockImplementationOnce(
      (sent) =>
        new Promise((done) => {
          saved = () => done({ id: 'a1.png', name: sent.name, mime: sent.type, size: sent.size });
        }),
    );
    dropInBlock(file('Phare du matin.png', 'image/png'));
    await settle();
    // Pendant l'enregistrement : le bloc est toujours là, il dit qu'il travaille, et le document
    // tient la sélection sur lui (le focus, lui, se vérifie dans un vrai navigateur : jsdom ne
    // donne pas le focus à une zone modifiable).
    expect(host.querySelector('.media-drop.loading[role="status"]')).not.toBeNull();
    expect(blocks(editor).slice(0, 2)).toEqual([
      { type: 'paragraph', text: 'Avant' },
      { type: 'image' },
    ]);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);

    saved({} as AttachmentRef);
    await settle();
    expect(blocks(editor)[1]).toEqual({
      type: 'image',
      attrs: { attachment: 'a1.png', alt: 'Phare du matin', ratio: 0.5 },
    });
    expect(hasDataImage(editor)).toBe(false);
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    const [sent] = saveAttachment.mock.calls[0];
    expect([sent.name, sent.type, sent.size]).toEqual(['Phare du matin.png', 'image/png', 2048]);
    // Affichée tout de suite par son adresse, avec sa légende à remplir.
    const img = host.querySelector<HTMLImageElement>('.image-block img')!;
    expect(img.getAttribute('src')).toBe(address('a1.png'));
    expect(host.querySelector('.image-caption')).not.toBeNull();
    expect(host.querySelector('.media-drop')).toBeNull();
  });

  it('s’annule et se rétablit : la pièce jointe reste, le bloc la retrouve', async () => {
    const editor = await mount(doc(image({ src: null })));
    dropInBlock(file('plan.png', 'image/png'));
    await settle();
    const attached = blocks(editor)[0];
    expect(attached.attrs).toMatchObject({ alt: 'plan' });
    act(() => {
      editor.commands.undo();
    });
    expect(blocks(editor)[0]).toEqual({ type: 'image' });
    act(() => {
      editor.commands.redo();
    });
    expect(blocks(editor)[0]).toEqual(attached);
    expect(saveAttachment).toHaveBeenCalledTimes(1);
  });

  it('laisse le document intact et le dit quand le moteur refuse le fichier', async () => {
    const editor = await mount(doc(paragraph('Avant'), image({ src: null })));
    // Première transaction : l'éditeur ajoute son paragraphe de fin, comme à tout clic.
    act(() => {
      editor.commands.focus('start');
    });
    const before = blocks(editor);
    expect(before[1]).toEqual({ type: 'image' });
    saveAttachment.mockRejectedValueOnce(new Error('disque plein'));
    dropInBlock(file('photo.jpg', 'image/jpeg'));
    await settle();
    expect(blocks(editor)).toEqual(before);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]).toContain('disque plein');
    // La zone d'import est revenue : on peut réessayer.
    expect(host.querySelector('.media-drop:not(.loading)')).not.toBeNull();
  });

  it('refuse un fichier qui n’est pas une image, sans rien enregistrer', async () => {
    const editor = await mount(doc(image({ src: null })));
    dropInBlock(file('notes.txt', 'text/plain'));
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(blocks(editor)[0]).toEqual({ type: 'image' });
    expect(errors()).toHaveLength(1);
  });
});

describe('fichiers collés ou déposés', () => {
  const { onPaste, onDrop } = FileDrop.options;

  it('collés : l’image en bloc image, le reste en bloc fichier, tous en pièces jointes', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    onPaste?.(
      editor,
      [file('image', 'image/png'), file('Devis.pdf', 'application/pdf')],
      undefined,
    );
    await settle();
    // Les deux blocs sont là, dans l'ordre des fichiers (avant ce lot, seul le dernier restait).
    expect(blocks(editor).slice(1, 3)).toEqual([
      // Une image collée s'appelle « image » : l'extension de la pièce jointe vient de son type.
      {
        type: 'image',
        attrs: { attachment: expect.stringMatching(/\.png$/), alt: 'image', ratio: 0.5 },
      },
      {
        type: 'attachment',
        attrs: {
          id: expect.stringMatching(/\.pdf$/),
          name: 'Devis.pdf',
          mime: 'application/pdf',
          size: 2048,
          record: false,
        },
      },
    ]);
    // Un seul pas d'historique pour tout le collage.
    act(() => {
      editor.commands.undo();
    });
    expect(blocks(editor)).toEqual([{ type: 'paragraph', text: 'Avant' }]);
    expect(hasDataImage(editor)).toBe(false);
  });

  it('déposés à un endroit de la page', async () => {
    const editor = await mount(doc(paragraph('Un'), paragraph('Deux')));
    onDrop?.(editor, [file('carte.webp', 'image/webp')], 4);
    await settle();
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Un', 'image', 'Deux']);
    expect(blocks(editor)[1].attrs).toMatchObject({ alt: 'carte' });
  });

  it('un fichier refusé n’est pas inséré, les autres le sont', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    saveAttachment.mockRejectedValueOnce(new Error('refusé'));
    onPaste?.(editor, [file('un.png', 'image/png'), file('deux.png', 'image/png')], undefined);
    await settle();
    const images = blocks(editor).filter((b) => b.type === 'image');
    expect(images.map((b) => b.attrs?.alt)).toEqual(['deux']);
    expect(errors()[0]).toContain('un.png');
  });
});

describe('de l’éditeur au cœur', () => {
  it('le nœud inséré a la forme du cas partagé que le cœur enregistre au schéma 2', async () => {
    // `crates/inkoi-core/tests/ydoc_cases.rs` lit ce cas tel que `y-tiptap` l'écrit, l'enregistre
    // par `save_doc` et vérifie le schéma 2 de la page et le format 2 de son journal.
    const { cases } = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/ydoc_cases.json'),
        'utf8',
      ),
    ) as { cases: { name: string; input: JSONContent }[] };
    const shared = cases.find((c) => c.name === 'image en pièce jointe')!.input.content![0];
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    FileDrop.options.onPaste?.(editor, [file('IMG_0042.jpg', 'image/jpeg')], undefined);
    await settle();
    const inserted = blocks(editor).find((b) => b.type === 'image')!;
    expect(inserted.type).toBe(shared.type);
    // Mêmes attributs que le cas (qui porte en plus une légende et une largeur), aucune adresse.
    const known = Object.keys(shared.attrs ?? {});
    expect(Object.keys(inserted.attrs ?? {}).every((key) => known.includes(key))).toBe(true);
    expect(inserted.attrs).toEqual({
      attachment: expect.stringMatching(/\.jpg$/),
      alt: 'IMG_0042',
      ratio: 0.5,
    });
    expect(shared.attrs).not.toHaveProperty('src');
  });
});

describe('contenu collé (HTML)', () => {
  const paste = (editor: Editor, html: string) =>
    act(() => {
      // jsdom n'a pas `ClipboardEvent` : l'évènement n'est lu que par les greffons de collage.
      editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    });

  it('une image `data:` devient une pièce jointe, avec sa légende, en un seul pas', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(
      editor,
      `<p>Texte collé</p><img src="${PNG}" alt="Schéma" data-caption="Le schéma" data-width="60">`,
    );
    // Rien n'entre dans le document tant que l'image n'est pas enregistrée.
    expect(hasDataImage(editor)).toBe(false);
    await settle();
    expect(hasDataImage(editor)).toBe(false);
    const pasted = blocks(editor);
    expect(pasted.find((b) => b.type === 'image')).toEqual({
      type: 'image',
      attrs: {
        attachment: expect.stringMatching(/\.png$/),
        alt: 'Schéma',
        caption: 'Le schéma',
        width: 60,
        ratio: 0.5,
      },
    });
    expect(JSON.stringify(pasted)).toContain('Texte collé');
    // Un seul Annuler retire tout le collage.
    act(() => {
      editor.commands.undo();
    });
    expect(blocks(editor)).toEqual([{ type: 'paragraph', text: 'Avant' }]);
  });

  it('une image refusée par le moteur devient un bloc image vide : le reste du collage arrive', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    saveAttachment.mockRejectedValueOnce(new Error('disque plein'));
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma">`);
    await settle();
    expect(hasDataImage(editor)).toBe(false);
    expect(blocks(editor).find((b) => b.type === 'image')).toEqual({
      type: 'image',
      attrs: { alt: 'Schéma' },
    });
    expect(JSON.stringify(blocks(editor))).toContain('Texte collé');
    expect(errors()[0]).toContain('disque plein');
  });

  it('une image par son adresse reste une adresse', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, '<img src="https://exemple.org/photo.jpg" alt="Photo">');
    await settle();
    expect(blocks(editor).find((b) => b.type === 'image')?.attrs).toEqual({
      src: 'https://exemple.org/photo.jpg',
      alt: 'Photo',
    });
    expect(saveAttachment).not.toHaveBeenCalled();
  });
});

describe('page existante', () => {
  it('garde ses images `data:` : rien n’est converti à l’ouverture ni à la saisie', async () => {
    const content = doc(
      paragraph('Avant'),
      image({ src: PNG, alt: 'Ancienne', caption: 'Gardée' }),
    );
    const editor = await mount(content);
    editor.commands.focus('start');
    act(() => {
      editor.commands.insertContent('Saisi ');
    });
    await settle();
    expect(blocks(editor)[1]).toEqual({
      type: 'image',
      attrs: { src: PNG, alt: 'Ancienne', caption: 'Gardée' },
    });
    expect(host.querySelector<HTMLImageElement>('.image-block img')?.getAttribute('src')).toBe(PNG);
    expect(saveAttachment).not.toHaveBeenCalled();
  });
});

describe('légende et adresse du bloc image', () => {
  const ID = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.png';

  /** Sélectionne le bloc image, comme le fait un clic dessus ou la fin d'un import. */
  function selectImage(editor: Editor) {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    act(() => {
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)),
      );
    });
  }

  /** Une touche tapée dans un champ, telle que ProseMirror l'écoute sur le document. */
  const press = (field: Element, key: string) =>
    act(() => {
      const init = { key, charCode: key.charCodeAt(0), bubbles: true, cancelable: true };
      field.dispatchEvent(new KeyboardEvent('keydown', init));
      field.dispatchEvent(new KeyboardEvent('keypress', init));
    });

  /** Saisie dans un champ tenu par React, curseur à `caret`. */
  function type(field: HTMLInputElement, value: string, caret: number) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(field, value);
      field.setSelectionRange(caret, caret);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('une touche tapée dans la légende ne remplace pas le bloc sélectionné', async () => {
    const editor = await mount(doc(paragraph('Avant'), image({ attachment: ID, alt: 'Phare' })));
    selectImage(editor);
    const caption = host.querySelector<HTMLInputElement>('.image-caption')!;
    press(caption, 'L');
    expect(blocks(editor)[1]).toEqual({ type: 'image', attrs: { attachment: ID, alt: 'Phare' } });

    type(caption, 'Le phare', 8);
    await settle();
    expect(blocks(editor)[1].attrs).toMatchObject({ attachment: ID, caption: 'Le phare' });
  });

  it('la légende se corrige au milieu sans que le curseur saute en fin de champ', async () => {
    const editor = await mount(doc(image({ attachment: ID, caption: 'Le fare' })));
    const caption = host.querySelector<HTMLInputElement>('.image-caption')!;
    type(caption, 'Le pfare', 4);
    expect(caption.selectionStart).toBe(4);
    await settle();
    expect(caption.value).toBe('Le pfare');
    expect(caption.selectionStart).toBe(4);
    expect(blocks(editor)[0].attrs).toMatchObject({ caption: 'Le pfare' });
    // Vidée, la légende disparaît du document.
    type(caption, '', 0);
    await settle();
    expect(blocks(editor)[0]).toEqual({ type: 'image', attrs: { attachment: ID } });
  });

  it('une touche tapée dans le champ d’adresse ne remplace pas le bloc vide', async () => {
    const editor = await mount(doc(image({ src: null }), paragraph('Après')));
    selectImage(editor);
    act(() => host.querySelector<HTMLButtonElement>('.media-drop .btn.ghost')!.click());
    const field = host.querySelector<HTMLInputElement>('.media-link input')!;
    press(field, 'h');
    expect(blocks(editor)[0]).toEqual({ type: 'image' });

    type(field, 'https://exemple.org/phare.png', 29);
    act(() => {
      field.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(blocks(editor)[0]).toEqual({
      type: 'image',
      attrs: { src: 'https://exemple.org/phare.png' },
    });
    // Le champ a disparu : la sélection du document est sur le bloc, qui reprend le focus.
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  });
});

describe('copier une image en pièce jointe', () => {
  const ID = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.png';

  /** HTML que ProseMirror met dans le presse-papiers (et dans un glisser) pour le bloc image. */
  function copied(editor: Editor) {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    act(() => {
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)),
      );
    });
    return () => editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;
  }

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      // Réduite à ce que la copie lit : le `Response` de Node ne garde pas un `Blob` de jsdom.
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      })),
    );
  });

  it('emporte l’image elle-même pour les autres applications, une fois lue', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), image({ attachment: ID, alt: 'Phare', caption: 'Le phare' })),
    );
    const html = copied(editor);
    // Sélectionner le bloc lance la lecture ; la copie attend qu'elle soit faite.
    await warmClipboardImage(ID);
    expect(fetch).toHaveBeenCalledWith(address(ID));
    const clipboard = document.createElement('div');
    clipboard.innerHTML = html();
    const img = clipboard.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('data:image/png;base64,AQID');
    expect(img.getAttribute('data-attachment')).toBe(ID);
    expect(img.getAttribute('alt')).toBe('Phare');
    // La page, elle, ne garde aucune `data:`.
    expect(hasDataImage(editor)).toBe(false);

    // Collée dans une autre page d'Inkoi : seule la pièce jointe est relue, rien n'est enregistré.
    const target = await mount(doc(paragraph('Autre page')));
    target.commands.focus('end');
    act(() => {
      target.view.pasteHTML(clipboard.innerHTML, new Event('paste') as ClipboardEvent);
    });
    await settle();
    expect(blocks(target).find((b) => b.type === 'image')).toEqual({
      type: 'image',
      attrs: { attachment: ID, alt: 'Phare', caption: 'Le phare' },
    });
    expect(hasDataImage(target)).toBe(false);
    expect(saveAttachment).not.toHaveBeenCalled();
  });

  it('glissée dans le même document, elle reste une pièce jointe seule', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), image({ attachment: ID, alt: 'Phare' }), paragraph('Après')),
    );
    copied(editor);
    await warmClipboardImage(ID);
    // ProseMirror dépose le contenu préparé pour la copie, sans le relire depuis le HTML.
    const { slice: dragged } = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(dragged.content.firstChild?.attrs.src).toBe('data:image/png;base64,AQID');
    let dropped = dragged;
    editor.view.someProp('transformPasted', (f) => {
      dropped = f(dropped, editor.view, false);
    });
    expect(dropped.content.firstChild?.attrs).toMatchObject({ attachment: ID, src: null });

    // L'image `data:` d'une page d'avant l'ADR, elle, se déplace telle quelle.
    const old = editor.schema.nodes.image.create({ src: PNG, alt: 'Ancienne' });
    let moved = new Slice(Fragment.from(old), 0, 0);
    editor.view.someProp('transformPasted', (f) => {
      moved = f(moved, editor.view, false);
    });
    expect(moved.content.firstChild?.attrs.src).toBe(PNG);
  });

  it('part sans l’image si elle n’a pas pu être lue (fichier absent de l’appareil)', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('absent'));
    const editor = await mount(doc(image({ attachment: ID, alt: 'Phare' })));
    const html = copied(editor);
    await warmClipboardImage(ID);
    const clipboard = document.createElement('div');
    clipboard.innerHTML = html();
    expect(clipboard.querySelector('img')!.hasAttribute('src')).toBe(false);
    expect(clipboard.querySelector('img')!.getAttribute('data-attachment')).toBe(ID);
  });
});

describe('première image d’un contenu (carte d’une base, photo d’une recette)', () => {
  const ID = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.png';

  it('rend la pièce jointe d’un bloc image, comme son adresse avant', () => {
    expect(firstImage(doc(paragraph('Texte'), image({ attachment: ID })))).toBe(ID);
    expect(firstImage(doc(image({ src: PNG })))).toBe(PNG);
    expect(firstImage(doc(image({ src: 'https://exemple.org/a.jpg' })))).toBe(
      'https://exemple.org/a.jpg',
    );
    // Au fond d'une colonne, et avant une image qui suit.
    const nested = doc(
      { type: 'columns', content: [{ type: 'column', content: [image({ attachment: ID })] }] },
      image({ src: PNG }),
    );
    expect(firstImage(nested)).toBe(ID);
  });

  it('suit les règles de l’éditeur pour un nœud qui porte les deux, ou un identifiant invalide', () => {
    // La pièce jointe d'abord.
    expect(firstImage(doc(image({ attachment: ID, src: PNG })))).toBe(ID);
    // Un identifiant qui n'en a pas la forme n'est jamais rendu : l'adresse, s'il y en a une.
    expect(firstImage(doc(image({ attachment: '../ailleurs', src: PNG })))).toBe(PNG);
    expect(firstImage(doc(image({ attachment: '../ailleurs' }), image({ attachment: ID })))).toBe(
      ID,
    );
    expect(firstImage(doc(image({ src: null })))).toBeNull();
    // Une pièce jointe ordinaire de type image compte toujours.
    const attached = { type: 'attachment', attrs: { id: 'photo.jpg', mime: 'image/jpeg' } };
    expect(firstImage(doc(attached))).toBe('photo.jpg');
  });
});
