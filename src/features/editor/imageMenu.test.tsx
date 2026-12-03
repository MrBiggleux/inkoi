// Menu d'une image de document (demande du 1er décembre 2026) : chaque entrée, le clic droit, le
// clavier, la lecture seule et l'image introuvable.
import { Editor, Extension, type JSONContent } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { MotionGlobalConfig } from 'motion/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu } from '@/bestiaire/Menu';
import { useMenu } from '@/bestiaire/contextMenu';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { documentExtensions } from './extensions';
import { ImageCover } from './imageCover';
import { imageFileName, imageMenuItems } from './imageMenu';

// Adresses des pièces jointes, choix d'un fichier et enregistrement d'une image : remplacés.
const { attachmentUrl, pickImageFile, addImage, journal } = vi.hoisted(() => ({
  attachmentUrl: vi.fn<(id: string) => Promise<string>>(),
  pickImageFile: vi.fn<() => Promise<File | null>>(),
  addImage: vi.fn<(file: File, inline: boolean) => Promise<Record<string, unknown>>>(),
  // La page est-elle une entrée du journal (ses images restent intégrées) ?
  journal: { entry: false },
}));
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  attachmentUrl,
}));
vi.mock('@/lib/files', async (original) => ({
  ...(await original<typeof import('@/lib/files')>()),
  pickImageFile,
}));
vi.mock('./imageUpload', async (original) => ({
  ...(await original<typeof import('./imageUpload')>()),
  addImage,
  keepsImagesInline: async () => journal.entry,
  keepsImagesInlineNow: () => journal.entry,
}));

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne calcule aucune géométrie : ProseMirror en demande pour montrer la sélection.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const WEB = 'https://exemple.org/photo.jpg';
const address = (id: string) => `asset://localhost/attachments/${id}`;
let serial = 0;
const freshId = () => `10000000-0000-4000-8000-${String(++serial).padStart(12, '0')}.jpg`;

const image = (attrs: Record<string, unknown>): JSONContent => ({ type: 'image', attrs });
const text = (value: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

let host: HTMLDivElement;
let editor: Editor;
let unmount: () => void;
const toCover = vi.fn<(editor: Editor, pos: number) => void>();

/** Clics droits que l'éditeur reçoit (ses propres menus : sélection, orthographe). */
const editorMenu = vi.fn<(target: string) => void>();
const EditorMenu = Extension.create({
  name: 'editorMenuProbe',
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        handleDOMEvents: {
          contextmenu: (_view, event) => {
            editorMenu((event.target as HTMLElement).tagName);
            return false;
          },
        },
      },
    }),
  ],
});

/** Monte l'éditeur ; `cover` : avec un hôte qui sait mettre une image en couverture. */
async function mount(content: JSONContent, { cover = false } = {}) {
  editor = new Editor({
    extensions: [
      ...documentExtensions('page'),
      EditorMenu,
      ...(cover ? [ImageCover.configure({ toCover })] : []),
    ],
    content,
  });
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    editor.destroy();
  };
  await act(async () => {
    root.render(
      <>
        <EditorContent editor={editor} />
        <ContextMenu />
      </>,
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
}

/** Réponse du webview à la lecture d'une image (jsdom n'a pas le `Blob` de `Response`). */
const answer = (type: string) =>
  vi.fn(async () => ({ ok: true, blob: async () => new Blob(['octets'], { type }) }));

const settle = (ms = 0) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.image-actions button')];
const entries = () => [...document.querySelectorAll<HTMLButtonElement>('.context-menu .menu-item')];
const labels = () => entries().map((entry) => entry.textContent);
const entry = (label: string) => entries().find((e) => e.textContent === label)!;
const toasts = () => useToasts.getState().toasts.map((toast) => toast.message);
const key = (target: Element, name: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
    );
  });

/** Ouvre le menu de l'image par son bouton, à la souris. */
async function openMenu(index = 0) {
  await act(async () => {
    // `detail: 1` : un clic de pointeur (0 : venu du clavier).
    buttons()[index].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
}
const choose = (label: string) => act(async () => entry(label).click());

const SAVE = 'Enregistrer sous…';
const COPY = "Copier l'image";
const ZOOM = 'Ouvrir en grand';
const REPLACE = 'Remplacer…';
const COVER = 'Mettre en couverture';
const REMOVE = 'Supprimer';

beforeEach(() => {
  // Menus et fenêtres sans animation : leur sortie est immédiate.
  MotionGlobalConfig.skipAnimations = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  attachmentUrl.mockReset();
  attachmentUrl.mockImplementation(async (id) => address(id));
  pickImageFile.mockReset();
  addImage.mockReset();
  toCover.mockReset();
  editorMenu.mockReset();
  journal.entry = false;
  useToasts.setState({ toasts: [] });
  vi.stubGlobal('fetch', answer('image/jpeg'));
});
afterEach(() => {
  act(() => useMenu.getState().hide());
  unmount();
  host.remove();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('menu d’une image : entrées', () => {
  it('un seul bouton par image, qui ouvre le menu du kit', async () => {
    await mount(doc(image({ attachment: freshId() }), image({ src: PNG })));
    expect(buttons()).toHaveLength(2);
    expect(buttons()[0].getAttribute('aria-haspopup')).toBe('menu');
    expect(buttons()[0].getAttribute('aria-label')).toBe(t('editor.media.menu.label'));
    await openMenu();
    // Sans hôte qui sache le faire, pas de « Mettre en couverture ».
    expect(labels()).toEqual([SAVE, COPY, ZOOM, REPLACE, REMOVE]);
    expect(entries().every((e) => !e.disabled)).toBe(true);
  });

  it('« Mettre en couverture » là où l’hôte la propose, et elle part du bon bloc', async () => {
    await mount(doc(text('Avant'), image({ attachment: freshId() })), { cover: true });
    await openMenu();
    expect(labels()).toEqual([SAVE, COPY, ZOOM, REPLACE, COVER, REMOVE]);
    await choose(COVER);
    expect(toCover).toHaveBeenCalledTimes(1);
    const pos = toCover.mock.calls[0][1];
    expect(editor.state.doc.nodeAt(pos)?.type.name).toBe('image');
  });

  it('image intégrée (data:) : l’entrée reste, allumée ; adresse http: : éteinte, avec sa raison', async () => {
    await mount(doc(image({ src: PNG }), image({ src: 'http://exemple.org/c.jpg' })), {
      cover: true,
    });
    await openMenu(0);
    expect(entry(COVER).disabled).toBe(false);
    await choose(COVER);
    expect(toCover).toHaveBeenCalledTimes(1);
    await openMenu(1);
    const blocked = entries().find((e) => e.textContent?.startsWith(COVER))!;
    expect(blocked.disabled).toBe(true);
    expect(blocked.textContent).toBe('Mettre en couverture : adresse http: non sécurisée');
  });

  it('« Enregistrer sous… » : le fichier lu, sous le nom de l’image et son extension', async () => {
    const saveFile = vi.spyOn(backend, 'saveFile').mockResolvedValue(true);
    const id = freshId();
    await mount(doc(image({ attachment: id, alt: 'Phare du Créac’h' })));
    await openMenu();
    await choose(SAVE);
    await settle();
    expect(fetch).toHaveBeenCalledWith(address(id));
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [name, blob] = saveFile.mock.calls[0];
    expect(name).toBe('Phare du Créac’h.jpg');
    expect(blob.type).toBe('image/jpeg');
    expect(toasts()).toEqual([]);
  });

  it('« Enregistrer sous… » : une lecture refusée est dite, rien n’est écrit', async () => {
    const saveFile = vi.spyOn(backend, 'saveFile').mockResolvedValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await mount(doc(image({ src: WEB })));
    await openMenu();
    await choose(SAVE);
    await settle();
    expect(saveFile).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["L'image n'a pas été enregistrée : L'image n'a pas pu être lue."]);
  });

  it('« Copier l’image » : un PNG demandé au presse-papiers dans le geste', async () => {
    const write = vi.fn(async (items: ClipboardItem[]) => {
      // Le webview lit l'image donnée en promesse.
      await (items[0] as unknown as { data: Record<string, Promise<Blob>> }).data['image/png'];
    });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(public data: Record<string, Promise<Blob>>) {}
      },
    );
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });
    vi.stubGlobal('fetch', answer('image/png'));
    await mount(doc(image({ attachment: freshId() })));
    await openMenu();
    // L'écriture part pendant le clic, avant toute attente (WebKit la refuserait sinon).
    act(() => entry(COPY).click());
    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0][0][0] as unknown as { data: Record<string, Promise<Blob>> };
    expect(Object.keys(item.data)).toEqual(['image/png']);
    expect((await item.data['image/png']).type).toBe('image/png');
    await settle();
    expect(toasts()).toEqual(['Image copiée.']);
  });

  it('« Copier l’image » : un webview sans presse-papiers d’images le dit', async () => {
    vi.stubGlobal('ClipboardItem', undefined);
    await mount(doc(image({ attachment: freshId() })));
    await openMenu();
    await choose(COPY);
    await settle();
    expect(toasts()).toEqual([t('editor.media.menu.copyUnavailable')]);
  });

  it('« Ouvrir en grand » : une fenêtre du kit, fermée par Échap, focus rendu', async () => {
    const id = freshId();
    await mount(doc(image({ attachment: id, alt: 'Phare', caption: 'Le phare' })));
    await openMenu();
    await choose(ZOOM);
    await settle(30);
    const modal = document.querySelector<HTMLElement>('.modal.image-zoom')!;
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.querySelector('h2')!.textContent).toBe('Le phare');
    expect(modal.querySelector('img')!.getAttribute('src')).toBe(address(id));
    expect(modal.contains(document.activeElement)).toBe(true);
    await key(document.activeElement!, 'Escape');
    await settle(30);
    expect(document.querySelector('.modal.image-zoom')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(host.contains(document.activeElement)).toBe(true);
  });

  it('« Remplacer… » : la nouvelle image à la place, légende et largeur gardées', async () => {
    const [before, after] = [freshId(), freshId()];
    pickImageFile.mockResolvedValue(new File(['x'], 'neuve.jpg', { type: 'image/jpeg' }));
    addImage.mockResolvedValue({ attachment: after, src: null, ratio: 0.5, alt: 'neuve' });
    await mount(doc(image({ attachment: before, alt: 'Ancienne', caption: 'Légende', width: 60 })));
    await openMenu();
    await choose(REPLACE);
    await settle();
    expect(editor.getJSON().content![0].attrs).toMatchObject({
      attachment: after,
      src: null,
      alt: 'neuve',
      caption: 'Légende',
      width: 60,
      ratio: 0.5,
    });
  });

  it('« Remplacer… » : choix annulé, rien ne change ; bloc retiré entre-temps, c’est dit', async () => {
    const id = freshId();
    pickImageFile.mockResolvedValueOnce(null);
    await mount(doc(image({ attachment: id }), text('Suite')));
    await openMenu();
    await choose(REPLACE);
    await settle();
    expect(addImage).not.toHaveBeenCalled();
    expect(editor.getJSON().content![0].attrs).toMatchObject({ attachment: id });

    let release = (_: Record<string, unknown>) => {};
    pickImageFile.mockResolvedValueOnce(new File(['x'], 'neuve.jpg', { type: 'image/jpeg' }));
    addImage.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    await openMenu();
    await choose(REPLACE);
    await settle();
    // Le bloc quitte le document pendant l'enregistrement de la nouvelle image.
    act(() => void editor.commands.deleteRange({ from: 0, to: 1 }));
    await act(async () => release({ attachment: freshId(), src: null, ratio: 1, alt: 'neuve' }));
    await settle();
    expect(JSON.stringify(editor.getJSON())).not.toContain('"image"');
    expect(toasts()).toHaveLength(1);
  });

  it('« Supprimer » : le bloc quitte le document, le focus reste dans le texte', async () => {
    await mount(doc(text('Avant'), image({ attachment: freshId() }), text('Après')));
    await openMenu();
    await choose(REMOVE);
    await settle(30);
    expect(editor.getJSON().content!.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
    expect(document.activeElement).not.toBe(document.body);
    expect(editor.view.dom.contains(document.activeElement)).toBe(true);
  });
});

describe('menu d’une image : clic droit', () => {
  const rightClick = (target: Element) => {
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 50,
    });
    act(() => void target.dispatchEvent(event));
    return event;
  };

  it('sur l’image : le menu d’Inkoi à la place de celui du webview', async () => {
    await mount(doc(image({ attachment: freshId() })));
    const event = rightClick(host.querySelector('.image-block img')!);
    expect(event.defaultPrevented).toBe(true);
    expect(labels()).toEqual([SAVE, COPY, ZOOM, REPLACE, REMOVE]);
    // Fermé par Échap : le focus n'est pas perdu (l'éditeur n'avait pas le focus avant).
    await key(document.body, 'Escape');
    expect(entries()).toEqual([]);
    expect(document.activeElement).toBe(buttons()[0]);
  });

  it('ailleurs, le menu du système reste : légende de l’image, texte de la page', async () => {
    await mount(doc(text('Un paragraphe'), image({ attachment: freshId(), caption: 'Légende' })));
    const caption = rightClick(host.querySelector('.image-caption')!);
    expect(caption.defaultPrevented).toBe(false);
    const paragraph = rightClick(host.querySelector('.ProseMirror p')!);
    expect(paragraph.defaultPrevented).toBe(false);
    expect(entries()).toEqual([]);
  });

  it('en lecture seule aussi, avec les seules entrées qui ne modifient rien', async () => {
    await mount(doc(image({ attachment: freshId() })), { cover: true });
    act(() => editor.setEditable(false, false));
    const event = rightClick(host.querySelector('.image-block img')!);
    expect(event.defaultPrevented).toBe(true);
    expect(labels()).toEqual([SAVE, COPY, ZOOM]);
  });
});

describe('menu d’une image : ce qui reste à l’éditeur', () => {
  const rightClick = (target: Element) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => void target.dispatchEvent(event));
    return event;
  };

  it('le clic droit sur l’image n’arrive pas aux menus de l’éditeur ; ailleurs, si', async () => {
    await mount(doc(text('Un paragraphe'), image({ attachment: freshId() })));
    rightClick(host.querySelector('.image-block img')!);
    expect(editorMenu).not.toHaveBeenCalled();
    expect(labels()).toContain(SAVE);
    act(() => useMenu.getState().hide());
    rightClick(host.querySelector('.ProseMirror p')!);
    expect(editorMenu).toHaveBeenCalledWith('P');
  });

  it('image prise dans une sélection plus large : le clic droit est pour la sélection', async () => {
    await mount(doc(text('Avant'), image({ attachment: freshId() }), text('Après')));
    await act(async () => {
      editor.chain().selectAll().run();
    });
    const event = rightClick(host.querySelector('.image-block img')!);
    // Le menu de l'image ne prend pas la place de celui de la sélection (et de sa copie).
    expect(editorMenu).toHaveBeenCalledWith('IMG');
    expect(event.defaultPrevented).toBe(false);
    expect(entries()).toEqual([]);
    // Sélectionnée seule, l'image garde son menu.
    editorMenu.mockClear();
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    await act(async () => {
      editor.chain().setNodeSelection(at).run();
    });
    expect(editor.state.selection.toJSON()).toMatchObject({ type: 'node' });
    const alone = rightClick(host.querySelector('.image-block img')!);
    expect(editorMenu).not.toHaveBeenCalled();
    expect(alone.defaultPrevented).toBe(true);
    expect(labels()).toContain(SAVE);
  });

  it('entrée du journal : une `data:` que le bandeau n’affiche pas garde l’entrée, éteinte', async () => {
    const SVG =
      'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';
    journal.entry = true;
    await mount(doc(image({ src: SVG }), image({ src: PNG })), { cover: true });
    await openMenu(0);
    const blocked = entries().find((e) => e.textContent?.startsWith(COVER))!;
    expect(blocked.textContent).toBe('Mettre en couverture : format non affiché en couverture');
    expect(blocked.disabled).toBe(true);
    act(() => useMenu.getState().hide());
    // Un PNG intégré s'affiche en couverture : l'entrée est allumée.
    await openMenu(1);
    expect(entry(COVER).disabled).toBe(false);
    act(() => useMenu.getState().hide());
    // Hors du journal, le même SVG sort en pièce jointe : l'entrée est allumée.
    journal.entry = false;
    await openMenu(0);
    expect(entry(COVER).disabled).toBe(false);
  });

  it('« Remplacer… » pendant que la page est gelée : la nouvelle image n’est pas posée, c’est dit', async () => {
    const id = freshId();
    let release = (_: Record<string, unknown>) => {};
    pickImageFile.mockResolvedValueOnce(new File(['x'], 'neuve.jpg', { type: 'image/jpeg' }));
    addImage.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    await mount(doc(image({ attachment: id })));
    await openMenu();
    await choose(REPLACE);
    await settle();
    // Un geste gèle la page pendant l'enregistrement de la nouvelle image (`freezePage`).
    act(() => editor.setEditable(false, false));
    await act(async () => release({ attachment: freshId(), src: null, ratio: 1, alt: 'neuve' }));
    await settle();
    expect(editor.getJSON().content![0].attrs).toMatchObject({ attachment: id });
    expect(toasts()).toHaveLength(1);
  });
});

describe('menu d’une image : lecture seule et image introuvable', () => {
  it('lecture seule : le bouton reste, sans « Remplacer », « Mettre en couverture » ni « Supprimer »', async () => {
    await mount(doc(image({ attachment: freshId() })), { cover: true });
    act(() => editor.setEditable(false, false));
    expect(buttons()).toHaveLength(1);
    await openMenu();
    expect(labels()).toEqual([SAVE, COPY, ZOOM]);
    expect(entries().every((e) => !e.disabled)).toBe(true);
  });

  it('image introuvable : ce qui a besoin du fichier est éteint, le reste marche', async () => {
    attachmentUrl.mockRejectedValue(new Error('invalidAttachment'));
    const saveFile = vi.spyOn(backend, 'saveFile').mockResolvedValue(true);
    await mount(doc(image({ attachment: freshId(), alt: 'Carte' }), text('Suite')), {
      cover: true,
    });
    expect(host.querySelector('.image-missing')).not.toBeNull();
    await openMenu();
    const state = Object.fromEntries(entries().map((e) => [e.textContent, e.disabled]));
    expect(state).toEqual({
      [SAVE]: true,
      [COPY]: true,
      [ZOOM]: true,
      [REPLACE]: false,
      'Mettre en couverture : image introuvable': true,
      [REMOVE]: false,
    });
    // Une entrée éteinte ne fait rien.
    act(() => entry(SAVE).click());
    await settle();
    expect(saveFile).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    act(() => useMenu.getState().hide());
    await openMenu();
    await choose(REMOVE);
    expect(editor.getJSON().content!.map((node) => node.type)).toEqual(['paragraph']);
  });

  it('bloc vide ou en cours d’envoi : pas de menu', async () => {
    await mount(doc(image({ src: null })));
    expect(buttons()).toEqual([]);
  });
});

describe('menu d’une image : clavier', () => {
  const imagePos = (src: string) => {
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image' && node.attrs.src === src) found = pos;
    });
    return found;
  };
  const WEB2 = 'https://exemple.org/b.jpg';
  /** Sélectionne l'image, le focus dans le document (TipTap le pose à l'image suivante). */
  const select = async (src: string) => {
    await act(async () => {
      editor.chain().setNodeSelection(imagePos(src)).focus().run();
    });
    await settle(30);
    expect(document.activeElement).toBe(editor.view.dom);
  };

  it('Tab sur l’image sélectionnée va à son bouton, dans tout éditeur ; Entrée ouvre le menu', async () => {
    await mount(
      doc(image({ src: WEB }), text('Entre'), {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [text('Premier')] },
          // Le second élément peut être décalé : Tab le ferait sans le raccourci de l'image.
          { type: 'listItem', content: [text('Élément'), image({ src: WEB2 })] },
        ],
      }),
    );
    await select(WEB2);
    const before = JSON.stringify(editor.getJSON());
    await key(editor.view.dom, 'Tab', { keyCode: 9 });
    await settle(10);
    expect(document.activeElement).toBe(buttons()[1]);
    expect(JSON.stringify(editor.getJSON())).toBe(before);
    // Entrée sur un bouton est un clic sans pointeur : le focus va à la première entrée.
    act(() => buttons()[1].click());
    await settle();
    expect(document.activeElement).toBe(entries()[0]);
    // Échap : le focus revient au bouton de l'image.
    await key(document.activeElement!, 'Escape');
    expect(entries()).toEqual([]);
    expect(document.activeElement).toBe(buttons()[1]);
  });

  it('Tab sur une image sélectionnée qui suit un encadré va à son bouton : elle n’entre pas dans l’encadré', async () => {
    // Tab fait entrer dans l'encadré le bloc de texte du curseur (`nestingKeys.ts`), jamais un bloc
    // sélectionné : il doit rester au bouton de l'image.
    await mount(doc({ type: 'callout', content: [text('Encadré')] }, image({ src: WEB2 })));
    await select(WEB2);
    const before = JSON.stringify(editor.getJSON());
    await key(editor.view.dom, 'Tab', { keyCode: 9 });
    await settle(10);
    expect(JSON.stringify(editor.getJSON())).toBe(before);
    expect(document.activeElement).toBe(buttons()[0]);
  });

  it.each([
    ['touche Menu', 'ContextMenu', {}],
    ['Maj + F10', 'F10', { shiftKey: true }],
  ])(
    '%s sur l’image sélectionnée : son menu, puis le focus revient sur l’image',
    async (_, name, init) => {
      await mount(doc(image({ src: WEB }), text('Entre'), image({ src: WEB2 })));
      await select(WEB2);
      await key(editor.view.dom, name, init);
      await settle();
      expect(labels()).toEqual([SAVE, COPY, ZOOM, REPLACE, REMOVE]);
      expect(document.activeElement).toBe(entries()[0]);
      // Les flèches parcourent le menu.
      await key(document.activeElement!, 'ArrowDown');
      expect(document.activeElement).toBe(entries()[1]);
      await key(document.activeElement!, 'Escape');
      expect(entries()).toEqual([]);
      // Le focus est rendu au document, là où est l'image : jamais à `<body>`. (Que l'image y reste
      // sélectionnée se vérifie dans un navigateur : jsdom ne rend pas la sélection d'un bloc.)
      expect(document.activeElement).toBe(editor.view.dom);
    },
  );

  it('sans image sélectionnée, Tab et la touche Menu restent à l’éditeur', async () => {
    await mount(doc(text('Texte'), image({ src: WEB })));
    await act(async () => {
      editor.chain().setTextSelection(2).focus().run();
    });
    await key(editor.view.dom, 'ContextMenu');
    await settle();
    expect(entries()).toEqual([]);
  });
});

describe('menu d’une image : règles', () => {
  it('nom proposé à l’enregistrement', () => {
    expect(imageFileName('Phare', 'abcdefgh-1234.webp', 'image/png')).toBe('Phare.webp');
    expect(imageFileName('', null, 'image/jpeg')).toBe('Image.jpg');
    expect(imageFileName(null, null, '')).toBe('Image.png');
    // Rien qu'un système de fichiers refuse, ni point final.
    expect(imageFileName('a/b\\c:d*e?f"g<h>i|j. ', null, 'image/gif')).toBe(
      'a b c d e f g h i j.gif',
    );
    expect(imageFileName('x'.repeat(200), null, 'image/png')).toHaveLength(84);
  });

  it('entrées selon l’état', () => {
    const actions = {
      saveAs: () => {},
      copy: () => {},
      zoom: () => {},
      replace: () => {},
      toCover: () => {},
      remove: () => {},
    };
    const named = (state: Parameters<typeof imageMenuItems>[1]) =>
      imageMenuItems(t, state, actions)
        .filter((item) => item && typeof item === 'object')
        .map((item) => (item as { label: string }).label);
    expect(named({ editable: false, available: true, cover: null })).toEqual([SAVE, COPY, ZOOM]);
    expect(named({ editable: true, available: true })).toEqual([SAVE, COPY, ZOOM, REPLACE, REMOVE]);
    expect(named({ editable: true, available: true, cover: null })).toContain(COVER);
  });
});
