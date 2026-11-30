// Images ajoutées à la main (ADR 0020 §2, lot M1.3) : par le bloc image (commande « / »), par
// collage et par glisser-déposer, elles vont en pièces jointes ; l'éditeur n'écrit plus de `data:`.
import { Editor, type JSONContent } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { EditorContent } from '@tiptap/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firstImage } from '@/features/database/cardImage';
import { t as translate } from '@/i18n';
import type { AttachmentRef } from '@/lib/attachments';
import { useJournalLock } from '@/store/journalLock';
import { useLibrary } from '@/store/library';
import { useToasts } from '@/store/toasts';
import * as Y from 'yjs';
import { documentExtensions } from './extensions';
import { forgetClipboardImages, warmClipboardImage } from './imageClipboard';
import { imagePendingKey, returnPendingImages } from './imagePending';
import {
  forgetJournalAnswers,
  forgetKnownAttachments,
  keepsImagesInline,
  keepsImagesInlineNow,
} from './imageUpload';
import { FileDrop } from './media';

// Le moteur est remplacé : on compte ce qu'il enregistre, et il peut refuser.
const { saveAttachment, attachmentUrl } = vi.hoisted(() => ({
  saveAttachment: vi.fn<(file: File) => Promise<AttachmentRef>>(),
  attachmentUrl: vi.fn<(id: string) => Promise<string>>(),
}));
// Le cœur dit si une page est une entrée du journal : par défaut, la page des tests n'en est pas.
const { getPageMeta } = vi.hoisted(() => ({
  getPageMeta: vi.fn<(id: string) => Promise<{ pageId: string; appearance: unknown }>>(),
}));
vi.mock('@/lib/backend', async (original) => {
  const real = await original<typeof import('@/lib/backend')>();
  const backend = new Proxy(real.backend, {
    get: (target, key, receiver) =>
      key === 'getPageMeta' ? getPageMeta : (Reflect.get(target, key, receiver) as unknown),
  });
  return { ...real, backend };
});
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
  // Le cœur a répondu : entrée du journal, ou non.
  await settle();
  return editor;
}

/** Éditeur d'une page de document : tenu en Yjs, comme dans l'application (historique de Yjs). */
async function mountCollaborative() {
  const editor = new Editor({
    extensions: [
      ...documentExtensions('page', true),
      Collaboration.configure({ document: new Y.Doc(), field: 'default' }),
    ],
  });
  editors.push(editor);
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

/** Identifiant que le moteur donne au fichier enregistré : `uuid.ext`, extension du nom. */
const savedAs = (sent: File): AttachmentRef => ({
  id: `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}.${sent.name.split('.').pop()}`,
  name: sent.name,
  mime: sent.type,
  size: sent.size,
});

/** Tient le prochain enregistrement en suspens : `finish` le laisse aboutir, `fail` le refuse. */
function holdSave() {
  let settleSave: { finish: () => void; fail: (error: Error) => void } | null = null;
  saveAttachment.mockImplementationOnce(
    (sent) =>
      new Promise((done, refuse) => {
        settleSave = { finish: () => done(savedAs(sent)), fail: refuse };
      }),
  );
  return {
    finish: () => settleSave!.finish(),
    fail: (error: Error) => settleSave!.fail(error),
  };
}

/** Adresses que le webview sait afficher (jsdom ne charge aucune image). */
const loadable = new Set<string>();
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(url: string) {
    queueMicrotask(() => (loadable.has(url) ? this.onload : this.onerror)?.());
  }
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  editors = [];
  unmounts = [];
  serial = 0;
  useToasts.setState({ toasts: [] });
  forgetClipboardImages();
  forgetKnownAttachments();
  forgetJournalAnswers();
  getPageMeta.mockReset();
  getPageMeta.mockImplementation(async (id) => ({ pageId: id, appearance: null }));
  loadable.clear();
  vi.stubGlobal('Image', FakeImage);
  saveAttachment.mockReset();
  saveAttachment.mockImplementation(async (saved) => savedAs(saved));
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

  it('une touche tapée pendant l’enregistrement ne remplace pas le bloc', async () => {
    const editor = await mount(doc(paragraph('Avant'), image({ src: null }), paragraph('Après')));
    const save = holdSave();
    dropInBlock(file('photo.png', 'image/png'));
    await settle();
    // Le curseur est dans le texte qui suit, pas sur le bloc : la frappe va à ce texte.
    expect(editor.state.selection).not.toBeInstanceOf(NodeSelection);
    act(() => {
      const { from, to } = editor.state.selection;
      editor.view.dispatch(editor.state.tr.insertText('x', from, to));
    });
    save.finish();
    await settle();
    expect(blocks(editor)).toEqual([
      { type: 'paragraph', text: 'Avant' },
      { type: 'image', attrs: { attachment: expect.any(String), alt: 'photo', ratio: 0.5 } },
      { type: 'paragraph', text: 'xAprès' },
    ]);
    expect(errors()).toEqual([]);
  });

  it('bloc retiré pendant l’enregistrement : l’image enregistrée qui n’a pas pu entrer est dite', async () => {
    const editor = await mount(doc(paragraph('Avant'), image({ src: null })));
    const save = holdSave();
    dropInBlock(file('photo.png', 'image/png'));
    await settle();
    // Dernier bloc de la page : il garde la sélection, et une touche le remplace.
    act(() => {
      const { from, to } = editor.state.selection;
      editor.view.dispatch(editor.state.tr.insertText('x', from, to));
    });
    save.finish();
    await settle();
    expect(blocks(editor).some((b) => b.type === 'image')).toBe(false);
    expect(errors()).toEqual([expect.stringContaining('photo.png')]);
    expect(errors()[0]).toContain('fermée ou modifiée');
  });

  it('métadonnées : une image qu’on ne sait pas nettoyer est gardée telle quelle, et c’est dit', async () => {
    const infos = () =>
      useToasts
        .getState()
        .toasts.filter((toast) => toast.kind === 'info')
        .map((toast) => toast.message);
    const fixtures = resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/image_metadata');
    const real = (name: string, type: string) =>
      new File([new Uint8Array(readFileSync(resolve(fixtures, name)))], name, { type });
    // Vraie capture avec une position GPS : nettoyée, rien à dire.
    await mount(doc(paragraph('Avant'), image({ src: null })));
    dropInBlock(real('capture-gps.png', 'image/png'));
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(infos()).toEqual([]);
    // HEIC que cet appareil ne décode pas : gardée avec ses métadonnées, l'utilisateur le sait.
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => Promise.reject(new Error('format inconnu'))),
    );
    const other = await mount(doc(paragraph('Avant'), image({ src: null })));
    const zone = host.querySelectorAll<HTMLElement>('.media-drop');
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: { files: [real('photo-gps.heic', 'image/heic')], types: ['Files'] },
    });
    act(() => {
      zone[zone.length - 1].dispatchEvent(event);
    });
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(2);
    expect(blocks(other).find((b) => b.type === 'image')?.attrs).toMatchObject({
      attachment: expect.stringMatching(/\.heic$/),
    });
    expect(infos()).toEqual([expect.stringContaining('photo-gps')]);
    expect(errors()).toEqual([]);
  });

  it('métadonnées gardées, image collée sans texte de remplacement : le message la nomme dans la langue', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    // `PNG` : un en-tête seul, que le nettoyage ne sait pas lire.
    act(() => {
      editor.view.pasteHTML(`<img src="${PNG}">`, new Event('paste') as ClipboardEvent);
    });
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    const infos = useToasts
      .getState()
      .toasts.filter((toast) => toast.kind === 'info')
      .map((toast) => toast.message);
    // Le nom du fichier factice (« image ») n'est pas montré : c'est le mot de l'interface.
    expect(infos).toEqual([expect.stringContaining(`« ${translate('exporting.image')} »`)]);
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

  it('collés : ils entrent là où on les a collés, pas là où est la sélection à la fin', async () => {
    const editor = await mount(doc(paragraph('Un'), paragraph('Deux'), paragraph('Trois')));
    // Curseur à la fin de « Un ».
    editor.commands.focus(3);
    const save = holdSave();
    onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
    await settle();
    // Pendant l'enregistrement : on tape en haut de la page, puis on sélectionne tout.
    act(() => {
      editor.commands.insertContentAt(0, paragraph('Tout en haut'));
      editor.commands.selectAll();
    });
    save.finish();
    await settle();
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual([
      'Tout en haut',
      'Un',
      'image',
      'Deux',
      'Trois',
    ]);
    // La sélection faite entre-temps n'a pas bougé.
    expect(editor.state.selection.from).toBe(0);
    expect(editor.state.selection.to).toBe(editor.state.doc.content.size);
  });

  it('document tenu en Yjs : un Annuler pendant l’enregistrement ne déplace pas le collage', async () => {
    const editor = await mountCollaborative();
    const pause = () => new Promise((later) => setTimeout(later, 600));
    act(() => {
      editor.commands.insertContent([paragraph('Un'), paragraph('Deux'), paragraph('Trois')]);
    });
    await pause();
    // Une seule saisie dans l'historique, qui touche le premier et le dernier paragraphe.
    const endOf = (text: string) => {
      let end = 0;
      editor.state.doc.forEach((node, offset) => {
        if (node.textContent === text) end = offset + node.nodeSize - 1;
      });
      return end;
    };
    act(() => {
      editor
        .chain()
        .insertContentAt(endOf('Trois'), ' (fin)')
        .insertContentAt(endOf('Un'), ' (début)')
        .run();
    });
    expect(blocks(editor).map((b) => b.text)).toEqual(['Un (début)', 'Deux', 'Trois (fin)']);
    await pause();
    // Curseur à la fin de « Deux », puis un fichier collé.
    editor.commands.focus(endOf('Deux'));
    const save = holdSave();
    onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
    await settle();
    // Annuler remplace d'un bloc tout ce qui va du premier au dernier paragraphe changé : une
    // position prise entre les deux ne se suit plus par les pas de la transaction.
    act(() => {
      editor.commands.undo();
    });
    expect(blocks(editor).map((b) => b.text)).toEqual(['Un', 'Deux', 'Trois']);
    save.finish();
    await settle();
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Un', 'Deux', 'image', 'Trois']);
  });

  it('collés sur une sélection : elle est remplacée au moment du collage', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), paragraph('À remplacer'), paragraph('Après')),
    );
    act(() => {
      editor.commands.setTextSelection({ from: 8, to: 19 });
    });
    const save = holdSave();
    onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
    await settle();
    // Tant que le fichier s'enregistre, rien n'a bougé : la sélection n'est remplacée qu'à son
    // entrée (un refus du moteur, une page fermée entre-temps ne perdent donc rien).
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Avant', 'À remplacer', 'Après']);
    save.finish();
    await settle();
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Avant', 'image', 'Après']);
  });

  it('collés sur une sélection, Annuler pendant l’enregistrement, puis refus : le texte n’est ni perdu ni doublé', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), paragraph('À remplacer'), paragraph('Après')),
    );
    act(() => {
      editor.commands.insertContentAt(6, '!');
      editor.commands.setTextSelection({ from: 9, to: 20 });
    });
    const save = holdSave();
    onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
    await settle();
    act(() => {
      editor.commands.undo();
    });
    save.fail(new Error('disque plein'));
    await settle();
    // Annuler a défait la frappe d'avant, rien d'autre : le collage n'avait encore rien retiré.
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Avant', 'À remplacer', 'Après']);
    expect(errors()).toEqual([expect.stringContaining('plan.png')]);
  });

  it('collés sur des cellules sélectionnées : aucune cellule n’est vidée, refus ou non', async () => {
    const cell = (value: string): JSONContent => ({
      type: 'tableCell',
      content: [paragraph(value)],
    });
    const row = (...cells: JSONContent[]): JSONContent => ({ type: 'tableRow', content: cells });
    const table: JSONContent = {
      type: 'table',
      content: [row(cell('A'), cell('B')), row(cell('C'), cell('D'))],
    };
    const cells = (editor: Editor) => {
      const found: string[] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'tableCell') found.push(node.textContent);
      });
      return found;
    };
    for (const refused of [true, false]) {
      const editor = await mount(doc(paragraph('Avant'), table));
      const positions: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'tableCell') positions.push(pos);
      });
      act(() => {
        const selection = CellSelection.create(editor.state.doc, positions[0], positions[3]);
        editor.view.dispatch(editor.state.tr.setSelection(selection));
      });
      const save = holdSave();
      onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
      await settle();
      if (refused) save.fail(new Error('disque plein'));
      else save.finish();
      await settle();
      expect(cells(editor)).toEqual(['A', 'B', 'C', 'D']);
    }
  });

  it('collés sur une sélection, page fermée avant un refus : la sélection n’a jamais été retirée', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), paragraph('À remplacer'), paragraph('Après')),
    );
    act(() => {
      editor.commands.setTextSelection({ from: 8, to: 19 });
    });
    const save = holdSave();
    onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
    await settle();
    const closed = blocks(editor).map((b) => b.text ?? b.type);
    act(() => editor.destroy());
    save.fail(new Error('disque plein'));
    await settle();
    expect(closed).toEqual(['Avant', 'À remplacer', 'Après']);
  });

  it('collés sur une sélection, enregistrement refusé : le texte remplacé revient, et c’est dit', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), paragraph('À remplacer'), paragraph('Après')),
    );
    act(() => {
      editor.commands.setTextSelection({ from: 8, to: 19 });
    });
    const save = holdSave();
    onPaste?.(editor, [file('plan.png', 'image/png')], undefined);
    await settle();
    save.fail(new Error('disque plein'));
    await settle();
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Avant', 'À remplacer', 'Après']);
    expect(errors()).toEqual([expect.stringContaining('plan.png')]);
  });

  it('page fermée avant la fin : les fichiers enregistrés qui n’ont pas pu entrer sont dits', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    onPaste?.(
      editor,
      [file('plan.png', 'image/png'), file('Devis.pdf', 'application/pdf')],
      undefined,
    );
    await settle();
    unmounts.splice(0).forEach((unmount) => unmount());
    editor.destroy();
    save.finish();
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(2);
    expect(errors()).toEqual([
      expect.stringContaining('plan.png'),
      expect.stringContaining('Devis.pdf'),
    ]);
    expect(errors()[0]).toContain('fermée ou modifiée');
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
  const imageOf = (editor: Editor) => blocks(editor).find((b) => b.type === 'image');

  it('le texte entre tout de suite ; l’image `data:` devient une pièce jointe, sans passer par le document', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(
      editor,
      `<p>Texte collé</p><img src="${PNG}" alt="Schéma" data-caption="Le schéma" data-width="60">`,
    );
    await settle();
    // Pendant l'enregistrement : le texte est là, l'image est un bloc en attente, sans `data:`.
    expect(JSON.stringify(blocks(editor))).toContain('Texte collé');
    expect(imageOf(editor)).toEqual({
      type: 'image',
      attrs: { alt: 'Schéma', caption: 'Le schéma', width: 60 },
    });
    expect(hasDataImage(editor)).toBe(false);
    expect(host.querySelector('.media-drop.loading[role="status"]')).not.toBeNull();
    expect(host.querySelector('.media-drop .btn')).toBeNull();

    save.finish();
    await settle();
    const filled = {
      type: 'image',
      attrs: {
        attachment: expect.stringMatching(/\.png$/),
        alt: 'Schéma',
        caption: 'Le schéma',
        width: 60,
        ratio: 0.5,
      },
    };
    expect(imageOf(editor)).toEqual(filled);
    expect(hasDataImage(editor)).toBe(false);
    expect(host.querySelector('.media-drop')).toBeNull();
    // Annuler retire le collage et sa pièce jointe (un seul pas quand l'enregistrement suit de
    // près, deux au-delà d'une demi-seconde) ; rétablir rend tout, image comprise.
    act(() => {
      editor.commands.undo();
    });
    expect(blocks(editor)).toEqual([{ type: 'paragraph', text: 'Avant' }]);
    act(() => {
      editor.commands.redo();
    });
    expect(imageOf(editor)).toEqual(filled);
  });

  it('une sélection faite pendant l’enregistrement n’est pas remplacée par le collage', async () => {
    const editor = await mount(doc(paragraph('Un'), paragraph('Deux'), paragraph('Trois')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma">`);
    await settle();
    act(() => {
      editor.commands.selectAll();
    });
    save.finish();
    await settle();
    expect(blocks(editor).slice(0, 4)).toEqual([
      { type: 'paragraph', text: 'Un' },
      { type: 'paragraph', text: 'Deux' },
      { type: 'paragraph', text: 'TroisTexte collé' },
      { type: 'image', attrs: { attachment: expect.any(String), alt: 'Schéma', ratio: 0.5 } },
    ]);
    expect(errors()).toEqual([]);
  });

  it('le bloc en attente suit ce qui se tape avant lui', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma"><p>Suite</p>`);
    await settle();
    act(() => {
      editor.commands.insertContentAt(0, paragraph('Tout en haut'));
      editor.commands.insertContentAt(editor.state.doc.content.size, paragraph('Tout en bas'));
    });
    save.finish();
    await settle();
    expect(blocks(editor).map((b) => b.text ?? (b.attrs?.attachment ? 'image' : 'vide'))).toEqual([
      'Tout en haut',
      'AvantTexte collé',
      'image',
      'Suite',
      'Tout en bas',
    ]);
  });

  it('page fermée pendant l’enregistrement : le texte est déjà là, l’image qui n’a pas pu entrer est dite', async () => {
    const editor = await mount(doc(paragraph('Un')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma">`);
    await settle();
    expect(JSON.stringify(blocks(editor))).toContain('Texte collé');
    unmounts.splice(0).forEach((unmount) => unmount());
    editor.destroy();
    save.finish();
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(errors()).toEqual([expect.stringContaining('Schéma')]);
    expect(errors()[0]).toContain('fermée ou modifiée');
  });

  it('page fermée pendant qu’il reste des images en file : chacune reprend sa `data:`, rien n’est perdu', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, [1, 2, 3, 4].map((n) => `<img src="${PNG}" alt="Image ${n}">`).join(''));
    await settle();
    expect(hasDataImage(editor)).toBe(false);
    // L'éditeur le fait avant la dernière écriture de la page (`DocumentEditor`, fiche d'une ligne).
    act(() => returnPendingImages(editor.view));
    const kept = blocks(editor).filter((b) => b.type === 'image');
    expect(kept.map((b) => b.attrs)).toEqual(
      [1, 2, 3, 4].map((n) => ({ src: PNG, alt: `Image ${n}` })),
    );
    act(() => editor.destroy());
    save.finish();
    await settle();
    // Seule l'image en cours a été enregistrée ; aucune n'est perdue, donc rien à dire.
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(errors()).toEqual([]);
  });

  it('page fermée sans prévenir, images en file : chacune de celles qui n’ont pas pu entrer est dite', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, [1, 2, 3].map((n) => `<img src="${PNG}" alt="Image ${n}">`).join(''));
    await settle();
    act(() => editor.destroy());
    save.finish();
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(errors()).toEqual([
      expect.stringContaining('Image 1'),
      expect.stringContaining('Image 2'),
      expect.stringContaining('Image 3'),
    ]);
  });

  /** Position du bloc image en attente (sans image ni pièce jointe à lui). */
  const pendingPos = (editor: Editor) => {
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image' && !node.attrs.src && !node.attrs.attachment) found = pos;
    });
    return found;
  };

  it('bloc retiré pendant l’enregistrement : rien n’est écrit ailleurs, et il retrouve son image s’il revient', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    act(() => {
      editor.commands.setContent(doc(paragraph('Autre chose')));
    });
    save.finish();
    await settle();
    expect(blocks(editor)).toEqual([{ type: 'paragraph', text: 'Autre chose' }]);
    expect(errors()).toEqual([]);
  });

  it('bloc en attente supprimé : l’image voisine ne reçoit pas sa pièce jointe', async () => {
    const neighbour = '55555555-5555-4555-8555-555555555555.png';
    const editor = await mount(
      doc(
        paragraph('Avant'),
        image({ attachment: neighbour, caption: 'Ma photo' }),
        paragraph('Après'),
      ),
    );
    editor.commands.focus(6);
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    const pos = pendingPos(editor);
    expect(pos).toBeGreaterThan(0);
    act(() => {
      // Un pas d'historique à part : Annuler ne défait que la suppression.
      editor.view.dispatch(closeHistory(editor.state.tr).delete(pos, pos + 1));
    });
    save.finish();
    await settle();
    // L'image qui était là n'a pas bougé : ni pièce jointe du collage, ni son texte.
    expect(blocks(editor).filter((b) => b.type === 'image')).toEqual([
      { type: 'image', attrs: { attachment: neighbour, caption: 'Ma photo' } },
    ]);
    expect(errors()).toEqual([]);
    // Annuler la suppression : le bloc revient, et reçoit l'image enregistrée entre-temps.
    act(() => {
      editor.commands.undo();
    });
    await settle();
    expect(blocks(editor).filter((b) => b.type === 'image')).toEqual([
      {
        type: 'image',
        attrs: { attachment: expect.stringMatching(/^00000000-/), alt: 'Schéma', ratio: 0.5 },
      },
      { type: 'image', attrs: { attachment: neighbour, caption: 'Ma photo' } },
    ]);
    expect(saveAttachment).toHaveBeenCalledTimes(1);
  });

  it('Annuler puis Rétablir pendant l’enregistrement : le bloc revient avec son image, sans message', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    act(() => {
      editor.commands.undo();
    });
    expect(imageOf(editor)).toBeUndefined();
    act(() => {
      editor.commands.redo();
    });
    save.finish();
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({
      attachment: expect.stringMatching(/\.png$/),
      alt: 'Schéma',
      ratio: 0.5,
    });
    expect(errors()).toEqual([]);
    expect(hasDataImage(editor)).toBe(false);
  });

  it('document tenu en Yjs : Annuler puis Rétablir pendant l’enregistrement, le bloc recréé reçoit son image', async () => {
    const editor = await mountCollaborative();
    act(() => {
      editor.commands.insertContent('Avant');
    });
    await new Promise((done) => setTimeout(done, 600));
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    act(() => {
      editor.commands.undo();
    });
    expect(imageOf(editor)).toBeUndefined();
    act(() => {
      editor.commands.redo();
    });
    save.finish();
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({
      attachment: expect.stringMatching(/\.png$/),
      alt: 'Schéma',
      ratio: 0.5,
    });
    expect(errors()).toEqual([]);
  });

  /** Document tenu en Yjs, deux paragraphes, une image collée dont l'enregistrement est tenu. */
  const collaborativeWithPending = async () => {
    const ydoc = new Y.Doc();
    const editor = new Editor({
      extensions: [
        ...documentExtensions('page', true),
        Collaboration.configure({ document: ydoc, field: 'default' }),
      ],
    });
    editors.push(editor);
    const root = createRoot(host.appendChild(document.createElement('div')));
    unmounts.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(<EditorContent editor={editor} />);
    });
    await settle();
    act(() => {
      editor.commands.insertContent('<p>Un</p><p>Deux</p>');
    });
    await new Promise((done) => setTimeout(done, 600));
    const save = holdSave();
    editor.commands.focus('end');
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    await new Promise((done) => setTimeout(done, 600));
    return { editor, ydoc, save };
  };
  const attached = { attachment: expect.stringMatching(/\.png$/), alt: 'Schéma', ratio: 0.5 };

  it('document tenu en Yjs : une frappe annulée ailleurs ne fait pas perdre son image au bloc resté là', async () => {
    const { editor, save } = await collaborativeWithPending();
    act(() => {
      editor.commands.insertContentAt(1, 'xyz ');
    });
    // Annuler ne défait que la frappe : la transaction vient de Yjs, le collage reste.
    act(() => {
      editor.commands.undo();
    });
    expect(imageOf(editor)?.attrs).toEqual({ alt: 'Schéma' });
    save.finish();
    await settle();
    expect(imageOf(editor)?.attrs).toEqual(attached);
    expect(errors()).toEqual([]);
  });

  it('document tenu en Yjs : un changement distant ailleurs dans la page ne fait pas perdre son image au bloc', async () => {
    const { editor, ydoc, save } = await collaborativeWithPending();
    // Un autre appareil tape dans le premier paragraphe.
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc));
    const first = remote.getXmlFragment('default').get(0) as Y.XmlElement;
    (first.get(0) as Y.XmlText).insert(0, 'Ailleurs : ');
    act(() => {
      Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)));
    });
    expect(editor.state.doc.firstChild?.textContent).toBe('Ailleurs : Un');
    save.finish();
    await settle();
    expect(imageOf(editor)?.attrs).toEqual(attached);
    expect(errors()).toEqual([]);
  });

  it('page fermée après une transaction venue de Yjs : le bloc resté là reprend quand même sa `data:`', async () => {
    const { editor, save } = await collaborativeWithPending();
    act(() => {
      editor.commands.insertContentAt(1, 'xyz ');
    });
    act(() => {
      editor.commands.undo();
    });
    act(() => returnPendingImages(editor.view));
    expect(imageOf(editor)?.attrs).toEqual({ src: PNG, alt: 'Schéma' });
    save.finish();
    await settle();
    expect(errors()).toEqual([]);
  });

  it('Annuler pendant l’enregistrement puis Rétablir après : l’image attendait son bloc', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    act(() => {
      editor.commands.undo();
    });
    save.finish();
    await settle();
    expect(errors()).toEqual([]);
    act(() => {
      editor.commands.redo();
    });
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({
      attachment: expect.stringMatching(/\.png$/),
      alt: 'Schéma',
      ratio: 0.5,
    });
    expect(saveAttachment).toHaveBeenCalledTimes(1);
  });

  it('plusieurs images collées puis Annuler : celles qui attendaient leur tour ne sont pas enregistrées', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, [1, 2, 3, 4].map((n) => `<img src="${PNG}" alt="Image ${n}">`).join(''));
    await settle();
    act(() => {
      editor.commands.undo();
    });
    save.finish();
    await settle();
    // Seule celle qui était en cours a été enregistrée ; personne n'est prévenu de rien.
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(errors()).toEqual([]);
    // Rétablir : les quatre blocs reviennent, et chacun reçoit son image.
    act(() => {
      editor.commands.redo();
    });
    await settle();
    await settle();
    const images = blocks(editor).filter((b) => b.type === 'image');
    expect(images.map((b) => b.attrs?.alt)).toEqual(['Image 1', 'Image 2', 'Image 3', 'Image 4']);
    expect(images.every((b) => typeof b.attrs?.attachment === 'string')).toBe(true);
    expect(saveAttachment).toHaveBeenCalledTimes(4);
  });

  it('bloc en attente coupé puis collé : son image le retrouve', async () => {
    const editor = await mount(doc(paragraph('Avant'), paragraph('Après')));
    editor.commands.focus(6);
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    const pos = pendingPos(editor);
    const html = editor.view.nodeDOM(pos) as HTMLElement | null;
    const key = editor.state.doc.nodeAt(pos)!.attrs.blockId as string;
    expect(key).toBeTruthy();
    expect(html).not.toBeNull();
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr).delete(pos, pos + 1));
    });
    // Ce que porte le presse-papiers d'un bloc coupé : ni image ni pièce jointe, son repère.
    editor.commands.focus('end');
    paste(editor, `<img data-block-id="${key}" alt="Schéma">`);
    save.finish();
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({
      attachment: expect.stringMatching(/\.png$/),
      alt: 'Schéma',
      ratio: 0.5,
    });
    expect(errors()).toEqual([]);
  });

  it('pose qui échoue : le bloc ne reste pas en préparation, et c’est dit', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    vi.spyOn(editor.view, 'dispatch').mockImplementationOnce(() => {
      throw new Error('transaction refusée');
    });
    save.finish();
    await settle();
    expect(imagePendingKey.getState(editor.state)?.images.size).toBe(0);
    expect(errors()).toEqual([expect.stringContaining('Schéma')]);
  });

  it('blocs retirés : une frappe ne fait pas reparcourir le document', async () => {
    const typed = async (pending: boolean) => {
      const editor = await mount(doc(paragraph('Avant'), paragraph('Après')));
      editor.commands.focus(6);
      const save = pending ? holdSave() : null;
      if (pending) {
        paste(editor, [1, 2, 3].map((n) => `<img src="${PNG}" alt="Image ${n}">`).join(''));
        await settle();
        act(() => {
          editor.commands.undo();
        });
      }
      // Parcours complets du document pendant une frappe, tous greffons confondus.
      const walks = vi.spyOn(editor.state.doc.constructor.prototype as PMNode, 'descendants');
      act(() => {
        editor.commands.insertContentAt(2, 'x');
      });
      const count = walks.mock.calls.length;
      walks.mockRestore();
      save?.finish();
      await settle();
      return count;
    };
    // Trois blocs en attente retirés (collage annulé) : pas un parcours de plus que sans eux.
    expect(await typed(true)).toBe(await typed(false));
  });

  it('bloc en attente déplacé : il reçoit son image là où il est', async () => {
    const editor = await mount(doc(paragraph('Avant'), paragraph('Après')));
    editor.commands.focus(6);
    const save = holdSave();
    paste(editor, `<img src="${PNG}" alt="Schéma">`);
    await settle();
    const pos = pendingPos(editor);
    act(() => {
      const node = editor.state.doc.nodeAt(pos)!;
      const tr = editor.state.tr.delete(pos, pos + node.nodeSize);
      editor.view.dispatch(tr.insert(tr.doc.content.size, node));
    });
    save.finish();
    await settle();
    // (L'éditeur garde un paragraphe après un dernier bloc image.)
    expect(
      blocks(editor)
        .map((b) => b.text ?? b.type)
        .slice(0, 3),
    ).toEqual(['Avant', 'Après', 'image']);
    expect(imageOf(editor)?.attrs).toMatchObject({ attachment: expect.stringMatching(/\.png$/) });
    expect(errors()).toEqual([]);
  });

  it('image refusée par le moteur : le bloc garde sa `data:`, comme avant l’ADR, et c’est dit', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    saveAttachment.mockRejectedValueOnce(new Error('disque plein'));
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma" data-caption="Le schéma">`);
    await settle();
    expect(imageOf(editor)).toEqual({
      type: 'image',
      attrs: { src: PNG, alt: 'Schéma', caption: 'Le schéma' },
    });
    expect(host.querySelector<HTMLImageElement>('.image-block img')?.getAttribute('src')).toBe(PNG);
    expect(JSON.stringify(blocks(editor))).toContain('Texte collé');
    expect(errors()).toEqual([expect.stringContaining('disque plein')]);
  });

  it('couper puis coller une image d’une page d’avant, moteur en panne : elle n’est pas perdue', async () => {
    const editor = await mount(
      doc(paragraph('Avant'), image({ src: PNG, alt: 'Ancienne', caption: 'Gardée' })),
    );
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    act(() => {
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)),
      );
    });
    const cut = editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;
    act(() => {
      editor.commands.deleteSelection();
    });
    expect(hasDataImage(editor)).toBe(false);
    saveAttachment.mockRejectedValueOnce(new Error('disque plein'));
    editor.commands.focus('end');
    paste(editor, cut);
    await settle();
    expect(imageOf(editor)).toEqual({
      type: 'image',
      attrs: { src: PNG, alt: 'Ancienne', caption: 'Gardée' },
    });
    expect(errors()).toEqual([expect.stringContaining('disque plein')]);
  });

  it('`data:` que le navigateur affiche : SVG en clair avec un « % », base64 encodé en pourcents', async () => {
    const svg = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='10'></svg>`;
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(
      editor,
      `<img src="${svg}" alt="Logo"><img src="${PNG.replace('=', '%3D')}" alt="Point">`,
    );
    await settle();
    expect(blocks(editor).filter((b) => b.type === 'image')).toEqual([
      {
        type: 'image',
        attrs: { attachment: expect.stringMatching(/\.svg$/), alt: 'Logo', ratio: 0.5 },
      },
      {
        type: 'image',
        attrs: { attachment: expect.stringMatching(/\.png$/), alt: 'Point', ratio: 0.5 },
      },
    ]);
    expect(errors()).toEqual([]);
  });

  it('`data:` illisible : le bloc la garde, et le message est traduit', async () => {
    const broken = 'data:image/png;base64,***';
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<img src="${broken}" alt="Abîmée">`);
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({ src: broken, alt: 'Abîmée' });
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(errors()).toEqual([
      "« Abîmée » n'a pas pu être ajouté : Impossible de lire cette image.",
    ]);
  });

  it('image copiée d’une autre installation : sa pièce jointe, absente ici, est créée depuis la `data:`', async () => {
    const elsewhere = '11111111-1111-4111-8111-111111111111.png';
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<img src="${PNG}" data-attachment="${elsewhere}" alt="Photo">`);
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    const pasted = imageOf(editor)!;
    expect(pasted.attrs).toEqual({
      attachment: expect.stringMatching(/^00000000-.*\.png$/),
      alt: 'Photo',
      ratio: 0.5,
    });
    expect(hasDataImage(editor)).toBe(false);
  });

  it('image copiée d’une autre fenêtre de cette installation : la pièce jointe existe, rien n’est enregistré', async () => {
    const here = '22222222-2222-4222-8222-222222222222.png';
    loadable.add(address(here));
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<img src="${PNG}" data-attachment="${here}" alt="Photo">`);
    // Tout de suite : la pièce jointe seule, jamais la `data:`.
    expect(imageOf(editor)?.attrs).toEqual({ attachment: here, alt: 'Photo' });
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({ attachment: here, alt: 'Photo' });
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(errors()).toEqual([]);
  });

  it('HTML déposé : son image `data:` devient une pièce jointe', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.view.posAtCoords = () => ({ pos: editor.state.doc.content.size, inside: -1 });
    const html = `<p>Texte déposé</p><img src="${PNG}" alt="Schéma">`;
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: {
        getData: (type: string) => (type === 'text/html' ? html : ''),
        files: [],
        types: ['text/html'],
      },
    });
    act(() => {
      editor.view.dom.dispatchEvent(event);
    });
    expect(hasDataImage(editor)).toBe(false);
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({
      attachment: expect.stringMatching(/\.png$/),
      alt: 'Schéma',
      ratio: 0.5,
    });
    expect(JSON.stringify(blocks(editor))).toContain('Texte déposé');
  });

  it('Markdown collé : son image `data:` devient une pièce jointe', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    const text = `Voici le schéma\n\n![Schéma](${PNG})`;
    const event = new Event('paste');
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? text : ''), files: [] },
    });
    act(() => {
      editor.view.pasteText(text, event as ClipboardEvent);
    });
    expect(hasDataImage(editor)).toBe(false);
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({
      attachment: expect.stringMatching(/\.png$/),
      alt: 'Schéma',
      ratio: 0.5,
    });
    expect(JSON.stringify(blocks(editor))).toContain('Voici le schéma');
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

  it('document tenu en Yjs : annuler retire tout le collage, rétablir le rend avec son image', async () => {
    const editor = await mountCollaborative();
    act(() => {
      editor.commands.insertContent('Avant');
    });
    // Le collage arrive plus tard que la saisie : un pas d'historique à lui.
    await new Promise((later) => setTimeout(later, 600));
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma">`);
    await new Promise((later) => setTimeout(later, 600));
    await settle();
    const filled = { attachment: expect.stringMatching(/\.png$/), alt: 'Schéma', ratio: 0.5 };
    expect(imageOf(editor)?.attrs).toEqual(filled);
    act(() => {
      editor.commands.undo();
    });
    expect(blocks(editor).map((b) => b.text ?? b.type)).toEqual(['Avant']);
    act(() => {
      editor.commands.redo();
    });
    expect(imageOf(editor)?.attrs).toEqual(filled);
    expect(hasDataImage(editor)).toBe(false);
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

  const selectImage = (editor: Editor, index: number) => {
    const found: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') found.push(pos);
    });
    act(() => {
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, found[index])),
      );
    });
  };
  const sleep = (ms: number) => new Promise((later) => setTimeout(later, ms));
  const numbered = (n: number) => `3f2a6c1e-0b7d-4c55-9a51-${String(n).padStart(12, '0')}.png`;
  /** Copie par le clavier : ce que ProseMirror écrit dans le presse-papiers. */
  function copyEvent(editor: Editor) {
    const data = new Map<string, string>();
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { clearData: () => data.clear(), setData: (k: string, v: string) => data.set(k, v) },
    });
    act(() => {
      editor.view.dom.dispatchEvent(event);
    });
    return data.get('text/html') ?? '';
  }

  it('ne lit aucun fichier tant que la sélection ne dure pas (page parcourue bloc à bloc)', async () => {
    const editor = await mount(
      doc(...[1, 2, 3].map((n) => image({ attachment: numbered(n), alt: `Image ${n}` }))),
    );
    for (const index of [0, 1, 2]) {
      selectImage(editor, index);
      await sleep(40);
    }
    expect(fetch).not.toHaveBeenCalled();
    // La sélection reste sur la troisième : elle seule est préparée.
    await sleep(320);
    await settle();
    expect(vi.mocked(fetch).mock.calls).toEqual([[address(numbered(3))]]);
  });

  it('oublie les images prêtes au verrouillage du journal', async () => {
    const editor = await mount(doc(image({ attachment: ID, alt: 'Phare' })));
    const html = copied(editor);
    await warmClipboardImage(ID);
    expect(html()).toContain('data:image/png');
    act(() => {
      useJournalLock.setState((state) => ({ generation: state.generation + 1 }));
    });
    expect(html()).not.toContain('data:image');
  });

  it('ne joint pas un GIF ou un SVG trop lourd, ni plus de douze images à la fois', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      blob: async () => new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: 'image/gif' }),
    } as Response);
    const editor = await mount(doc(image({ attachment: ID, alt: 'Animation' })));
    const html = copied(editor);
    await warmClipboardImage(ID);
    expect(html()).not.toContain('data:image');
    // Treize images préparées : la plus ancienne est sortie.
    for (let n = 1; n <= 13; n++) await warmClipboardImage(numbered(n));
    const many = await mount(
      doc(image({ attachment: numbered(1) }), image({ attachment: numbered(13) })),
    );
    act(() => {
      many.commands.selectAll();
    });
    expect(copyEvent(many).match(/src="data:image/g)).toHaveLength(1);
  });

  it('plus de huit images copiées : celles qui partent sans leur image sont dites', async () => {
    const editor = await mount(
      doc(...Array.from({ length: 10 }, (_, n) => image({ attachment: numbered(n + 1) }))),
    );
    act(() => {
      editor.commands.selectAll();
    });
    await sleep(320);
    await settle();
    const html = copyEvent(editor);
    expect(html.match(/<img /g)).toHaveLength(10);
    expect(html.match(/src="data:image/g)).toHaveLength(8);
    const said = useToasts.getState().toasts.map((toast) => toast.message);
    expect(said).toEqual([
      '2 images de la copie ne pourront pas être collées dans une autre application ; dans Inkoi, si.',
    ]);
    // Toutes prêtes : rien à dire.
    useToasts.setState({ toasts: [] });
    selectImage(editor, 0);
    copyEvent(editor);
    expect(useToasts.getState().toasts).toEqual([]);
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

/*
 * Décision prise après le lot M1.3 : une entrée du journal garde ses images dans son contenu, que
 * le verrouillage scelle. Rien de ce qu'on y ajoute à la main n'écrit d'image dans le dossier des
 * pièces jointes, resté en clair sur le disque.
 */
describe('entrée du journal : les images restent dans son contenu', () => {
  /** Ce que rend le canevas : l'image redessinée, comme avant l'ADR 0020. */
  const REDRAWN = 'data:image/png;base64,UkVERVNTSU5FRQ==';
  const { onPaste, onDrop } = FileDrop.options;
  const paste = (editor: Editor, html: string) =>
    act(() => {
      editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    });
  const imageOf = (editor: Editor) => blocks(editor).find((b) => b.type === 'image');
  const metas = useLibrary.getState().metas;

  beforeEach(() => {
    // La page des tests (`page`) devient une entrée du journal ; le verrouillage n'est pas activé.
    useLibrary.setState({
      metas: new Map([['page', { appearance: { journal: { date: '2026-11-30' } } } as never]]),
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(REDRAWN);
  });
  afterEach(() => {
    useLibrary.setState({ metas });
    vi.restoreAllMocks();
  });

  it('photo choisie dans le bloc (bouton « Photo », commande « / ») : redessinée dans le contenu, aucune pièce jointe', async () => {
    const editor = await mount(doc(paragraph('Avant'), image({ src: null })));
    dropInBlock(file('Plage.png', 'image/png'));
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(imageOf(editor)?.attrs).toEqual({ src: REDRAWN, alt: 'Plage', ratio: 0.5 });
    // Le contenu enregistré de l'entrée, celui que le verrouillage scelle, porte l'image.
    expect(JSON.stringify(editor.getJSON())).toContain(REDRAWN);
    expect(errors()).toEqual([]);
  });

  it('cache de l’interface vide (chargement échoué ou en retard) : le cœur répond, la photo reste dans l’entrée', async () => {
    useLibrary.setState({ metas: new Map(), loaded: false } as never);
    getPageMeta.mockImplementation(async (id) => ({
      pageId: id,
      appearance: { journal: { date: '2026-11-30', locked: true } },
    }));
    const editor = await mount(doc(paragraph('Avant'), image({ src: null })));
    dropInBlock(file('Plage.png', 'image/png'));
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(imageOf(editor)?.attrs).toEqual({ src: REDRAWN, alt: 'Plage', ratio: 0.5 });
    // Fichiers collés, et bloc copié d'une page ordinaire : même réponse.
    editor.commands.focus('end');
    onPaste?.(editor, [file('Carte.jpg', 'image/jpeg')], undefined);
    await settle();
    paste(editor, `<img src="${PNG}" data-attachment="66666666-6666-4666-8666-666666666666.png">`);
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(JSON.stringify(editor.getJSON())).not.toContain('"attachment":"');
  });

  it('ni cache ni réponse du cœur : dans le doute, aucune pièce jointe n’est écrite', async () => {
    useLibrary.setState({ metas: new Map(), loaded: false } as never);
    getPageMeta.mockRejectedValue(new Error('base indisponible'));
    const editor = await mount(doc(paragraph('Avant'), image({ src: null })));
    dropInBlock(file('Plage.png', 'image/png'));
    await settle();
    editor.commands.focus('end');
    onPaste?.(editor, [file('Carte.jpg', 'image/jpeg')], undefined);
    await settle();
    editor.commands.focus('end');
    paste(editor, `<p>Texte</p><img src="${PNG}" alt="Schéma">`);
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(blocks(editor).filter((b) => b.type === 'image')).toHaveLength(3);
    expect(JSON.stringify(editor.getJSON())).not.toContain('"attachment":"');
  });

  it('un « non » du cœur d’avant la marque du journal : redemandé avant d’écrire une pièce jointe', async () => {
    // L'entrée du jour est créée et ouverte, puis marquée : la question posée à l'ouverture reçoit
    // « pas une entrée ». Le cache de l'interface perd ensuite la marque (chargement rendu en retard).
    useLibrary.setState({ metas: new Map(), loaded: false } as never);
    getPageMeta.mockImplementation(async (id) => ({ pageId: id, appearance: null }));
    const editor = await mount(doc(paragraph('Avant')));
    expect(keepsImagesInlineNow('page')).toBe(false);
    // La page est maintenant marquée dans le cœur.
    getPageMeta.mockImplementation(async (id) => ({
      pageId: id,
      appearance: { journal: { date: '2026-11-30' } },
    }));
    editor.commands.focus('end');
    paste(editor, `<p>Texte</p><img src="${PNG}" alt="Schéma">`);
    await settle();
    // L'aiguillage s'est trompé (bloc en attente), l'écriture non : le cœur a été redemandé.
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(imageOf(editor)?.attrs).toEqual({ src: PNG, alt: 'Schéma' });
    expect(errors()).toEqual([]);
  });

  it('réponses du cœur rendues dans le désordre, métadonnées qui changent : un « non » ne reste pas', async () => {
    useLibrary.setState({ metas: new Map(), loaded: false } as never);
    let late!: (meta: { pageId: string; appearance: unknown }) => void;
    getPageMeta.mockImplementationOnce(() => new Promise((done) => (late = done)));
    getPageMeta.mockImplementationOnce(async (id) => ({
      pageId: id,
      appearance: { journal: { date: '2026-11-30' } },
    }));
    const first = keepsImagesInline('autre');
    expect(await keepsImagesInline('autre')).toBe(true);
    // La première demande, partie avant la marque, répond après : elle ne fait pas foi.
    late({ pageId: 'autre', appearance: null });
    expect(await first).toBe(true);
    expect(keepsImagesInlineNow('autre')).toBe(true);
    // Un « non » retenu est oublié dès que les métadonnées d'une page changent dans l'interface.
    getPageMeta.mockImplementation(async (id) => ({ pageId: id, appearance: null }));
    expect(await keepsImagesInline('ordinaire')).toBe(false);
    expect(keepsImagesInlineNow('ordinaire')).toBe(false);
    useLibrary.setState({ metas: new Map([['x', { appearance: null } as never]]) });
    expect(keepsImagesInlineNow('ordinaire')).toBe(true);
  });

  it('fichiers collés ou déposés : l’image dans le contenu ; un autre fichier reste une pièce jointe', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    onPaste?.(
      editor,
      [file('image', 'image/png'), file('Devis.pdf', 'application/pdf')],
      undefined,
    );
    await settle();
    onDrop?.(editor, [file('Carte.jpg', 'image/jpeg')], 1);
    await settle();
    const images = blocks(editor).filter((b) => b.type === 'image');
    expect(images.map((b) => b.attrs)).toEqual([
      { src: REDRAWN, alt: 'Carte', ratio: 0.5 },
      { src: REDRAWN, alt: 'image', ratio: 0.5 },
    ]);
    // Seul le PDF est parti au dossier des pièces jointes (comme avant le lot M1.3).
    expect(saveAttachment.mock.calls.map(([sent]) => sent.name)).toEqual(['Devis.pdf']);
  });

  it('HTML ou Markdown collé : son image `data:` reste telle qu’elle arrive, comme avant l’ADR', async () => {
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<p>Texte collé</p><img src="${PNG}" alt="Schéma">`);
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({ src: PNG, alt: 'Schéma' });
    const other = await mount(doc(paragraph('Avant')));
    other.commands.focus('end');
    const text = `Voici\n\n![Plan](${PNG})`;
    const event = new Event('paste');
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? text : ''), files: [] },
    });
    act(() => {
      other.view.pasteText(text, event as ClipboardEvent);
    });
    await settle();
    expect(imageOf(other)?.attrs).toEqual({ src: PNG, alt: 'Plan' });
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(errors()).toEqual([]);
  });

  it('bloc image copié d’une page ordinaire : son image entre dans le contenu, la pièce jointe n’est plus citée', async () => {
    const here = '22222222-2222-4222-8222-222222222222.png';
    loadable.add(address(here));
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<img src="${PNG}" data-attachment="${here}" alt="Photo">`);
    // Tout de suite : un bloc en attente, qui ne cite déjà plus la pièce jointe.
    expect(imageOf(editor)?.attrs).toEqual({ alt: 'Photo' });
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({ src: REDRAWN, alt: 'Photo', ratio: 0.5 });
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(errors()).toEqual([]);
  });

  it('bloc copié sans son image (pièce jointe seule) : le fichier est lu ici et redessiné dans le contenu', async () => {
    const here = '33333333-3333-4333-8333-333333333333.png';
    const fetched = vi.fn(async (_url: string) => ({
      ok: true,
      blob: async () => new Blob([new Uint8Array(8)], { type: 'image/png' }),
    }));
    vi.stubGlobal('fetch', fetched);
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<img data-attachment="${here}" alt="Photo">`);
    await settle();
    expect(fetched).toHaveBeenCalledWith(address(here));
    expect(imageOf(editor)?.attrs).toEqual({ src: REDRAWN, alt: 'Photo', ratio: 0.5 });
    expect(saveAttachment).not.toHaveBeenCalled();
  });

  it('pièce jointe citée mais absente ici, sans image : le bloc la cite de nouveau, et c’est dit', async () => {
    const elsewhere = '44444444-4444-4444-8444-444444444444.png';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    const editor = await mount(doc(paragraph('Avant')));
    editor.commands.focus('end');
    paste(editor, `<img data-attachment="${elsewhere}" alt="Photo">`);
    await settle();
    expect(imageOf(editor)?.attrs).toEqual({ attachment: elsewhere, alt: 'Photo' });
    expect(errors()).toHaveLength(1);
    expect(saveAttachment).not.toHaveBeenCalled();
  });
});
