import { describe, expect, it } from 'vitest';
import {
  copyObjects,
  createImage,
  estimateWidth,
  notebookFont,
  objectAt,
  objectsBounds,
  objectsInLasso,
  readImages,
  readTexts,
  removeObjects,
  restyleTexts,
  textHeight,
  transformImages,
  transformTexts,
  unionBounds,
  wrapLines,
  type PageImage,
  type TextBox,
} from './pageObjects';

// Mesure simple : 10 unités par lettre, quelle que soit la taille.
const fixed = (text: string) => text.length * 10;

const image = (id: string, x: number, y: number, rotate = 0): PageImage => ({
  id,
  ref: `a-${id}`,
  x,
  y,
  width: 200,
  ratio: 0.5,
  rotate,
});
const text = (id: string, x: number, y: number, value = 'bonjour'): TextBox => ({
  id,
  text: value,
  x,
  y,
  width: 100,
  size: 20,
  color: '#222222',
  rotate: 0,
});

describe('objets de page : lecture', () => {
  it('garde les entrées valides et borne les valeurs', () => {
    expect(
      readImages([
        { id: 'i', ref: 'r', x: 10, y: 20, width: 5, ratio: 99, rotate: 270 },
        { id: '', ref: 'r' },
        'x',
      ]),
    ).toEqual([{ id: 'i', ref: 'r', x: 10, y: 20, width: 20, ratio: 20, rotate: -90 }]);
    const [box] = readTexts(
      [{ id: 't', text: 'a', color: 'red', size: 1000 }, { id: 'u' }],
      '#000000',
    );
    expect(box).toMatchObject({ id: 't', text: 'a', color: '#000000', size: 200 });
    expect(readTexts([{ id: 'u' }])).toEqual([]);
    expect(notebookFont('kalam')).toBe('kalam');
    expect(notebookFont('comic')).toBe('caveat');
  });
});

describe('objets de page : texte', () => {
  it('passe les mots à la ligne, garde les paragraphes et coupe un mot trop long', () => {
    expect(wrapLines('un deux trois', 75, 20, fixed)).toEqual(['un deux', 'trois']);
    expect(wrapLines('a\n\nb', 100, 20, fixed)).toEqual(['a', '', 'b']);
    expect(wrapLines('abcdefghijkl', 50, 20, fixed)).toEqual(['abcde', 'fghij', 'kl']);
    expect(wrapLines('', 50, 20, fixed)).toEqual(['']);
  });

  it('calcule la hauteur depuis les lignes', () => {
    expect(textHeight(text('t', 0, 0, 'un deux trois'), fixed)).toBeCloseTo(2 * 20 * 1.3);
    expect(estimateWidth('abcd', 20)).toBe(40);
  });
});

describe('objets de page : lasso', () => {
  const objects = { images: [image('i', 200, 200)], texts: [text('t', 400, 400)] };
  const square = [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 300 },
    { x: 0, y: 300 },
  ];

  it('prend les objets dont le centre est dans la boucle', () => {
    expect(objectsInLasso(objects, square, fixed)).toEqual(['i']);
    expect(objectsInLasso(objects, square.slice(0, 2), fixed)).toEqual([]);
  });

  it('trouve l’objet sous un point, rotation comprise', () => {
    expect(objectAt(objects, { x: 290, y: 200 }, fixed)).toBe('i');
    expect(objectAt(objects, { x: 450, y: 410 }, fixed)).toBe('t');
    expect(objectAt(objects, { x: 200, y: 290 }, fixed)).toBeNull();
    // Tournée d'un quart de tour : l'image de 200 × 100 devient haute.
    const turned = { images: [image('i', 200, 200, 90)], texts: [] };
    expect(objectAt(turned, { x: 200, y: 290 }, fixed)).toBe('i');
  });

  it('englobe les objets choisis', () => {
    expect(objectsBounds(objects, new Set(['i']), fixed)).toEqual({
      x: 100,
      y: 150,
      width: 200,
      height: 100,
    });
    expect(objectsBounds(objects, new Set(), fixed)).toBeNull();
    expect(
      unionBounds({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: -5, width: 10, height: 5 }),
    ).toEqual({
      x: 0,
      y: -5,
      width: 15,
      height: 15,
    });
  });
});

describe('objets de page : transformations', () => {
  const ids = new Set(['i', 't']);
  const t = { dx: 10, dy: 0, scale: 2, angle: Math.PI / 2, origin: { x: 0, y: 0 } };

  it('déplace, agrandit et fait pivoter une image autour du centre de la sélection', () => {
    const [moved] = transformImages([image('i', 100, 0)], ids, t);
    expect(moved).toMatchObject({ x: 10, y: 200, width: 400, rotate: 90 });
  });

  it('transforme une zone de texte par son centre, lettres comprises', () => {
    const box = text('t', 0, 0, 'abc');
    const [moved] = transformTexts([box], ids, { ...t, angle: 0 }, fixed);
    // Centre (50, 13) → (110, 26) ; largeur 200, hauteur 52.
    expect(moved).toMatchObject({ x: 10, y: 0, width: 200, size: 40 });
  });

  it('recolore, copie et retire', () => {
    const boxes = [text('t', 0, 0), text('u', 0, 0)];
    expect(restyleTexts(boxes, new Set(['t']), { color: '#ff0000', size: 2 })[0]).toMatchObject({
      color: '#ff0000',
      size: 54,
    });
    let n = 0;
    expect(copyObjects(boxes, new Set(['u']), { x: 5, y: 5 }, () => `c${++n}`)).toEqual([
      { ...boxes[1], id: 'c1', x: 5, y: 5 },
    ]);
    expect(removeObjects(boxes, new Set(['t'])).map((b) => b.id)).toEqual(['u']);
    expect(createImage('r', 2, { x: 1, y: 2 }, 'n')).toMatchObject({ width: 340, ratio: 2 });
  });
});
