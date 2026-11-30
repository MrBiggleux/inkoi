// Image déplacée entre le contenu d'une ligne et sa couverture : règles du geste, en fonctions
// pures (`rowImageMove.ts`). Le geste complet, avec l'écriture et l'éditeur : `rowImageMove.test.tsx`.
import { getSchema, type JSONContent } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import type { Row } from './model';
import {
  coverValueOfImage,
  findImage,
  imageOfCover,
  keptImageAttrs,
  lookOf,
  putBlockBack,
  rowContentOf,
  rowWithImageCover,
  sameLook,
  takeBlock,
  withLook,
} from './rowImageMove';
import { rowCover, withRowCover } from './rowLook';

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const OTHER = '9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png';
const WEB = 'https://exemple.org/photo.jpg';
const DATA = 'data:image/png;base64,iVBORw0KGgo=';

const row = (extra: Partial<Row> = {}): Row => ({
  id: 'r',
  cells: { t: 'Un' },
  createdAt: '2026-11-20T08:00:00.000Z',
  updatedAt: '2026-11-20T08:00:00.000Z',
  ...extra,
});

const full = {
  attachment: PHOTO,
  alt: 'Quais',
  caption: 'Au lever du jour',
  width: 60,
  ratio: 0.5,
};

describe('ce qui peut passer du contenu à la couverture', () => {
  it('une pièce jointe, ou une adresse https:', () => {
    expect(coverValueOfImage({ attachment: PHOTO })).toBe(PHOTO);
    expect(coverValueOfImage({ src: WEB })).toBe(WEB);
    // Les deux : la pièce jointe d'abord, comme à l'affichage (`imageSource.ts`).
    expect(coverValueOfImage({ attachment: PHOTO, src: WEB })).toBe(PHOTO);
  });

  it('ni une image intégrée, ni une adresse http:, ni un bloc en attente, ni un identifiant douteux', () => {
    expect(coverValueOfImage({ src: DATA })).toBeNull();
    expect(coverValueOfImage({ src: 'http://exemple.org/a.jpg' })).toBeNull();
    expect(coverValueOfImage({ src: null, attachment: null })).toBeNull();
    expect(coverValueOfImage({ attachment: '../../etc/passwd' })).toBeNull();
    expect(coverValueOfImage(null)).toBeNull();
  });

  it('les attributs sans place sur une couverture sont triés', () => {
    expect(keptImageAttrs({ ...full, src: null, blockId: 'abc' })).toEqual({
      alt: 'Quais',
      caption: 'Au lever du jour',
      width: 60,
      ratio: 0.5,
    });
    expect(keptImageAttrs({ alt: '', caption: 3, width: 400, ratio: -1 })).toEqual({});
  });
});

describe('aller : l’image devient la couverture', () => {
  it('l’image, centrée, et ce qu’elle avait en plus, gardé sans s’afficher', () => {
    const moved = rowWithImageCover(row(), full);
    expect(moved.cover).toBe(PHOTO);
    expect(moved.coverLook).toEqual({
      image: { alt: 'Quais', caption: 'Au lever du jour', width: 60, ratio: 0.5 },
    });
    expect(rowCover(moved)).toEqual({ type: 'image', value: PHOTO });
  });

  it('sans rien en plus, la ligne n’a pas de `coverLook`', () => {
    const moved = rowWithImageCover(row(), { src: WEB });
    expect(moved).toMatchObject({ cover: WEB });
    expect(moved.coverLook).toBeUndefined();
  });

  it('la hauteur d’une couverture en place reste, sa position et son dégradé non', () => {
    const gradient = row({ coverLook: { type: 'gradient', value: 'aurore', height: 'large' } });
    expect(rowCover(rowWithImageCover(gradient, { attachment: PHOTO }))).toEqual({
      type: 'image',
      value: PHOTO,
      height: 'large',
    });
    const image = row({ cover: OTHER, coverLook: { y: 20, height: 'small' } });
    expect(rowCover(rowWithImageCover(image, { attachment: PHOTO }))).toEqual({
      type: 'image',
      value: PHOTO,
      height: 'small',
    });
  });

  it('une image qui ne peut pas être une couverture laisse la ligne telle quelle', () => {
    const before = row({ coverLook: { type: 'color', value: '#3f5170' } });
    expect(rowWithImageCover(before, { src: DATA })).toBe(before);
  });

  it('repositionner la couverture ou changer sa hauteur garde ce qui vient de l’image', () => {
    const moved = rowWithImageCover(row(), full);
    const moved2 = withRowCover(moved, { type: 'image', value: PHOTO, y: 30, height: 'large' });
    expect(moved2.coverLook?.image).toEqual(moved.coverLook?.image);
    // Une autre image à la place : plus rien à garder.
    expect(withRowCover(moved, { type: 'image', value: OTHER }).coverLook).toBeUndefined();
    expect(withRowCover(moved, { type: 'gradient', value: 'aurore' }).coverLook).toEqual({
      type: 'gradient',
      value: 'aurore',
    });
  });
});

describe('retour : la couverture redevient une image du contenu', () => {
  it('pièce jointe ou adresse, avec ce qui avait été gardé', () => {
    expect(imageOfCover(rowWithImageCover(row(), full))).toEqual(full);
    expect(imageOfCover(row({ cover: WEB, coverLook: { y: 10 } }))).toEqual({ src: WEB });
  });

  it('aller-retour : la même image, avec sa légende, sa largeur et son texte de remplacement', () => {
    const there = rowWithImageCover(row(), full);
    expect(imageOfCover(there)).toEqual(full);
    // Le bandeau a été repositionné entre-temps : sa position ne passe pas sur l'image.
    const moved = withRowCover(there, { type: 'image', value: PHOTO, y: 80 });
    expect(imageOfCover(moved)).toEqual(full);
  });

  it('rien pour un dégradé, une couleur, une image intégrée ou sans couverture', () => {
    expect(imageOfCover(row({ coverLook: { type: 'gradient', value: 'aurore' } }))).toBeNull();
    expect(imageOfCover(row({ coverLook: { type: 'color', value: '#3f5170' } }))).toBeNull();
    expect(imageOfCover(row({ cover: DATA }))).toBeNull();
    expect(imageOfCover(row({ cover: 'http://exemple.org/a.jpg' }))).toBeNull();
    expect(imageOfCover(row())).toBeNull();
  });
});

describe('couverture d’avant, remise à l’identique', () => {
  it('les deux champs, ou leur absence', () => {
    const before = row({ cover: OTHER, coverLook: { y: 20, height: 'small' } });
    const look = lookOf(before);
    const after = rowWithImageCover(before, full);
    expect(sameLook(after, look)).toBe(false);
    const back = withLook(after, look);
    expect(back.cover).toBe(OTHER);
    expect(back.coverLook).toEqual({ y: 20, height: 'small' });
    const bare = withLook(after, lookOf(row()));
    expect('cover' in bare || 'coverLook' in bare).toBe(false);
  });
});

// --- Le contenu ----------------------------------------------------------------------------------

const schema = getSchema(documentExtensions('page', true));
const p = (text = ''): JSONContent =>
  text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };
const img = (attrs: Record<string, unknown> = { attachment: PHOTO }): JSONContent => ({
  type: 'image',
  attrs,
});
const stateOf = (...content: JSONContent[]) =>
  EditorState.create({ schema, doc: schema.nodeFromJSON({ type: 'doc', content }) });
/** Forme d'un bloc : son type, son texte et ses enfants, sans les attributs par défaut. */
const shape = (node: JSONContent | undefined): unknown =>
  node && {
    type: node.type,
    ...(node.text ? { text: node.text } : {}),
    ...(node.content ? { content: node.content.map(shape) } : {}),
  };
/** Position du premier bloc image du document. */
const firstImage = (state: EditorState) => findImage(state.doc, 0, PHOTO);
/** Retire l'image et rend le document obtenu, après vérification de son schéma. */
const withoutImage = (state: EditorState) => {
  const tr = state.tr;
  takeBlock(tr, firstImage(state)!, null);
  tr.doc.check();
  return tr.doc.toJSON() as JSONContent;
};

describe('l’image quitte le contenu', () => {
  it('au milieu du texte : le bloc seul part', () => {
    expect(shape(withoutImage(stateOf(p('Avant'), img(), p('Après'))))).toEqual(
      shape({ type: 'doc', content: [p('Avant'), p('Après')] }),
    );
  });

  it('seule dans le document : un paragraphe vide reste, et la ligne n’a plus de contenu', () => {
    const tr = stateOf(img()).tr;
    takeBlock(tr, 0, null);
    expect(rowContentOf(tr.doc)).toBeNull();
  });

  it('seule dans une colonne, un bloc repliable ou une cellule : le conteneur garde un paragraphe', () => {
    const columns: JSONContent = {
      type: 'columns',
      content: [
        { type: 'column', content: [img()] },
        { type: 'column', content: [p('Droite')] },
      ],
    };
    const left = withoutImage(stateOf(columns)).content?.[0].content?.[0];
    expect(shape(left)).toEqual(shape({ type: 'column', content: [p()] }));

    const details: JSONContent = {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
        { type: 'detailsContent', content: [img()] },
      ],
    };
    const inside = withoutImage(stateOf(details)).content?.[0].content?.[1];
    expect(shape(inside)).toEqual(shape({ type: 'detailsContent', content: [p()] }));

    const table: JSONContent = {
      type: 'table',
      content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [img()] }] }],
    };
    const cell = withoutImage(stateOf(table)).content?.[0].content?.[0].content?.[0];
    expect(shape(cell)).toEqual(shape({ type: 'tableCell', content: [p()] }));
  });

  it('une image de couverture prend sa place', () => {
    const state = stateOf(p('Avant'), img(full), p('Après'));
    const tr = state.tr;
    takeBlock(tr, firstImage(state)!, schema.nodes.image.create({ attachment: OTHER }));
    expect(tr.doc.child(1).attrs.attachment).toBe(OTHER);
    expect(tr.doc.childCount).toBe(3);
  });
});

describe('retrouver et remettre un bloc', () => {
  it('l’image est cherchée à sa place, sinon la plus proche', () => {
    const state = stateOf(img(), p('Texte'), img());
    expect(findImage(state.doc, 0, PHOTO)).toBe(0);
    const second = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize;
    expect(findImage(state.doc, second - 2, PHOTO)).toBe(second);
    expect(findImage(state.doc, 0, OTHER)).toBeNull();
  });

  it('remis à la place d’un paragraphe vide laissé par le retrait, sinon au plus près', () => {
    const block = schema.nodes.image.create(full);
    const empty = stateOf(p());
    const tr = empty.tr;
    putBlockBack(tr, 0, block);
    expect(tr.doc.childCount).toBe(1);
    expect(tr.doc.child(0).attrs).toMatchObject(full);

    const text = stateOf(p('Avant'), p('Après'));
    const tr2 = text.tr;
    putBlockBack(tr2, text.doc.child(0).nodeSize, block);
    expect(tr2.doc.toJSON().content.map((b: JSONContent) => b.type)).toEqual([
      'paragraph',
      'image',
      'paragraph',
    ]);
  });
});
