// Aperçu de lien : disposition, textes saisis, chargement à l'écran seulement, lecteur, panneau
// Format, et ce que fait un appareil resté sur une version d'avant ce lot (Yjs).
import { Editor, type AnyExtension, type JSONContent } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      linkPreview: vi.fn(async (url: string) => ({
        url,
        title: 'Titre du site',
        description: 'Description du site',
        siteName: 'Exemple',
        image: 'https://exemple.org/image.jpg',
      })),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { strToU8, zipSync } from 'fflate';
import { FormatPanel } from '@/features/panels/FormatPanel';
import { readNotionExport } from '@/lib/notionImport';
import { backend } from '@/lib/backend';
import { linkLayoutOf, withPreview } from '@/lib/linkLayout';
import { fetchLinkPreview } from '@/lib/links';
import { useToasts } from '@/store/toasts';
import { activateEditor } from './activeEditor';
import { freezePage, trackEditor } from './editorFreeze';
import { retryListeners } from './retrySignal';
import { DocAttrsSync, FRAGMENT, normalizePm, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { LinkPreviewBlock } from './LinkPreviewBlock';
import { LinkPreviewBlockBefore } from './test-fixtures/LinkPreviewBlockBefore';
import {
  linkOnlyParagraph,
  linkPreviewToParagraph,
  paragraphToLinkPreview,
  setLinkPreviewAttrs,
} from './linkLayout';

const SITE = 'https://exemple.org/';
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const linkParagraph = (text: string, href: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }],
});
const card = (attrs: Record<string, unknown>): JSONContent => ({ type: 'linkPreview', attrs });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

/** Attributs des aperçus d'un JSON de document, sans les attributs nuls. */
const cardsOf = (json: unknown) => {
  const found: Record<string, unknown>[] = [];
  const visit = (node: JSONContent) => {
    if (node.type === 'linkPreview') found.push((node.attrs ?? {}) as Record<string, unknown>);
    (node.content ?? []).forEach(visit);
  };
  visit(normalizePm(json) as JSONContent);
  return found;
};
const cardPos = (editor: Editor, nth = 0) => {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'linkPreview') found.push(pos);
  });
  return found[nth];
};

const editors: Editor[] = [];
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  editors.splice(0).forEach((editor) => editor.destroy());
  vi.unstubAllGlobals();
});

// --- Appareil resté sur une version d'avant (essai demandé par le lot) -------------------------

describe('aperçu de lien : appareil resté sur une version d’avant (Yjs)', () => {
  /** Nœud `linkPreview` tel qu'il était avant ce lot : sans `layout`, `siteTitle`, `siteDescription`. */
  const LinkPreviewBefore = LinkPreviewBlock.extend({
    addAttributes() {
      const all = (this.parent?.() ?? {}) as Record<string, unknown>;
      const { layout: _l, siteTitle: _t, siteDescription: _d, ...before } = all;
      return before;
    },
  });
  const current = () => documentExtensions('page', true);
  const before = () =>
    current().map((e) => (e.name === 'linkPreview' ? LinkPreviewBefore : e)) as AnyExtension[];

  function editorOn(ydoc: Y.Doc, extensions: AnyExtension[], errors: string[] = []) {
    const editor = new Editor({
      extensions: [
        ...extensions,
        Collaboration.configure({ document: ydoc, field: FRAGMENT }),
        DocAttrsSync.configure({ document: ydoc }),
      ],
      enableContentCheck: true,
      onContentError: ({ error }) => errors.push(error.message),
    });
    editors.push(editor);
    return editor;
  }

  const SAISI = {
    url: SITE,
    status: 'ready',
    title: 'Titre saisi',
    description: 'Description saisie',
    siteTitle: 'Titre du site',
    siteDescription: 'Description du site',
    layout: 'row',
  };
  const CONTENT = doc(p('Avant'), card(SAISI), p('Après'), p('Loin'));
  const TEXTS = { url: SITE, title: 'Titre saisi', description: 'Description saisie' };

  /** Un appareil à jour écrit la page ; l'ancien la reçoit et l'ouvre. */
  function received() {
    const recent = new Y.Doc();
    const up = editorOn(recent, current());
    up.commands.setContent(CONTENT);
    const old = new Y.Doc();
    Y.applyUpdate(old, Y.encodeStateAsUpdate(recent));
    let written = 0;
    old.on('update', () => written++);
    const errors: string[] = [];
    const stale = editorOn(old, before(), errors);
    const back = () => {
      Y.applyUpdate(recent, Y.encodeStateAsUpdate(old, Y.encodeStateVector(recent)));
      return cardsOf(up.getJSON());
    };
    return { old, stale, errors, written: () => written, back };
  }

  it('ouvrir la page : sans erreur, rien d’écrit ; la carte montre les textes saisis', () => {
    const { old, stale, errors, written, back } = received();
    expect(errors).toEqual([]);
    expect(stale.isEditable).toBe(true);
    expect(written()).toBe(0);
    expect(cardsOf(stale.getJSON())).toEqual([{ ...TEXTS, status: 'ready' }]);
    expect(cardsOf(yDocToJson(old))).toEqual([SAISI]);
    expect(back()).toEqual([SAISI]);
  });

  it('frappe dans un paragraphe, voisin ou non : la disposition reste dans l’état synchronisé', () => {
    const { old, stale, back } = received();
    stale.commands.insertContentAt(3, 'x');
    stale.commands.insertContentAt(stale.state.doc.content.size - 1, ' ajout');
    expect(cardsOf(yDocToJson(old))).toEqual([SAISI]);
    expect(back()).toEqual([SAISI]);
    // Limite : le JSON de la page qu'il enregistre, lui, ne l'a pas.
    expect(cardsOf(stale.getJSON())[0].layout).toBeUndefined();
  });

  it.each([
    [
      'un bloc inséré juste avant la carte',
      (s: Editor) => s.chain().setTextSelection(6).splitBlock().run(),
    ],
    [
      'le paragraphe voisin supprimé',
      (s: Editor) => s.commands.deleteRange({ from: 0, to: s.state.doc.firstChild!.nodeSize }),
    ],
    [
      'la carte modifiée',
      (s: Editor) => s.view.dispatch(s.state.tr.setNodeAttribute(cardPos(s), 'status', 'error')),
    ],
  ])('%s : la disposition se perd (limite acceptée), adresse et textes restent', (_, act) => {
    const { old, stale, back } = received();
    act(stale);
    const [kept] = cardsOf(yDocToJson(old));
    expect(kept).toMatchObject(TEXTS);
    expect(kept.layout).toBeUndefined();
    const [arrived] = back();
    expect(arrived).toMatchObject(TEXTS);
    // L'appareil à jour la montre avec la disposition par défaut, sans erreur.
    expect(linkLayoutOf(arrived)).toBe('small');
    // Notes du site perdues aussi : les textes sont tenus pour saisis, une actualisation les garde.
    const refreshed = { ...arrived, ...withPreview({ url: SITE, title: 'Autre' }) };
    expect(refreshed).toMatchObject({ title: 'Titre saisi', description: 'Description saisie' });
  });
});

// --- Appareil d'avant monté avec sa vue (relecture de la PR 579, point 3) ---------------------

describe('aperçu de lien : appareil d’avant ouvert en même temps, avec sa vue', () => {
  const before = () =>
    documentExtensions('page', true).map((e) =>
      e.name === 'linkPreview' ? LinkPreviewBlockBefore : e,
    ) as AnyExtension[];

  /** Deux appareils sur le même document, synchronisés à chaque modification, montés en React. */
  async function twoDevices(content: JSONContent) {
    const [recent, old] = [new Y.Doc(), new Y.Doc()];
    recent.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'old') Y.applyUpdate(old, update, 'recent');
    });
    old.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'recent') Y.applyUpdate(recent, update, 'old');
    });
    // Le contenu tel que l'import l'écrit, avant que personne n'ouvre la page.
    const seed = new Editor({
      extensions: [
        ...documentExtensions('page', true),
        Collaboration.configure({ document: recent, field: FRAGMENT }),
      ],
    });
    seed.commands.setContent(content);
    seed.destroy();
    const mountOn = async (ydoc: Y.Doc, extensions: AnyExtension[]) => {
      const editor = new Editor({
        extensions: [...extensions, Collaboration.configure({ document: ydoc, field: FRAGMENT })],
      });
      editors.push(editor);
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      cleanups.push(() => {
        act(() => root.unmount());
        host.remove();
      });
      await act(async () => root.render(<EditorContent editor={editor} />));
      return { editor, host };
    };
    // L'ancien appareil ouvre la page le premier.
    const stale = await mountOn(old, before());
    await settle();
    const up = await mountOn(recent, documentExtensions('page', true));
    await settle();
    await settle();
    // Écritures de chaque appareil (mises à jour Yjs nées chez lui), pour voir un va-et-vient.
    const writes = { recent: 0, old: 0 };
    recent.on('update', (_: Uint8Array, origin: unknown) => origin !== 'old' && writes.recent++);
    old.on('update', (_: Uint8Array, origin: unknown) => origin !== 'recent' && writes.old++);
    return { up, stale, writes };
  }
  const titles = (...editors: Editor[]) =>
    editors.map((editor) => cardsOf(editor.getJSON()).map((attrs) => attrs.title));

  it('carte importée de Craft : l’ancien appareil ne remplace pas le titre importé', async () => {
    const zip = zipSync({
      'Liens.md': strToU8('# Liens\n\n[Lien de Craft](https://exemple.org/craft)\n'),
    });
    const [page] = readNotionExport(zip, new Set(), 'craft').pages;
    const { up, stale } = await twoDevices(page.content as JSONContent);
    expect(titles(up.editor, stale.editor)).toEqual([['Lien de Craft'], ['Lien de Craft']]);
  });

  it('paragraphe transformé en carte : le texte du lien reste le titre chez les deux', async () => {
    const { up, stale } = await twoDevices(doc(linkParagraph('Mon lien', `${SITE}transforme`)));
    await act(async () => {
      up.editor.view.dispatch(
        up.editor.state.tr.setSelection(TextSelection.create(up.editor.state.doc, 3)),
      );
      paragraphToLinkPreview(up.editor);
    });
    await settle();
    await settle();
    expect(titles(up.editor, stale.editor)).toEqual([['Mon lien'], ['Mon lien']]);
  });

  it('carte au titre vide, chargée sur l’appareil à jour : un ancien qui insère un bloc à côté ne la laisse pas sans titre', async () => {
    vi.mocked(backend.linkPreview).mockClear();
    const url = `${SITE}titre-vide`;
    const { up, stale, writes } = await twoDevices(
      doc(
        p('Avant'),
        card({
          url,
          status: 'ready',
          siteTitle: 'Titre du site',
          siteDescription: 'Description du site',
        }),
      ),
    );
    expect(backend.linkPreview).not.toHaveBeenCalled();
    // Entrée à la fin du paragraphe d'avant, sur l'ancien appareil : y-prosemirror y retire les
    // notes du site, qu'il ne connaît pas.
    await act(async () => {
      stale.editor.chain().setTextSelection(6).splitBlock().run();
    });
    await settle();
    await settle();
    // L'appareil à jour relit l'aperçu (la carte est à l'écran) et retrouve ses notes, sans
    // écrire de titre ; l'ancien, qui ne touche plus à rien, n'écrit plus rien.
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    const [attrs] = cardsOf(up.editor.getJSON());
    expect(attrs).toMatchObject({
      siteTitle: 'Titre du site',
      siteDescription: 'Description du site',
    });
    expect(attrs.title).toBeUndefined();
    expect(up.host.querySelector('.link-title')?.textContent).toBe('Titre du site');
    const settled = { ...writes };
    await settle();
    await settle();
    expect(writes).toEqual(settled);
    expect(writes.old).toBe(1);
  });

  it('site lu, sans titre ni description : la carte n’est pas relue à chaque ouverture', async () => {
    vi.mocked(backend.linkPreview).mockClear();
    const url = `${SITE}sans-titre`;
    await mount(doc(card({ url, status: 'ready', siteTitle: '', siteDescription: '' })));
    await settle();
    expect(backend.linkPreview).not.toHaveBeenCalled();
  });

  it('« Actualiser l’aperçu » sur l’appareil à jour : le titre saisi ne change nulle part', async () => {
    const { up, stale } = await twoDevices(
      doc(
        card({
          url: `${SITE}actualise`,
          status: 'ready',
          title: 'Titre saisi',
          siteTitle: 'Ancien',
        }),
      ),
    );
    const refresh = [
      ...up.host.querySelectorAll<HTMLButtonElement>('.link-block-actions button'),
    ].find((b) => b.title === "Actualiser l'aperçu")!;
    await act(async () => refresh.click());
    await settle();
    await settle();
    expect(titles(up.editor, stale.editor)).toEqual([['Titre saisi'], ['Titre saisi']]);
  });
});

// --- Éditeur monté -----------------------------------------------------------------------------

const settle = () => act(async () => new Promise<void>((done) => setTimeout(done, 20)));

/** `IntersectionObserver` simulé : rien n'est à l'écran tant qu'on ne le dit pas. */
function stubObserver() {
  const observed = new Map<
    Element,
    (entries: { isIntersecting: boolean; target: Element }[]) => void
  >();
  let instances = 0;
  class Observer {
    constructor(
      private callback: (entries: { isIntersecting: boolean; target: Element }[]) => void,
    ) {
      instances++;
    }
    observe(element: Element) {
      observed.set(element, this.callback);
    }
    unobserve(element: Element) {
      observed.delete(element);
    }
    disconnect() {
      observed.clear();
    }
  }
  vi.stubGlobal('IntersectionObserver', Observer);
  return {
    count: () => observed.size,
    instances: () => instances,
    show: (element: Element) =>
      act(async () => observed.get(element)?.([{ isIntersecting: true, target: element }])),
    hide: (element: Element) =>
      act(async () => observed.get(element)?.([{ isIntersecting: false, target: element }])),
  };
}

async function mount(content: JSONContent, withPanel = false) {
  const editor = new Editor({ extensions: documentExtensions('D'), content });
  editors.push(editor);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const release = activateEditor(editor);
  cleanups.push(() => {
    act(() => root.unmount());
    release();
    host.remove();
  });
  await act(async () =>
    root.render(
      <>
        <EditorContent editor={editor} />
        {withPanel && <FormatPanel />}
      </>,
    ),
  );
  await settle();
  return { editor, host };
}

describe('aperçu de lien : chargement', () => {
  beforeEach(() => vi.mocked(backend.linkPreview).mockClear());

  it('un document de 2 000 blocs ne charge que les aperçus à l’écran', async () => {
    const screen = stubObserver();
    const blocks: JSONContent[] = [];
    for (let i = 0; i < 2000; i++)
      blocks.push(
        i % 10 === 0 ? card({ url: `${SITE}page-${i}`, status: 'loading' }) : p(`Bloc ${i}`),
      );
    const { host } = await mount(doc(...blocks));
    expect(screen.count()).toBe(200);
    // Un seul observateur pour tous les blocs en attente.
    expect(screen.instances()).toBe(1);
    expect(backend.linkPreview).not.toHaveBeenCalled();
    const [first] = host.querySelectorAll('.link-block');
    await screen.show(first);
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    expect(backend.linkPreview).toHaveBeenCalledWith(`${SITE}page-0`);
  });

  it('titre venu d’un import : gardé, le site noté à côté ; description vide : celle du site montrée', async () => {
    // Sans `IntersectionObserver` (jsdom), le bloc est tenu pour visible : son aperçu se charge.
    const { editor, host } = await mount(
      doc(card({ url: SITE, status: 'pending', title: 'Lien de Craft' })),
    );
    await settle();
    const [attrs] = cardsOf(editor.getJSON());
    expect(attrs).toMatchObject({
      status: 'ready',
      title: 'Lien de Craft',
      siteTitle: 'Titre du site',
      siteDescription: 'Description du site',
    });
    // La description du bloc reste vide : celle du site se montre, sans être écrite dans le bloc.
    expect(attrs.description).toBeUndefined();
    expect(host.querySelector('.link-description')?.textContent).toBe('Description du site');
  });

  /** Transactions qui changent le document, à partir de maintenant. */
  const docWrites = (editor: Editor) => {
    let count = 0;
    editor.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) count++;
    });
    return () => count;
  };

  it('page importée de Craft ouverte hors ligne : rien d’écrit, titre importé montré ; chargée quand le réseau revient', async () => {
    const screen = stubObserver();
    vi.mocked(backend.linkPreview).mockClear();
    vi.mocked(backend.linkPreview).mockRejectedValueOnce(new Error('hors ligne'));
    const url = `${SITE}hors-ligne`;
    const { editor, host } = await mount(
      doc(card({ url, status: 'pending', title: 'Lien de Craft' })),
    );
    const writes = docWrites(editor);
    const block = host.querySelector('.link-block')!;
    await screen.show(block);
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    expect(writes()).toBe(0);
    expect(cardsOf(editor.getJSON())[0].status).toBe('pending');
    // La carte montre ce qu'elle a : le titre importé, sans squelette ni « indisponible ».
    expect(host.querySelector('.link-title')?.textContent).toBe('Lien de Craft');
    expect(host.querySelector('.skeleton, .link-error')).toBeNull();
    // Sans rafale : rien de plus tant qu'elle reste à l'écran, ni quand elle y revient aussitôt.
    await screen.show(block);
    await screen.hide(block);
    await screen.show(block);
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    // Plus tard, le réseau revenu : à son prochain passage à l'écran, la carte se charge.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    await screen.hide(block);
    await screen.show(block);
    await settle();
    vi.mocked(Date.now).mockRestore();
    expect(backend.linkPreview).toHaveBeenCalledTimes(2);
    expect(cardsOf(editor.getJSON())[0]).toMatchObject({
      status: 'ready',
      title: 'Lien de Craft',
      siteTitle: 'Titre du site',
    });
  });

  it('éditeur en lecture seule (page en attente, version affichée) : rien de lu, rien d’écrit', async () => {
    vi.mocked(backend.linkPreview).mockClear();
    const url = `${SITE}lecture-seule`;
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(card({ url, status: 'pending', title: 'T' }), card({ url, status: 'ready' })),
      editable: false,
    });
    editors.push(editor);
    const writes = docWrites(editor);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    cleanups.push(() => {
      act(() => root.unmount());
      host.remove();
    });
    await act(async () => root.render(<EditorContent editor={editor} />));
    await settle();
    expect(backend.linkPreview).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
    // Rien ne se charge : la carte montre ce qu'elle a (titre importé), jamais de squelette.
    expect(host.querySelector('.skeleton')).toBeNull();
    expect(host.querySelector('.link-title')?.textContent).toBe('T');
  });

  /** Bouton « Actualiser » de la carte, s'il est là. */
  const refreshButton = (host: HTMLElement) =>
    [...host.querySelectorAll<HTMLButtonElement>('.link-block-actions button')].find(
      (b) => b.title === "Actualiser l'aperçu",
    );

  it.each([
    [
      'action de l’IA (`setEditable`)',
      (editor: Editor) => {
        editor.setEditable(false);
        return () => editor.setEditable(true);
      },
    ],
    [
      '« Alléger » ou déplacement d’image (`freezePage`)',
      (editor: Editor) => {
        cleanups.push(trackEditor('D', editor));
        const frozen = freezePage('D');
        return () => frozen.thaw();
      },
    ],
  ])(
    'éditeur non modifiable pendant la requête, %s : rien d’écrit, puis la carte se charge',
    async (_, lock) => {
      let answer: (preview: { url: string; title: string }) => void = () => {};
      const url = `${SITE}verrou-${_.length}`;
      vi.mocked(backend.linkPreview).mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve)),
      );
      const { editor, host } = await mount(doc(card({ url, status: 'pending', title: 'T' })));
      const writes = docWrites(editor);
      let unlock = () => {};
      await act(async () => {
        unlock = lock(editor);
      });
      await act(async () => answer({ url, title: 'Titre du site' }));
      await settle();
      expect(writes()).toBe(0);
      expect(host.querySelector('.skeleton')).toBeNull();
      await act(async () => unlock());
      await settle();
      expect(cardsOf(editor.getJSON())[0]).toMatchObject({
        status: 'ready',
        title: 'T',
        siteTitle: 'Titre du site',
      });
      expect(writes()).toBe(1);
      expect(refreshButton(host)).toBeDefined();
    },
  );

  it.each([
    [
      'action de l’IA (`setEditable`)',
      (editor: Editor) => {
        editor.setEditable(false);
        return () => editor.setEditable(true);
      },
    ],
    [
      '« Alléger » ou déplacement d’image (`freezePage`)',
      (editor: Editor) => {
        cleanups.push(trackEditor('D', editor));
        const frozen = freezePage('D');
        return () => frozen.thaw();
      },
    ],
  ])(
    '« Actualiser » puis éditeur non modifiable avant la réponse, %s : rien d’écrit pendant le verrou',
    async (_, lock) => {
      let answer: (preview: { url: string; title: string }) => void = () => {};
      const url = `${SITE}actualise-verrou-${_.length}`;
      const { editor, host } = await mount(
        doc(card({ url, status: 'ready', siteTitle: 'Ancien titre' })),
      );
      vi.mocked(backend.linkPreview).mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve)),
      );
      const writes = docWrites(editor);
      await act(async () => refreshButton(host)!.click());
      let unlock = () => {};
      await act(async () => {
        unlock = lock(editor);
      });
      await act(async () => answer({ url, title: 'Titre du site' }));
      await settle();
      expect(writes()).toBe(0);
      // L'actualisation reprend quand l'éditeur redevient modifiable.
      await act(async () => unlock());
      await settle();
      expect(writes()).toBe(1);
      expect(cardsOf(editor.getJSON())[0].siteTitle).toBe('Titre du site');
      expect(host.querySelector('.skeleton')).toBeNull();
      expect(refreshButton(host)).toBeDefined();
    },
  );

  it('retour sur la fenêtre pendant une actualisation lancée après un échec : pas de seconde requête', async () => {
    const screen = stubObserver();
    vi.mocked(backend.linkPreview).mockClear();
    vi.mocked(backend.linkPreview).mockRejectedValueOnce(new Error('hors ligne'));
    const url = `${SITE}focus-actualise`;
    const { host } = await mount(doc(card({ url, status: 'pending', title: 'T' })));
    await screen.show(host.querySelector('.link-block')!);
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    let answer: (preview: { url: string; title: string }) => void = () => {};
    vi.mocked(backend.linkPreview).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    await act(async () => refreshButton(host)!.click());
    expect(backend.linkPreview).toHaveBeenCalledTimes(2);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(backend.linkPreview).toHaveBeenCalledTimes(2);
    await act(async () => answer({ url, title: 'Titre du site' }));
  });

  it('carte prête qui se relit (notes retirées) : pas de squelette, son image reste visible', async () => {
    let answer: (preview: { url: string; title: string }) => void = () => {};
    const url = `${SITE}relue-avec-image`;
    vi.mocked(backend.linkPreview).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const image = 'https://exemple.org/vignette.jpg';
    const { host } = await mount(doc(card({ url, status: 'ready', image })));
    expect(backend.linkPreview).toHaveBeenLastCalledWith(url);
    expect(host.querySelector('.skeleton')).toBeNull();
    expect(host.querySelector('.link-thumb img')).not.toBeNull();
    await act(async () => answer({ url, title: 'Titre du site' }));
  });

  it('carte à charger qui a déjà un titre (import Craft) : pas de squelette pendant sa lecture', async () => {
    let answer: (preview: { url: string; title: string }) => void = () => {};
    const url = `${SITE}titre-pendant-lecture`;
    vi.mocked(backend.linkPreview).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const { host } = await mount(doc(card({ url, status: 'pending', title: 'Lien de Craft' })));
    expect(backend.linkPreview).toHaveBeenLastCalledWith(url);
    expect(host.querySelector('.skeleton')).toBeNull();
    expect(host.querySelector('.link-title')?.textContent).toBe('Lien de Craft');
    await act(async () => answer({ url, title: 'Titre du site' }));
  });

  it('carte remontée après un échec récent : pas de squelette, même un instant', async () => {
    vi.mocked(backend.linkPreview).mockRejectedValueOnce(new Error('hors ligne'));
    const url = `${SITE}remontee`;
    await fetchLinkPreview(url).catch(() => undefined);
    const seen: boolean[] = [];
    const watcher = new MutationObserver(() => seen.push(!!document.querySelector('.skeleton')));
    watcher.observe(document.body, { subtree: true, childList: true });
    await mount(doc(card({ url, status: 'pending' })));
    await settle();
    watcher.disconnect();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some(Boolean)).toBe(false);
  });

  it('réseau revenu : une carte en échec restée à l’écran retente, une fois, sans attendre la pause', async () => {
    const screen = stubObserver();
    vi.mocked(backend.linkPreview).mockClear();
    vi.mocked(backend.linkPreview).mockRejectedValueOnce(new Error('hors ligne'));
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const online = (spy: typeof added) =>
      spy.mock.calls.filter(([type]) => type === 'online').length;
    const url = `${SITE}reseau-revenu`;
    const { editor, host } = await mount(doc(card({ url, status: 'pending', title: 'T' })));
    await screen.show(host.querySelector('.link-block')!);
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    // Un seul écouteur, posé pour la carte en échec.
    expect(retryListeners()).toBe(1);
    expect(online(added)).toBe(1);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(2);
    expect(cardsOf(editor.getJSON())[0]).toMatchObject({
      status: 'ready',
      siteTitle: 'Titre du site',
    });
    // Carte chargée : l'écouteur est retiré avec son dernier abonné.
    expect(retryListeners()).toBe(0);
    expect(online(removed)).toBe(1);
    added.mockRestore();
    removed.mockRestore();
    // Rien de plus : la carte est chargée.
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(2);
  });

  it('fenêtre revenue au premier plan : les cartes en échec retentent, en respectant la pause', async () => {
    const screen = stubObserver();
    vi.mocked(backend.linkPreview).mockClear();
    vi.mocked(backend.linkPreview).mockRejectedValue(new Error('hors ligne'));
    const urls = [1, 2, 3, 4, 5].map((i) => `${SITE}premier-plan-${i}`);
    const { host } = await mount(doc(...urls.map((url) => card({ url, status: 'pending' }))));
    for (const block of host.querySelectorAll('.link-block')) await screen.show(block);
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(5);
    // Toujours sans réseau : revenir trois fois sur la fenêtre ne relance rien pendant la pause.
    for (let i = 0; i < 3; i++)
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
    await settle();
    expect(backend.linkPreview).toHaveBeenCalledTimes(5);
    // La pause passée, un retour sur la fenêtre fait retenter chaque carte une fois.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    vi.mocked(backend.linkPreview).mockReset();
    vi.mocked(backend.linkPreview).mockImplementation(async (url: string) => ({
      url,
      title: 'Titre du site',
    }));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await settle();
    vi.mocked(Date.now).mockRestore();
    expect(backend.linkPreview).toHaveBeenCalledTimes(5);
  });

  it('une carte hors de l’écran ne se relit pas, même dépouillée de ses notes après avoir été vue', async () => {
    const screen = stubObserver();
    const url = `${SITE}hors-ecran`;
    // Carte aux notes absentes : vue, elle se relit et retrouve ses notes.
    const { editor, host } = await mount(doc(card({ url, status: 'ready' })));
    const block = host.querySelector('.link-block')!;
    await screen.show(block);
    await settle();
    expect(cardsOf(editor.getJSON())[0].siteTitle).toBe('Titre du site');
    await screen.hide(block);
    // Un ancien appareil retire les notes pendant que la carte est hors de l'écran : rien ne bouge.
    await act(async () => {
      const at = cardPos(editor);
      editor.view.dispatch(
        editor.state.tr
          .setNodeAttribute(at, 'siteTitle', null)
          .setNodeAttribute(at, 'siteDescription', null),
      );
    });
    await settle();
    expect(cardsOf(editor.getJSON())[0].siteTitle).toBeUndefined();
    // De retour à l'écran, elle se relit.
    await screen.show(block);
    await settle();
    expect(cardsOf(editor.getJSON())[0].siteTitle).toBe('Titre du site');
  });

  it('carte prête dont un ancien appareil a retiré les notes, relue hors ligne : elle reste prête, image gardée', async () => {
    const screen = stubObserver();
    vi.mocked(backend.linkPreview).mockRejectedValueOnce(new Error('hors ligne'));
    const url = `${SITE}notes-hors-ligne`;
    const image = 'https://exemple.org/vignette.jpg';
    const { editor, host } = await mount(doc(card({ url, status: 'ready', image })));
    const writes = docWrites(editor);
    await screen.show(host.querySelector('.link-block')!);
    await settle();
    expect(writes()).toBe(0);
    expect(cardsOf(editor.getJSON())[0]).toEqual({ url, status: 'ready', image });
    expect(host.querySelector('.link-thumb img')).not.toBeNull();
    expect(host.querySelector('.link-error')).toBeNull();
  });

  it('« Actualiser » hors ligne : un message sur cet appareil, rien d’écrit dans le document', async () => {
    vi.mocked(backend.linkPreview).mockRejectedValueOnce(new Error('hors ligne'));
    const url = `${SITE}actualise-hors-ligne`;
    const attrs = { url, status: 'ready', siteTitle: 'Titre du site' };
    const { editor, host } = await mount(doc(card(attrs)));
    const writes = docWrites(editor);
    const refresh = [
      ...host.querySelectorAll<HTMLButtonElement>('.link-block-actions button'),
    ].find((b) => b.title === "Actualiser l'aperçu")!;
    await act(async () => refresh.click());
    await settle();
    expect(writes()).toBe(0);
    expect(cardsOf(editor.getJSON())).toEqual([attrs]);
    expect(host.querySelector('.link-error')).not.toBeNull();
    expect(host.querySelector('.link-title')?.textContent).toBe('Titre du site');
    // Une autre adresse (modifiée ailleurs) : le message ne la concerne pas.
    await act(async () => {
      editor.view.dispatch(
        editor.state.tr.setNodeAttribute(cardPos(editor), 'url', `${url}-autre`),
      );
    });
    expect(host.querySelector('.link-error')).toBeNull();
  });

  it('disposition inconnue (version plus récente) : carte par défaut, rien de réécrit', async () => {
    const attrs = { url: SITE, status: 'ready', title: 'T', layout: 'mosaïque' };
    const { editor, host } = await mount(doc(card(attrs)));
    expect(host.querySelector('.link-block')?.className).toContain('layout-small');
    expect(cardsOf(editor.getJSON())).toEqual([attrs]);
  });
});

describe('aperçu de lien : dispositions', () => {
  it.each([
    ['row', '.link-card.look-row'],
    ['small', '.link-card.look-small'],
    ['card', '.link-card.look-card'],
  ])('%s', async (layout, selector) => {
    const { host } = await mount(doc(card({ url: SITE, status: 'ready', title: 'T', layout })));
    expect(host.querySelector(selector)).not.toBeNull();
  });

  it('lecteur : l’image et un bouton ; le cadre de la vidéo ne se charge qu’au clic', async () => {
    const { host } = await mount(
      doc(
        card({ url: VIDEO, status: 'ready', title: 'Ma vidéo', layout: 'player', kind: 'video' }),
      ),
    );
    expect(host.querySelector('iframe')).toBeNull();
    const play = host.querySelector<HTMLButtonElement>('.link-player-poster')!;
    expect(play.getAttribute('aria-label')).toContain('Ma vidéo');
    await act(async () => play.click());
    const frame = host.querySelector('iframe')!;
    // Lecture automatique : permise à ce cadre lancé par un clic, à lui seul.
    expect(frame.getAttribute('allow')).toContain('autoplay');
    expect(frame.getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1',
    );
  });
});

describe('bloc « Intégration »', () => {
  it('son cadre n’a pas la permission de lecture automatique', async () => {
    const { host } = await mount(doc({ type: 'embed', attrs: { url: VIDEO } }));
    const frame = host.querySelector('iframe')!;
    expect(frame.getAttribute('allow')).not.toContain('autoplay');
    expect(frame.getAttribute('allow')).toContain('fullscreen');
  });
});

describe('aperçu de lien : panneau Format', () => {
  const select = (editor: Editor) =>
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, cardPos(editor))),
    );
  const tool = (host: HTMLElement, name: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('.format-tool')].find((b) => b.title === name);

  it('carte sélectionnée : disposition au choix, le lecteur pour une vidéo seulement', async () => {
    const { editor, host } = await mount(
      doc(p('Avant'), card({ url: SITE, status: 'ready', title: 'T' })),
      true,
    );
    await act(async () => select(editor));
    expect(tool(host, 'Petite carte')?.getAttribute('aria-pressed')).toBe('true');
    expect(tool(host, 'Lecteur')).toBeUndefined();
    await act(async () => tool(host, 'Ligne')!.click());
    expect(cardsOf(editor.getJSON())[0].layout).toBe('row');
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  });

  it('titre et description saisis dans le panneau ; « rétablir » champ par champ, sans requête', async () => {
    vi.mocked(backend.linkPreview).mockClear();
    // Adresse jamais demandée : le cache des aperçus de la session ne masquerait pas une requête.
    const { editor, host } = await mount(
      doc(
        card({
          url: `${SITE}retablir`,
          status: 'ready',
          siteTitle: 'Titre du site',
          description: 'Description saisie',
        }),
      ),
      true,
    );
    await act(async () => select(editor));
    const restoreTitle = tool(host, 'Rétablir le titre du site')!;
    const restoreDescription = tool(host, 'Rétablir la description du site')!;
    expect(restoreTitle.disabled).toBe(true);
    // Le site, déjà lu, n'a pas de description : « rétablir » effacerait la saisie.
    expect(restoreDescription.disabled).toBe(true);
    const [title] = host.querySelectorAll<HTMLInputElement>('.format-field .input');
    expect(title.value).toBe('');
    expect(title.placeholder).toBe('Titre du site');
    // Chaque champ a son étiquette, sans le bouton « Rétablir » dedans (nom accessible du champ).
    for (const [field, button] of [
      [title, restoreTitle],
      [host.querySelector('.format-field textarea')!, restoreDescription],
    ] as const) {
      const labels = (field as HTMLInputElement).labels!;
      expect(labels.length).toBe(1);
      expect(labels[0].contains(button)).toBe(false);
    }
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(title, 'Mon titre');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(cardsOf(editor.getJSON())[0]).toMatchObject({
      title: 'Mon titre',
      description: 'Description saisie',
    });
    expect(restoreTitle.disabled).toBe(false);
    await act(async () => restoreTitle.click());
    await settle();
    // Le titre seul revient à celui du site ; la description saisie reste.
    const [attrs] = cardsOf(editor.getJSON());
    expect(attrs.title).toBeUndefined();
    expect(attrs.description).toBe('Description saisie');
    expect(host.querySelector('.link-title')?.textContent).toBe('Titre du site');
    expect(backend.linkPreview).not.toHaveBeenCalled();
  });

  it('modification venue d’un autre appareil pendant la saisie : le titre tapé arrive à la carte', async () => {
    const [here, there] = [new Y.Doc(), new Y.Doc()];
    here.on(
      'update',
      (u: Uint8Array, origin: unknown) => origin !== 'there' && Y.applyUpdate(there, u, 'here'),
    );
    there.on(
      'update',
      (u: Uint8Array, origin: unknown) => origin !== 'here' && Y.applyUpdate(here, u, 'there'),
    );
    const collab = (ydoc: Y.Doc) => [
      ...documentExtensions('page', true),
      Collaboration.configure({ document: ydoc, field: FRAGMENT }),
    ];
    const other = new Editor({ extensions: collab(there) });
    editors.push(other);
    const editor = new Editor({ extensions: collab(here) });
    editors.push(editor);
    editor.commands.setContent(doc(p('Avant'), card({ url: SITE, status: 'ready', title: 'T' })));
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const release = activateEditor(editor);
    cleanups.push(() => {
      act(() => root.unmount());
      release();
      host.remove();
    });
    await act(async () => root.render(<FormatPanel />));
    await act(async () => select(editor));
    // L'autre appareil écrit avant la carte, puis change sa disposition.
    await act(async () => {
      other.commands.insertContentAt(3, 'xyz');
      other.view.dispatch(other.state.tr.setNodeAttribute(cardPos(other), 'layout', 'row'));
    });
    // y-tiptap 3.3 garde ici la sélection de nœud ; une sélection de texte qui entoure la carte
    // (forme d'autres versions) est essayée à part, ci-dessous.
    const [title] = host.querySelectorAll<HTMLInputElement>('.format-field .input');
    expect(title).toBeDefined();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(title, 'Tapé ici');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(cardsOf(other.getJSON())[0].title).toBe('Tapé ici');
  });

  it('sélection de texte qui entoure exactement la carte : le panneau la règle comme une sélection de nœud', async () => {
    const { editor, host } = await mount(
      doc(p('Avant'), card({ url: SITE, status: 'ready', title: 'T' }), p('Après')),
      true,
    );
    const at = cardPos(editor);
    const size = editor.state.doc.nodeAt(at)!.nodeSize;
    await act(async () => {
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at, at + size)),
      );
    });
    expect(editor.state.selection).not.toBeInstanceOf(NodeSelection);
    await act(async () => tool(host, 'Carte')!.click());
    expect(cardsOf(editor.getJSON())[0].layout).toBe('card');
  });

  it('paragraphe fait d’un seul lien : « Dans le texte », et une disposition le change en carte', async () => {
    const { editor, host } = await mount(doc(linkParagraph('Vidéo Craft', VIDEO)), true);
    await act(async () => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    });
    expect(tool(host, 'Dans le texte')?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => tool(host, 'Lecteur')!.click());
    await settle();
    // L'aperçu chargé ensuite garde le texte du lien comme titre.
    expect(cardsOf(editor.getJSON())).toEqual([
      expect.objectContaining({
        url: VIDEO,
        title: 'Vidéo Craft',
        layout: 'player',
        siteTitle: 'Titre du site',
      }),
    ]);
    expect(editor.getJSON().content?.some((n) => n.type === 'paragraph' && n.content)).toBe(false);
  });
});

describe('aperçu de lien : transformer en carte, là où une carte peut prendre la place', () => {
  const link = () => linkParagraph('Mon lien', SITE);
  /** Éditeur sur `content`, curseur dans le premier lien ; renvoie le JSON après « Carte ». */
  function transform(content: JSONContent) {
    const editor = new Editor({ extensions: documentExtensions('D'), content: doc(content) });
    editors.push(editor);
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text === 'Mon lien') at = pos + 1;
    });
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
    const offered = linkOnlyParagraph(editor.state) !== null;
    const done = paragraphToLinkPreview(editor, 'card');
    return { offered, done, json: editor.getJSON() };
  }
  const emptyParagraphs = (json: JSONContent): number =>
    (json.type === 'paragraph' && !json.content?.length ? 1 : 0) +
    (json.content ?? []).reduce((n, child) => n + emptyParagraphs(child), 0);

  it.each([
    ['liste à puces', { type: 'bulletList', content: [{ type: 'listItem', content: [link()] }] }],
    [
      'liste de tâches',
      {
        type: 'taskList',
        content: [{ type: 'taskItem', attrs: { checked: false }, content: [link()] }],
      },
    ],
  ])('%s : la carte suit le premier paragraphe de l’élément, vidé et gardé', (_, content) => {
    // Le premier bloc d'un élément de liste ne peut être qu'un paragraphe : il reste, vide, et
    // l'élément montre la carte (avant : pas proposé, et « Afficher en aperçu » posait la carte
    // après toute la liste).
    const { offered, done, json } = transform(content);
    expect([offered, done]).toEqual([true, true]);
    expect(cardsOf(json)).toEqual([
      { url: SITE, status: 'pending', title: 'Mon lien', layout: 'card' },
    ]);
    const item = json.content![0].content![0] as JSONContent;
    expect(item.content?.map((node) => node.type)).toEqual(['paragraph', 'linkPreview']);
    expect(emptyParagraphs(json.content![0])).toBe(1);
  });

  it.each([
    ['citation', { type: 'blockquote', content: [link()] }],
    [
      'colonne',
      {
        type: 'columns',
        content: [
          { type: 'column', content: [link()] },
          { type: 'column', content: [p('B')] },
        ],
      },
    ],
    [
      'cellule de tableau',
      {
        type: 'table',
        content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [link()] }] }],
      },
    ],
  ])('%s : la carte prend la place du paragraphe, sans paragraphe vide', (_, content) => {
    const { offered, done, json } = transform(content);
    expect([offered, done]).toEqual([true, true]);
    expect(cardsOf(json)).toEqual([
      { url: SITE, status: 'pending', title: 'Mon lien', layout: 'card' },
    ]);
    // Dans le bloc essayé (l'éditeur garde un paragraphe vide en fin de document).
    expect(emptyParagraphs(json.content![0])).toBe(0);
  });

  it('paragraphe cité par d’autres blocs (`blockId`) : refusé, avec un message, rien ne change', () => {
    const cited = { ...link(), attrs: { blockId: 'bloc-cite' } };
    useToasts.setState({ toasts: [] });
    const { offered, done, json } = transform(cited);
    expect(offered).toBe(true);
    expect(done).toBe(false);
    expect(cardsOf(json)).toEqual([]);
    expect(json.content?.[0]).toMatchObject({ attrs: { blockId: 'bloc-cite' } });
    expect(useToasts.getState().toasts.map((t) => t.message)).toEqual([
      expect.stringContaining('cité par d’autres blocs'),
    ]);
  });
});

describe('aperçu de lien : aller-retour paragraphe, carte, paragraphe', () => {
  it('la décoration suit dans les deux sens ; le titre affiché et la description saisie reviennent', () => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc({ ...linkParagraph('Mon lien', SITE), attrs: { decoration: 'block' } }),
    });
    editors.push(editor);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    expect(paragraphToLinkPreview(editor)).toBe(true);
    expect(cardsOf(editor.getJSON())[0]).toMatchObject({ decoration: 'block', title: 'Mon lien' });
    // Titre vidé (celui du site se montre), description saisie.
    setLinkPreviewAttrs(editor, {
      title: null,
      siteTitle: 'Titre du site',
      description: 'Ma description',
    });
    expect(linkPreviewToParagraph(editor)).toBe(true);
    expect(editor.getJSON().content?.slice(0, 2)).toEqual([
      {
        type: 'paragraph',
        attrs: expect.objectContaining({ decoration: 'block' }),
        content: [
          {
            type: 'text',
            text: 'Titre du site',
            marks: [
              expect.objectContaining({
                type: 'link',
                attrs: expect.objectContaining({ href: SITE }),
              }),
            ],
          },
        ],
      },
      {
        type: 'paragraph',
        attrs: expect.objectContaining({ decoration: 'block' }),
        content: [{ type: 'text', text: 'Ma description' }],
      },
    ]);
  });

  it.each([
    [
      'textes saisis, notes du site retirées par un ancien appareil : la description suit',
      { title: 'Mon titre', description: 'Ma description' },
      ['Mon titre', 'Ma description'],
    ],
    [
      'carte d’avant ce lot, sans note : dans le doute, la description suit aussi',
      { title: 'Titre du site', description: 'Du site' },
      ['Titre du site', 'Du site'],
    ],
    [
      'description égale à la note du site : laissée de côté',
      { title: 'Mon titre', description: 'Du site', siteTitle: 'T', siteDescription: 'Du site' },
      ['Mon titre'],
    ],
  ])('« Dans le texte » : %s', (_, attrs, expected) => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(card({ url: SITE, status: 'ready', ...attrs })),
    });
    editors.push(editor);
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, cardPos(editor))),
    );
    expect(linkPreviewToParagraph(editor)).toBe(true);
    const texts = (editor.getJSON().content ?? [])
      .map((n) => (n.content?.[0] as JSONContent | undefined)?.text)
      .filter((text) => text !== undefined);
    expect(texts).toEqual(expected);
  });

  it('ce que la carte ne garde pas (gras, alignement) : signalé', () => {
    useToasts.setState({ toasts: [] });
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc({
        type: 'paragraph',
        attrs: { align: 'center' },
        content: [
          {
            type: 'text',
            text: 'Gras',
            marks: [{ type: 'link', attrs: { href: SITE } }, { type: 'bold' }],
          },
        ],
      }),
    });
    editors.push(editor);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
    expect(paragraphToLinkPreview(editor)).toBe(true);
    expect(useToasts.getState().toasts.map((t) => t.message)).toEqual([
      expect.stringContaining('mise en forme du paragraphe'),
    ]);
  });
});

describe('aperçu de lien : transformer en carte, et revenir au texte', () => {
  it('seulement un paragraphe qui ne contient qu’un lien externe', () => {
    const editor = new Editor({
      extensions: documentExtensions('D'),
      content: doc(
        linkParagraph('Mon lien', SITE),
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Voir ' },
            { type: 'text', text: 'ici', marks: [{ type: 'link', attrs: { href: SITE } }] },
          ],
        },
        linkParagraph(SITE, SITE),
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Deux ', marks: [{ type: 'link', attrs: { href: SITE } }] },
            { type: 'text', text: 'liens', marks: [{ type: 'link', attrs: { href: VIDEO } }] },
          ],
        },
        linkParagraph('Écrire', 'mailto:a@exemple.org'),
      ),
    });
    editors.push(editor);
    const at = (pos: number) =>
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)),
      );
    at(3);
    expect(linkOnlyParagraph(editor.state)).toMatchObject({ url: SITE, text: 'Mon lien' });
    at(13);
    expect(linkOnlyParagraph(editor.state)).toBeNull();
    expect(paragraphToLinkPreview(editor)).toBe(false);
    // Deux adresses dans le paragraphe, ou un lien qui n'est pas une page web : rien à transformer.
    const end = editor.state.doc.content.size;
    at(end - 3);
    expect(linkOnlyParagraph(editor.state)).toBeNull();
    at(end - 12);
    expect(linkOnlyParagraph(editor.state)).toBeNull();
    at(3);
    expect(paragraphToLinkPreview(editor, 'card')).toBe(true);
    // Le texte du lien devient le titre ; un lien dont le texte est l'adresse n'en donne pas.
    let last = -1;
    editor.state.doc.forEach((node, offset) => {
      if (node.textContent === SITE) last = offset + 2;
    });
    at(last);
    expect(paragraphToLinkPreview(editor)).toBe(true);
    expect(cardsOf(editor.getJSON())).toEqual([
      { url: SITE, status: 'pending', title: 'Mon lien', layout: 'card' },
      { url: SITE, status: 'pending' },
    ]);
    // Retour au texte : le titre saisi devient le texte du lien.
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, cardPos(editor))),
    );
    expect(setLinkPreviewAttrs(editor, { title: 'Titre choisi' })).toBe(true);
    expect(linkPreviewToParagraph(editor)).toBe(true);
    expect(editor.getJSON().content?.[0]).toMatchObject(linkParagraph('Titre choisi', SITE));
  });
});
