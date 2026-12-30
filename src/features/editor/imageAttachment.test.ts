// Image de document en pièce jointe (ADR 0020, lot M1.1) : schéma du nœud `image`, presse-papiers
// et comportement d'un appareil resté sur le schéma d'avant.
import {
  Editor,
  getSchema,
  mergeAttributes,
  type AnyExtension,
  type JSONContent,
} from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import Image from '@tiptap/extension-image';
import { DOMParser, DOMSerializer, Node } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { DocAttrsSync, FRAGMENT, normalizePm, yDocToJson } from './collab';
import { documentExtensions } from './extensions';
import { imageAttachment, imageDisplay } from './imageSource';
import { keepsImagesInline } from './imageUpload';

// La page des tests n'existe pas dans le moteur : il répond qu'elle n'est pas une entrée du
// journal. Sans réponse, elle serait tenue pour une entrée, et ses images resteraient en `data:`.
vi.mock('@/lib/backend', async (original) => {
  const real = await original<typeof import('@/lib/backend')>();
  const getPageMeta = async (id: string) => ({ pageId: id, appearance: null });
  const backend = new Proxy(real.backend, {
    get: (target, key, receiver) =>
      key === 'getPageMeta' ? getPageMeta : (Reflect.get(target, key, receiver) as unknown),
  });
  return { ...real, backend };
});
beforeAll(async () => {
  await keepsImagesInline('page');
});

const schema = getSchema(documentExtensions('page', true));

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const ATTACHMENT = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.png';

const image = (attrs: Record<string, unknown>): JSONContent => ({ type: 'image', attrs });
const paragraph = (value: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

/** Les trois formes d'un nœud image, avec légende, largeur, proportions et texte de remplacement. */
const FORMS: [string, Record<string, unknown>][] = [
  ['data:', { src: PNG, alt: 'Schéma', caption: 'Le schéma', width: 60, ratio: 0.5 }],
  [
    'https:',
    { src: 'https://exemple.org/photo.jpg', alt: 'Photo', caption: 'Une photo', width: 40 },
  ],
  [
    'pièce jointe',
    { attachment: ATTACHMENT, alt: 'Phare', caption: 'Le phare', width: 60, ratio: 0.625 },
  ],
];

/** Attributs d'image d'un JSON, sans les attributs nuls. */
const imagesOf = (json: unknown): Record<string, unknown>[] => {
  const found: Record<string, unknown>[] = [];
  const visit = (node: JSONContent) => {
    if (node.type === 'image') found.push((node.attrs ?? {}) as Record<string, unknown>);
    (node.content ?? []).forEach(visit);
  };
  visit(normalizePm(json) as JSONContent);
  return found;
};

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function editorWith(content: JSONContent) {
  const editor = new Editor({ extensions: documentExtensions('page'), content });
  editors.push(editor);
  return editor;
}

describe('nœud image : schéma (ADR 0020)', () => {
  it.each(FORMS)('%s : aller-retour JSON', (_, attrs) => {
    const node = Node.fromJSON(schema, doc(image(attrs)));
    expect(() => node.check()).not.toThrow();
    expect(imagesOf(node.toJSON())).toEqual([attrs]);
    // Relu puis réécrit une seconde fois : toujours le même nœud.
    expect(Node.fromJSON(schema, node.toJSON()).eq(node)).toBe(true);
  });

  it.each(FORMS)('%s : aller-retour HTML', (_, attrs) => {
    const node = Node.fromJSON(schema, doc(image(attrs)));
    const host = document.createElement('div');
    host.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(node.content));
    const element = host.querySelector('img')!;
    // Une image en pièce jointe n'a pas d'adresse : seul son identifiant voyage.
    expect(element.getAttribute('src')).toBe((attrs.src as string | undefined) ?? null);
    expect(element.getAttribute('data-attachment')).toBe(
      (attrs.attachment as string | undefined) ?? null,
    );
    const [read] = imagesOf(DOMParser.fromSchema(schema).parse(host).toJSON());
    // Les proportions reviennent en texte du HTML (comme avant ce lot) : on compare leur valeur.
    expect({ ...read, ratio: read.ratio === undefined ? undefined : Number(read.ratio) }).toEqual({
      ...attrs,
      ratio: attrs.ratio,
    });
  });

  it('un nœud sans attribut `attachment` (page existante) se relit à l’identique', () => {
    const before = { src: PNG, alt: 'Schéma', title: null, caption: 'Le schéma', width: 60 };
    const node = Node.fromJSON(schema, doc(image(before)));
    expect(node.firstChild!.attrs).toMatchObject({ ...before, attachment: null });
    expect(imagesOf(node.toJSON())).toEqual([
      { src: PNG, alt: 'Schéma', caption: 'Le schéma', width: 60 },
    ]);
  });

  it('pièce jointe et adresse à la fois : rien n’est retiré du nœud', () => {
    const both = { attachment: ATTACHMENT, src: PNG, alt: 'Deux', caption: 'Les deux' };
    expect(imagesOf(Node.fromJSON(schema, doc(image(both))).toJSON())).toEqual([both]);
  });

  it('identifiant invalide : gardé dans le document, jamais lu comme une pièce jointe', () => {
    for (const bad of ['../../secret.png', 'dossier/a.png', '.cache', 'a'.repeat(65), 'é.png']) {
      const attrs = { attachment: bad, alt: 'Piège' };
      expect(imagesOf(Node.fromJSON(schema, doc(image(attrs))).toJSON())).toEqual([attrs]);
      expect(imageAttachment(attrs)).toBeNull();
    }
    expect(imageAttachment({ attachment: ATTACHMENT })).toBe(ATTACHMENT);
    expect(imageAttachment({ attachment: 42 })).toBeNull();
    expect(imageAttachment({ src: PNG })).toBeNull();
  });
});

describe('nœud image : ce que le bloc montre', () => {
  const url = 'asset://localhost/attachments/' + ATTACHMENT;
  const known = { url, failed: false };
  const waiting = { url: null, failed: false };
  const failed = { url: null, failed: true };

  it('pièce jointe présente, en attente, absente', () => {
    const attrs = { attachment: ATTACHMENT };
    expect(imageDisplay(attrs, known, false)).toEqual({
      state: 'shown',
      src: url,
      from: 'attachment',
    });
    expect(imageDisplay(attrs, waiting, false)).toEqual({ state: 'pending' });
    // Le moteur ne la connaît pas, ou le fichier n'a pas pu être lu : état « introuvable ».
    expect(imageDisplay(attrs, failed, false)).toEqual({ state: 'missing' });
    expect(imageDisplay(attrs, known, true)).toEqual({ state: 'missing' });
  });

  it('adresse seule : affichée telle quelle, comme avant', () => {
    for (const src of [PNG, 'https://exemple.org/photo.jpg'])
      expect(imageDisplay({ src }, waiting, false)).toEqual({ state: 'shown', src, from: 'src' });
    expect(imageDisplay({ src: null }, waiting, false)).toEqual({ state: 'empty' });
    expect(imageDisplay({}, waiting, false)).toEqual({ state: 'empty' });
  });

  it('les deux : la pièce jointe d’abord, l’adresse si elle manque', () => {
    const attrs = { attachment: ATTACHMENT, src: PNG };
    expect(imageDisplay(attrs, known, false)).toMatchObject({ from: 'attachment' });
    expect(imageDisplay(attrs, failed, false)).toEqual({ state: 'shown', src: PNG, from: 'src' });
    expect(imageDisplay(attrs, known, true)).toEqual({ state: 'shown', src: PNG, from: 'src' });
  });

  it('identifiant invalide : l’adresse s’il y en a une, sinon « introuvable », jamais la zone d’import', () => {
    expect(imageDisplay({ attachment: '../x.png', src: PNG }, waiting, false)).toEqual({
      state: 'shown',
      src: PNG,
      from: 'src',
    });
    expect(imageDisplay({ attachment: '../x.png' }, waiting, false)).toEqual({ state: 'missing' });
  });
});

describe('nœud image : copier-coller et glisser d’un bloc entre deux pages', () => {
  /** Bloc image de `attrs` copié d'une page, puis collé dans une autre. */
  function copyToOtherPage(attrs: Record<string, unknown>) {
    const source = editorWith(doc(paragraph('Avant'), image(attrs)));
    let at = -1;
    source.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    source.view.dispatch(source.state.tr.setSelection(NodeSelection.create(source.state.doc, at)));
    // Ce que ProseMirror met dans le presse-papiers (et dans un glisser-déposer) pour ce bloc.
    const { dom } = source.view.serializeForClipboard(source.state.selection.content());
    const target = editorWith(doc(paragraph('Autre page')));
    target.commands.focus('end');
    // jsdom n'a pas `ClipboardEvent` : l'évènement n'est lu que par les greffons de collage.
    target.view.pasteHTML(dom.innerHTML, new Event('paste') as ClipboardEvent);
    return { source, target };
  }
  const numbered = (pasted: Record<string, unknown>) => ({
    ...pasted,
    ratio: pasted.ratio === undefined ? undefined : Number(pasted.ratio),
  });

  it.each(FORMS.filter(([form]) => form !== 'data:'))(
    '%s : le bloc collé dans une autre page garde ses attributs',
    (_, attrs) => {
      const { source, target } = copyToOtherPage(attrs);
      const [pasted] = imagesOf(target.getJSON());
      // Chaque bloc collé reçoit son propre identifiant de bloc.
      expect(numbered(pasted)).toEqual({
        ...attrs,
        ratio: attrs.ratio,
        ...(pasted.blockId ? { blockId: pasted.blockId } : {}),
      });
      // La page d'origine n'a pas changé.
      expect(imagesOf(source.getJSON())).toHaveLength(1);
    },
  );

  // Lot M1.3 : l'éditeur n'écrit plus de `data:`. La copie d'un bloc d'avant devient une pièce
  // jointe dans la page d'arrivée ; le bloc d'origine, lui, reste tel qu'il était.
  it('data: : le bloc collé dans une autre page devient une pièce jointe, attributs gardés', async () => {
    const [, attrs] = FORMS[0];
    const { source, target } = copyToOtherPage(attrs);
    // Le bloc entre tout de suite, en attente ; sa pièce jointe suit.
    await vi.waitFor(() => expect(imagesOf(target.getJSON())[0]?.attachment).toBeTruthy());
    const [pasted] = imagesOf(target.getJSON());
    expect(pasted.src).toBeUndefined();
    expect(imageAttachment(pasted)).toMatch(/\.png$/);
    const { src: _src, ...kept } = attrs;
    expect(numbered(pasted)).toEqual({
      ...kept,
      attachment: pasted.attachment,
      ...(pasted.blockId ? { blockId: pasted.blockId } : {}),
    });
    expect(imagesOf(source.getJSON())).toEqual([expect.objectContaining({ src: attrs.src })]);
  });
});

describe('nœud image : synchronisation Yjs', () => {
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
  const current = () => documentExtensions('page', true);

  /**
   * Nœud image tel qu'il était avant ce lot (`media.tsx` au commit 90ff3e5) : mêmes attributs,
   * sans `attachment`. C'est le schéma d'un appareil resté sur une version antérieure.
   */
  const ImageBeforeM1 = Image.extend({
    draggable: true,
    addAttributes() {
      return {
        ...this.parent?.(),
        caption: { default: null, parseHTML: (el) => el.getAttribute('data-caption') },
        width: { default: null, parseHTML: (el) => Number(el.getAttribute('data-width')) || null },
        ratio: { default: null },
      };
    },
    renderHTML({ node, HTMLAttributes }) {
      return [
        'img',
        mergeAttributes(HTMLAttributes, {
          'data-caption': node.attrs.caption,
          'data-width': node.attrs.width,
        }),
      ];
    },
  }).configure({ inline: false, allowBase64: true });
  const before = () => current().map((e) => (e.name === 'image' ? ImageBeforeM1 : e));

  const attrs = { attachment: ATTACHMENT, alt: 'Phare', caption: 'Le phare', width: 60 };
  const CONTENT = doc(paragraph('Avant'), image(attrs), paragraph('Après'), paragraph('Loin'));
  const imagePos = (editor: Editor) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    return at;
  };

  it('deux appareils à jour : l’image en pièce jointe voyage et se modifie des deux côtés', () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const [ea, eb] = [editorOn(a, current()), editorOn(b, current())];
    ea.commands.setContent(CONTENT);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(imagesOf(eb.getJSON())).toEqual([attrs]);
    expect(imagesOf(yDocToJson(b))).toEqual([attrs]);
    // Légende changée sur B, largeur sur A : les deux se fusionnent, la pièce jointe reste.
    eb.view.dispatch(eb.state.tr.setNodeAttribute(imagePos(eb), 'caption', 'De B'));
    ea.view.dispatch(ea.state.tr.setNodeAttribute(imagePos(ea), 'width', 40));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    const merged = { ...attrs, caption: 'De B', width: 40 };
    expect(imagesOf(ea.getJSON())).toEqual([merged]);
    expect(imagesOf(eb.getJSON())).toEqual([merged]);
  });

  describe('appareil resté sur le schéma d’avant (ADR 0020 §4)', () => {
    it('ProseMirror : la page s’ouvre sans erreur, mais le JSON réenregistré n’a plus la pièce jointe', () => {
      const old = getSchema(before());
      const node = Node.fromJSON(old, CONTENT);
      // Aucune erreur de contenu : l'ancien éditeur ne passe pas en lecture seule.
      expect(() => node.check()).not.toThrow();
      // Le bloc reste, avec légende, largeur et texte de remplacement ; l'identifiant est perdu.
      expect(imagesOf(node.toJSON())).toEqual([{ alt: 'Phare', caption: 'Le phare', width: 60 }]);
    });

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
        return imagesOf(up.getJSON());
      };
      return { old, stale, errors, written: () => written, back };
    }

    it('Yjs : ouvrir la page n’écrit rien, et le bloc s’affiche vide (sans erreur de contenu)', () => {
      const { old, stale, errors, written, back } = received();
      expect(errors).toEqual([]);
      expect(stale.isEditable).toBe(true);
      expect(written()).toBe(0);
      // L'ancien éditeur ne voit pas l'identifiant : pour lui, un bloc image sans image.
      expect(imagesOf(stale.getJSON())).toEqual([{ alt: 'Phare', caption: 'Le phare', width: 60 }]);
      // L'état Yjs, lui, est intact : rien n'est perdu tant que rien n'est modifié.
      expect(imagesOf(yDocToJson(old))).toEqual([attrs]);
      expect(back()).toEqual([attrs]);
    });

    it('Yjs : une frappe loin de l’image la garde dans l’état synchronisé', () => {
      const { old, stale, back } = received();
      stale.commands.insertContentAt(stale.state.doc.content.size - 1, ' ajout');
      expect(imagesOf(yDocToJson(old))).toEqual([attrs]);
      expect(back()).toEqual([attrs]);
      // Mais le JSON que l'ancien appareil enregistre comme contenu de la page ne l'a plus.
      expect(imagesOf(stale.getJSON())).toEqual([{ alt: 'Phare', caption: 'Le phare', width: 60 }]);
    });

    it('Yjs : modifier le bloc image retire la pièce jointe, et la perte se propage', () => {
      const { old, stale, back } = received();
      stale.view.dispatch(stale.state.tr.setNodeAttribute(imagePos(stale), 'caption', 'Autre'));
      const lost = [{ alt: 'Phare', caption: 'Autre', width: 60 }];
      expect(imagesOf(yDocToJson(old))).toEqual(lost);
      // L'appareil à jour reçoit la modification : son image n'a plus de pièce jointe.
      expect(back()).toEqual(lost);
    });

    it('Yjs : supprimer le bloc voisin suffit à retirer la pièce jointe', () => {
      const { old, stale, back } = received();
      stale.commands.deleteRange({ from: 0, to: stale.state.doc.firstChild!.nodeSize });
      const lost = [{ alt: 'Phare', caption: 'Le phare', width: 60 }];
      expect(imagesOf(yDocToJson(old))).toEqual(lost);
      expect(back()).toEqual(lost);
    });
  });
});
