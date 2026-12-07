// Blocs image et fichier vides, encart de fichiers : un fichier venu du Finder y entre, une image
// tirée dans la fenêtre jamais (WebKit y met l'image en `Files`).
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n';
import type { AttachmentRef } from '@/lib/attachments';
import { useToasts } from '@/store/toasts';
import { dragFromApp, dropFromOutside } from '@/test/dragEvents';
import { documentExtensions } from './extensions';

const { saveAttachment } = vi.hoisted(() => ({
  saveAttachment: vi.fn(async (file: File): Promise<AttachmentRef> => ({
    id: `piece-${file.name}`,
    name: file.name,
    mime: file.type,
    size: file.size,
  })),
}));
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  saveAttachment,
  attachmentUrl: async (id: string) => `asset://localhost/attachments/${id}`,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne mesure rien : le curseur de dépôt de ProseMirror cherche la position sous le pointeur
// à chaque `dragover`. Rien sous le pointeur et des rectangles vides lui suffisent.
document.elementFromPoint ??= () => null;
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

const notes = () => new File(['texte'], 'notes.txt', { type: 'text/plain' });
const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await new Promise((done) => setTimeout(done, 0));
  });

let host: HTMLDivElement;
let root: Root;
let editor: Editor;

async function mount(block: JSONContent) {
  editor = new Editor({
    extensions: documentExtensions('page'),
    content: { type: 'doc', content: [{ type: 'paragraph' }, block] },
  });
  await act(async () => root.render(<EditorContent editor={editor} />));
  await settle();
}

beforeEach(() => {
  saveAttachment.mockClear();
  useToasts.setState({ toasts: [] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  document.dispatchEvent(new Event('pointerdown'));
  act(() => root.unmount());
  editor.destroy();
  host.remove();
});

const messages = () => useToasts.getState().toasts.map((toast) => toast.message);
/** Image tirée ailleurs dans la fenêtre (une icône de page, une vignette…). */
const appImage = () => document.body.appendChild(document.createElement('img'));

describe('bloc image vide', () => {
  // Un fichier qui n'est pas une image est refusé par un message : on voit ainsi s'il a été lu.
  const image = { type: 'image', attrs: {} };

  it('un fichier venu du Finder est lu', async () => {
    await mount(image);
    dropFromOutside(host.querySelector('.media-drop')!, [notes()]);
    await settle();
    expect(messages()).toContain(t('editor.media.notImage'));
  });

  it("une image tirée dans la fenêtre n'est pas lue", async () => {
    await mount(image);
    const source = appImage();
    dragFromApp(source, host.querySelector('.media-drop')!, [notes()]);
    await settle();
    expect(messages()).toEqual([]);
    source.remove();
  });
});

describe('bloc fichier vide', () => {
  const file = { type: 'attachment', attrs: {} };

  it('un fichier venu du Finder est enregistré', async () => {
    await mount(file);
    dropFromOutside(host.querySelector('.media-drop')!, [notes()]);
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
  });

  it("une image tirée dans la fenêtre n'est pas enregistrée", async () => {
    await mount(file);
    const source = appImage();
    dragFromApp(source, host.querySelector('.media-drop')!, [notes()]);
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    source.remove();
  });
});

describe('encart de fichiers', () => {
  const box = { type: 'fileBox', attrs: {}, content: [] };
  const attachments = () => {
    const found: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'attachment') found.push(node.attrs.name as string);
    });
    return found;
  };

  it('un fichier venu du Finder y est ajouté', async () => {
    await mount(box);
    const drop = dropFromOutside(host.querySelector('.file-box')!, [notes()]);
    await settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(attachments()).toEqual(['notes.txt']);
  });

  it("une image tirée dans la fenêtre n'y est pas ajoutée", async () => {
    await mount(box);
    const source = appImage();
    dragFromApp(source, host.querySelector('.file-box')!, [notes()]);
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(attachments()).toEqual([]);
    source.remove();
  });
});
