import { describe, expect, it } from 'vitest';
import {
  cardCoverInRow,
  cardHasPicture,
  cardImageInRow,
  cardImageSource,
  cardPicture,
  firstImage,
} from './cardImage';
import { fileNames, fileRefs, isImageFile } from './files';
import type { DatabaseContent, Row, View } from './model';
import { urlFiles } from './ops';

const row = (cells: Row['cells'], cover?: string): Row => ({
  id: 'r',
  cells,
  ...(cover && { cover }),
  createdAt: '2026-11-20T08:00:00Z',
  updatedAt: '2026-11-20T08:00:00Z',
});
const db: DatabaseContent = {
  properties: [
    { id: 't', name: 'Nom', type: 'title' },
    { id: 'f', name: 'Photos', type: 'files' },
    { id: 'g', name: 'Devis', type: 'files' },
  ],
  rows: [],
  views: [],
};
const view = (patch: Partial<View> = {}): View => ({
  id: 'v',
  name: 'G',
  type: 'gallery',
  ...patch,
});

describe('fichiers d’une cellule', () => {
  it('garde les fichiers valables et leurs noms', () => {
    const value = [{ ref: 'a.png', name: 'Plan.png' }, { ref: '', name: 'vide' }, 'b.pdf'];
    expect(fileRefs(value as never)).toEqual([
      { ref: 'a.png', name: 'Plan.png' },
      { ref: 'b.pdf', name: 'b.pdf' },
    ]);
    expect(fileNames(value as never)).toEqual(['Plan.png', 'b.pdf']);
    expect(fileRefs('texte')).toEqual([]);
  });

  it('reconnaît une image', () => {
    expect(isImageFile({ ref: 'x', name: 'photo.JPG' })).toBe(true);
    expect(isImageFile({ ref: 'x', name: 'note', mime: 'image/webp' })).toBe(true);
    expect(isImageFile({ ref: 'data:image/png;base64,AA', name: '' })).toBe(true);
    expect(isImageFile({ ref: 'x', name: 'devis.pdf' })).toBe(false);
  });

  it('tire les adresses d’un texte', () => {
    expect(urlFiles('https://a.fr/img/photo%201.png, http://non.fr ici')).toEqual([
      { ref: 'https://a.fr/img/photo%201.png', name: 'photo 1.png' },
    ]);
  });
});

describe('image d’une carte', () => {
  it('galerie et blog en montrent une par défaut, pas le kanban', () => {
    expect(cardImageSource(view())).toBe('auto');
    expect(cardImageSource(view({ type: 'board' }))).toBe('none');
    expect(cardImageSource(view({ type: 'board', card: { image: 'content' } }))).toBe('content');
  });

  it('automatique : couverture, puis première image des fichiers, puis le contenu', () => {
    const photo = { ref: 'p.jpg', name: 'p.jpg' };
    expect(cardImageInRow(db, view(), row({ f: [photo] }, 'https://c.fr/c.png'))).toBe(
      'https://c.fr/c.png',
    );
    expect(
      cardImageInRow(db, view(), row({ g: [{ ref: 'd.pdf', name: 'd.pdf' }], f: [photo] })),
    ).toBe('p.jpg');
    expect(cardImageInRow(db, view(), row({}))).toBeUndefined();
  });

  it('couverture d’une ligne (ADR 0021) : la carte la montre, quelle que soit sa forme', () => {
    const photo = { ref: 'p.jpg', name: 'p.jpg' };
    // Image et son allure : la même image qu'avant, avec sa position.
    const image: Row = { ...row({ f: [photo] }, 'c.png'), coverLook: { y: 30 } };
    expect(cardImageInRow(db, view(), image)).toBe('c.png');
    expect(cardCoverInRow(view(), image)).toEqual({ type: 'image', value: 'c.png', y: 30 });
    // Dégradé : il remplit le cadre de la carte ; la photo d'une recette, elle, se cherche plus loin.
    const gradient: Row = {
      ...row({ f: [photo] }),
      coverLook: { type: 'gradient', value: 'aurore' },
    };
    expect(cardCoverInRow(view(), gradient)).toEqual({ type: 'gradient', value: 'aurore' });
    expect(cardImageInRow(db, view(), gradient)).toBe('p.jpg');
    // Une vue qui ne prend pas la couverture (aucune image, propriété choisie, kanban par défaut).
    expect(cardCoverInRow(view({ card: { image: 'none' } }), gradient)).toBeNull();
    expect(cardCoverInRow(view({ card: { image: 'content' } }), image)).toBeNull();
    expect(cardCoverInRow(view({ type: 'board' }), image)).toBeNull();
    expect(cardCoverInRow(view(), row({}))).toBeNull();
  });

  it('« Première image du contenu » : sans image dans le contenu, la couverture de la ligne', () => {
    const content = view({ type: 'board', card: { image: 'content' } });
    const covered: Row = { ...row({}, 'c.png'), coverLook: { y: 30 } };
    // L'image vient d'être mise en couverture : elle a quitté le contenu, la carte la garde.
    expect(cardPicture(content, covered, null)).toEqual({
      image: 'c.png',
      cover: { type: 'image', value: 'c.png', y: 30 },
    });
    // Une image dans le contenu passe avant la couverture, sans sa position.
    expect(cardPicture(content, covered, 'photo.png')).toEqual({ image: 'photo.png', cover: null });
    // Contenu pas encore lu : rien, la couverture ne passe pas un instant devant son image.
    expect(cardPicture(content, covered, undefined)).toEqual({ image: null, cover: null });
    // Un dégradé remplit le cadre ; sans couverture, le cadre reste vide.
    const gradient: Row = { ...row({}), coverLook: { type: 'gradient', value: 'aurore' } };
    expect(cardPicture(content, gradient, null)).toEqual({
      image: null,
      cover: { type: 'gradient', value: 'aurore' },
    });
    expect(cardPicture(content, row({}), null)).toEqual({ image: null, cover: null });
  });

  it('les autres sources ne changent pas : automatique suit la couverture, une propriété non', () => {
    const covered: Row = { ...row({}, 'c.png'), coverLook: { y: 30 } };
    expect(cardPicture(view(), covered, 'c.png')).toEqual({
      image: 'c.png',
      cover: { type: 'image', value: 'c.png', y: 30 },
    });
    const property = view({ card: { image: 'property', imageProperty: 'f' } });
    expect(cardPicture(property, covered, null)).toEqual({ image: null, cover: null });
    expect(cardPicture(view({ card: { image: 'none' } }), covered, null)).toEqual({
      image: null,
      cover: null,
    });
  });

  it('propriété choisie, aucune, contenu', () => {
    const r = row({ f: [{ ref: 'p.jpg', name: 'p.jpg' }] }, 'c.png');
    expect(
      cardImageInRow(db, view({ card: { image: 'property', imageProperty: 'g' } }), r),
    ).toBeNull();
    expect(cardImageInRow(db, view({ card: { image: 'property', imageProperty: 'f' } }), r)).toBe(
      'p.jpg',
    );
    expect(cardImageInRow(db, view({ card: { image: 'none' } }), r)).toBeNull();
    expect(cardImageInRow(db, view({ card: { image: 'content' } }), r)).toBeUndefined();
  });

  it('première image du contenu', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'avant' }] },
        {
          type: 'bulletList',
          content: [{ type: 'attachment', attrs: { id: 'i.png', mime: 'image/png' } }],
        },
        { type: 'image', attrs: { src: 'data:image/png;base64,BB' } },
      ],
    };
    expect(firstImage(doc)).toBe('i.png');
    expect(firstImage({ type: 'doc', content: [] })).toBeNull();
    expect(firstImage(null)).toBeNull();
  });
});

describe('cadre d’une carte, décidé sans lire le contenu', () => {
  const board = (card: View['card']) => view({ type: 'board', card });
  const photo = { ref: 'p.jpg', name: 'p.jpg' };
  it('l’aperçu dit si le contenu a une image', () => {
    const content = board({ image: 'content' });
    expect(cardHasPicture('p', db, content, { ...row({}), preview: { image: 'a.png' } })).toBe(
      true,
    );
    expect(cardHasPicture('p', db, content, { ...row({}), preview: { image: true } })).toBe(true);
    expect(cardHasPicture('p', db, content, { ...row({}), preview: { text: 'Note' } })).toBe(false);
    expect(cardHasPicture('p', db, content, row({}))).toBe(false);
    // Contenu sans image : la couverture de la ligne prend le cadre (`cardPicture`).
    expect(cardHasPicture('p', db, content, row({}, 'https://c.fr/c.png'))).toBe(true);
  });

  it('automatique, propriété, aucune', () => {
    expect(cardHasPicture('p', db, board({ image: 'auto' }), row({ f: [photo] }))).toBe(true);
    expect(cardHasPicture('p', db, board({ image: 'auto' }), row({}))).toBe(false);
    expect(
      cardHasPicture('p', db, board({ image: 'auto' }), {
        ...row({}),
        coverLook: { type: 'gradient', value: 'aurore' },
      }),
    ).toBe(true);
    const property = board({ image: 'property', imageProperty: 'f' });
    expect(cardHasPicture('p', db, property, row({ f: [photo] }))).toBe(true);
    // La propriété choisie est vide : ni la couverture ni le contenu ne la remplacent.
    expect(
      cardHasPicture('p', db, property, { ...row({}, 'c.png'), preview: { image: 'a.png' } }),
    ).toBe(false);
    expect(cardHasPicture('p', db, board({ image: 'none' }), row({ f: [photo] }, 'c.png'))).toBe(
      false,
    );
  });
});
