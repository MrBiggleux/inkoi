import { describe, expect, it } from 'vitest';
import { IDENTITY } from '@/features/ink/lasso';
import { estimatedTextHeight, objectBox, reachBox, readObject, type BoardObject } from './model';
import {
  alignShift,
  centreOf,
  copyObject,
  mergeText,
  newDecoration,
  newDecorImage,
  newImage,
  newObject,
  objectAt,
  objectsInLoop,
  resizeObject,
  restyleObject,
  retextObject,
  transformObject,
  unstacked,
} from './objects';

// Objets du tableau blanc (`objects.ts`) : création, gestes de la sélection, style, toucher,
// lasso, et fusion du texte tapé avec celui d'un autre appareil. Chaque fonction part de l'objet
// enregistré et rend l'objet à écrire, entier.

const read = (raw: Record<string, unknown>) => readObject(raw)!;
const note = read({
  id: 'n1',
  type: 'note',
  z: 'a1',
  x: 100,
  y: 100,
  width: 200,
  height: 100,
  rotate: 0,
  hue: 'yellow',
  text: 'Idée',
  fontSize: 20,
  // Champ d'une version plus récente : il repart avec l'objet, quoi qu'on lui fasse.
  glue: 7,
});
const text = read({
  id: 't1',
  type: 'text',
  z: 'a2',
  x: 0,
  y: 0,
  width: 300,
  text: 'Ligne',
  fontSize: 24,
});
const image = read({
  id: 'i1',
  type: 'image',
  z: 'a3',
  ref: 'p.jpg',
  x: 500,
  y: 500,
  width: 200,
  ratio: 0.5,
});
const frame = read({
  id: 'c1',
  type: 'frame',
  z: 'a0',
  x: 0,
  y: 0,
  width: 800,
  height: 600,
  title: 'Plan',
});
const unknown = read({ id: 'x1', type: 'sticker', z: 'a4', x: 300, y: 300, width: 80, height: 80 });
const none = () => null;

describe('objet neuf', () => {
  it('posé d’un clic : centré sur le point, à sa taille par défaut, sans clé z', () => {
    const made = newObject('note', { x: 500, y: 300 }, { id: 'neuf' });
    expect(made.raw).toEqual({
      id: 'neuf',
      type: 'note',
      x: 400,
      y: 200,
      width: 200,
      height: 200,
      rotate: 0,
      hue: 'yellow',
      text: '',
      fontSize: 20,
      bold: false,
    });
    // Le cœur calcule la clé (§ 3) : rien n'en est écrit ici.
    expect('z' in made.raw).toBe(false);
  });

  it('tiré : il prend le rectangle ; trop petit, la taille par défaut autour du milieu', () => {
    const drawn = newObject('shape', { x0: 10, y0: 20, x1: 210, y1: 120 }, { shape: 'ellipse' });
    expect(drawn.raw).toMatchObject({
      shape: 'ellipse',
      x: 10,
      y: 20,
      width: 200,
      height: 100,
      fill: true,
    });
    const tiny = newObject('shape', { x0: 100, y0: 100, x1: 104, y1: 103 });
    expect(tiny.raw).toMatchObject({ x: 22, y: 56.5, width: 160, height: 90 });
  });

  it('texte : par son coin, sans hauteur ; cadre : son texte est un titre', () => {
    const made = newObject('text', { x: 40, y: 60 }, { text: 'Bonjour' });
    expect(made.raw).toMatchObject({ x: 40, y: 60, width: 320, text: 'Bonjour', font: 'inter' });
    expect('height' in made.raw).toBe(false);
    expect(made.height).toBeNull();
    const titled = newObject('frame', { x: 400, y: 250 }, { text: 'Atelier' });
    expect(titled.raw).toMatchObject({ type: 'frame', title: 'Atelier', x: 0, y: 0, width: 800 });
    expect('text' in titled.raw).toBe(false);
  });

  it('image : une pièce jointe, placée par son centre, proportions bornées', () => {
    const made = newImage('abc.jpg', 0.75, { x: 100, y: 50 }, 'img');
    expect(made.raw).toEqual({
      id: 'img',
      type: 'image',
      ref: 'abc.jpg',
      x: 100,
      y: 50,
      width: 480,
      ratio: 0.75,
      rotate: 0,
    });
    expect(newImage('a.png', Number.NaN, { x: 0, y: 0 }).raw.ratio).toBe(1);
    // Une image en hauteur est posée moins large.
    expect(newImage('a.png', 2, { x: 0, y: 0 }).raw.width).toBe(340);
  });

  it('décoration : un motif centré, à sa taille et à son biais, sans clé', () => {
    const made = newDecoration('washi', 'dots', 'ok', { x: 100, y: 50 }, 'd');
    expect(made.kind).toBe('decoration');
    expect(made.raw).toEqual({
      id: 'd',
      type: 'decoration',
      decor: 'washi',
      motif: 'dots',
      tone: 'ok',
      x: -30,
      y: 24,
      width: 260,
      height: 52,
      rotate: -4,
    });
  });

  it('image de « Mes images » : un objet image, sans plaque, à la taille d’une décoration', () => {
    const wide = newDecorImage('a.png', 0.5, { x: 10, y: 20 }, 'i');
    expect(wide).toMatchObject({ kind: 'image', bare: true, height: 110 });
    expect(wide.raw).toEqual({
      id: 'i',
      type: 'image',
      ref: 'a.png',
      x: 10,
      y: 20,
      width: 220,
      ratio: 0.5,
      rotate: 0,
      decor: true,
    });
    // Tout en hauteur : c'est sa hauteur qui fait 220.
    expect(newDecorImage('a.png', 4, { x: 0, y: 0 })).toMatchObject({ width: 55, height: 220 });
    expect(newImage('a.png', 1, { x: 0, y: 0 }).bare).toBe(false);
  });
});

describe('décoration : les gestes et la barre', () => {
  const stamp = newDecoration('stamp', 'done', 'accent', { x: 0, y: 0 }, 'd');

  it('garde ses proportions par toute poignée, se tourne, se range par sa boîte tournée', () => {
    const sized = resizeObject(stamp, { x: 1, y: 1 }, 90, 0);
    expect(sized.width / sized.height!).toBeCloseTo(180 / 75.6, 2);
    expect(sized.width).toBeGreaterThan(stamp.width);
    const turned = transformObject(stamp, { ...IDENTITY, angle: Math.PI / 2 });
    expect(turned.raw.rotate).toBe(84);
    expect(turned.raw).not.toHaveProperty('fontSize');
  });

  it('sa teinte est un jeton du thème ; une teinte de post-it ne l’atteint pas, ni l’inverse', () => {
    expect(restyleObject(stamp, { tone: 'error' }).raw).toMatchObject({ tone: 'error' });
    expect(restyleObject(stamp, { hue: 'blue', bold: true })).toBe(stamp);
    const sticky = newObject('note', { x: 0, y: 0 });
    expect(restyleObject(sticky, { tone: 'error' })).toBe(sticky);
  });
});

describe('gestes de la sélection', () => {
  it('déplacer : seule la position change, les champs inconnus repartent', () => {
    const moved = transformObject(note, { ...IDENTITY, dx: 30, dy: -10 });
    expect(moved.raw).toEqual({ ...note.raw, x: 130, y: 90 });
    expect(moved.raw.glue).toBe(7);
    expect(moved.z).toBe('a1');
  });

  it('agrandir autour d’un centre : boîte et taille du texte suivent l’échelle', () => {
    const scaled = transformObject(note, { ...IDENTITY, scale: 2, origin: { x: 100, y: 100 } });
    expect(scaled.raw).toMatchObject({ x: 100, y: 100, width: 400, height: 200, fontSize: 40 });
  });

  it('tourner : autour du centre de la sélection ; un cadre ne tourne pas', () => {
    const turned = transformObject(note, {
      ...IDENTITY,
      angle: Math.PI / 2,
      origin: centreOf(note),
    });
    expect(turned.raw).toMatchObject({ x: 100, y: 100, rotate: 90 });
    const around = transformObject(frame, { ...IDENTITY, angle: Math.PI, origin: { x: 0, y: 0 } });
    // Son centre a tourné avec la sélection, pas lui : le format ne lui donne pas de rotation.
    expect(around.raw).toMatchObject({ x: -800, y: -600, width: 800, height: 600 });
    expect('rotate' in around.raw).toBe(false);
  });

  it('image : toujours par son centre ; texte : à la hauteur que l’écran lui a donnée', () => {
    const moved = transformObject(image, {
      ...IDENTITY,
      dx: 10,
      dy: 10,
      scale: 2,
      origin: { x: 500, y: 500 },
    });
    expect(moved.raw).toMatchObject({ x: 510, y: 510, width: 400, ratio: 0.5 });
    // Un texte de 90 de haut tourné d'un demi-tour autour de son centre reste à sa place.
    const turned = transformObject(
      text,
      { ...IDENTITY, angle: Math.PI, origin: centreOf(text, 90) },
      90,
    );
    expect(turned.raw).toMatchObject({ x: 0, y: 0, rotate: -180 });
    expect('height' in turned.raw).toBe(false);
  });
});

describe('redimensionner un objet seul', () => {
  it('coin bas droit : le coin haut gauche ne bouge pas', () => {
    const sized = resizeObject(note, { x: 1, y: 1 }, 50, 20);
    expect(sized.raw).toMatchObject({ x: 100, y: 100, width: 250, height: 120 });
  });

  it('côté gauche : le bord droit ne bouge pas, la hauteur non plus', () => {
    const sized = resizeObject(note, { x: -1, y: 0 }, -40, 500);
    expect(sized.raw).toMatchObject({ x: 60, y: 100, width: 240, height: 100 });
  });

  it('jamais plus petit que le plus petit côté', () => {
    const sized = resizeObject(note, { x: 1, y: 1 }, -5000, -5000);
    expect(sized.raw).toMatchObject({ x: 100, y: 100, width: 16, height: 16 });
  });

  it('objet tourné : le geste se lit dans son repère', () => {
    const turned = read({ ...note.raw, rotate: 90 });
    // Tourné d'un quart de tour, son côté « droit » regarde vers le bas de l'écran.
    const sized = resizeObject(turned, { x: 1, y: 0 }, 0, 60);
    expect(sized.raw).toMatchObject({ width: 260, height: 100 });
    const box = objectBox(sized);
    expect(Math.round(box.y1 - box.y0)).toBe(260);
  });

  it('proportions gardées à la demande, toujours pour une image', () => {
    const kept = resizeObject(note, { x: 1, y: 1 }, 100, 0, null, true);
    expect(kept.raw).toMatchObject({ width: 300, height: 150 });
    const picture = resizeObject(image, { x: 1, y: 1 }, 100, 0);
    expect(picture.raw).toMatchObject({ width: 300, ratio: 0.5, x: 550, y: 525 });
  });

  it('texte : un côté change sa largeur, un coin son échelle', () => {
    const wider = resizeObject(text, { x: 1, y: 0 }, 100, 0, 60);
    expect(wider.raw).toMatchObject({ x: 0, y: 0, width: 400, fontSize: 24 });
    const bigger = resizeObject(text, { x: 1, y: 1 }, 300, 0, 60);
    expect(bigger.raw).toMatchObject({ width: 600, fontSize: 48 });
  });
});

describe('style, texte, copie, empilement', () => {
  it('un style n’écrit que les champs que le type a', () => {
    const styled = restyleObject(note, { hue: 'blue', bold: true, fill: false, font: 'serif' });
    expect(styled.raw).toMatchObject({ hue: 'blue', bold: true });
    expect('fill' in styled.raw).toBe(false);
    expect('font' in styled.raw).toBe(false);
    // Rien ne change : le même objet, rien à écrire.
    expect(restyleObject(note, { hue: 'yellow' })).toBe(note);
    expect(restyleObject(image, { hue: 'red', bold: true })).toBe(image);
    expect(restyleObject(unknown, { hue: 'red' })).toBe(unknown);
  });

  it('le texte d’un cadre est son titre', () => {
    expect(retextObject(note, 'Autre').raw.text).toBe('Autre');
    expect(retextObject(frame, 'Suite').raw).toMatchObject({ title: 'Suite' });
    expect('text' in retextObject(frame, 'Suite').raw).toBe(false);
    expect(retextObject(note, 'Idée')).toBe(note);
  });

  it('mise en forme périmée : elle part ; illisible, elle reste', () => {
    const linked = [{ runs: [{ text: 'ancien', link: { page: 'p' } }] }];
    const make = (rich: unknown) => readObject({ ...note.raw, text: 'tout autre', rich })!;
    // Tout le texte a été remplacé par une version d'avant : plus rien à montrer.
    const stale = make(linked);
    expect(stale.rich).toBeNull();
    expect(stale.raw.rich).toBe(linked);
    expect('rich' in retextObject(stale, 'tout autre chose').raw).toBe(false);
    const unknown = [{ blocks: [] }];
    expect(retextObject(make(unknown), 'autre').raw.rich).toBe(unknown);
  });

  it('une copie a un nouvel identifiant, et pas de clé z', () => {
    const copy = copyObject(note, { x: 20, y: 20 }, 'copie');
    expect(copy.raw).toMatchObject({ id: 'copie', x: 120, y: 120, glue: 7 });
    expect('z' in copy.raw).toBe(false);
    expect(unstacked(note, '~1').z).toBe('~1');
    expect('z' in unstacked(note, '~1').raw).toBe(false);
  });

  it('aligner : chaque boîte sur celle de la sélection', () => {
    const all = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const box = { x0: 20, y0: 30, x1: 60, y1: 50 };
    expect(alignShift(box, all, 'left')).toEqual({ x: -20, y: 0 });
    expect(alignShift(box, all, 'right')).toEqual({ x: 40, y: 0 });
    expect(alignShift(box, all, 'centre')).toEqual({ x: 10, y: 0 });
    expect(alignShift(box, all, 'top')).toEqual({ x: 0, y: -30 });
    expect(alignShift(box, all, 'bottom')).toEqual({ x: 0, y: 50 });
    expect(alignShift(box, all, 'middle')).toEqual({ x: 0, y: 10 });
  });
});

describe('ce qu’un texte occupe à l’écran', () => {
  const tall = read({
    id: 't9',
    type: 'text',
    z: 'a9',
    x: 0,
    y: 0,
    width: 300,
    fontSize: 20,
    text: Array(90).fill('Une ligne de texte').join('\n'),
  });

  it('le rangement ne lui donne qu’une ligne, l’écran toute sa hauteur', () => {
    // La règle du cœur (§ 3) : une ligne. Elle sert au rangement et au bord du plan.
    expect(objectBox(tall).y1).toBe(26);
    // Quatre-vingt-dix lignes de 26 : c'est ce qui décide s'il touche l'écran.
    expect(estimatedTextHeight(tall.text, 300, 20)).toBe(90 * 26);
    expect(reachBox(tall).y1).toBe(2340);
    // La hauteur mesurée l'emporte quand elle est plus grande ; jamais moins que l'estimation.
    expect(reachBox(tall, 3000).y1).toBe(3000);
    expect(reachBox(tall, 40).y1).toBe(2340);
    // Un objet qui porte sa hauteur n'est pas estimé.
    expect(reachBox(note)).toEqual(objectBox(note));
  });

  it('une ligne trop longue pour sa largeur compte pour plusieurs', () => {
    // 300 de large, lettres de 12 : 25 par ligne, donc 100 lettres sur 4 lignes.
    expect(estimatedTextHeight('x'.repeat(100), 300, 20)).toBe(4 * 26);
    expect(estimatedTextHeight('', 300, 20)).toBe(26);
  });

  it('son centre est celui de toute sa hauteur, monté ou non', () => {
    expect(centreOf(tall).y).toBe(1170);
    expect(
      objectsInLoop(
        [tall],
        [
          { x: -10, y: 1000 },
          { x: 400, y: 1000 },
          { x: 400, y: 2400 },
          { x: -10, y: 2400 },
        ],
        none,
      ),
    ).toEqual(['t9']);
  });
});

describe('toucher et lasso', () => {
  const stack: BoardObject[] = [frame, note, unknown];

  it('celui du dessus d’abord ; un cadre se prend par son bord ou son titre', () => {
    expect(objectAt(stack, { x: 150, y: 150 }, none, 2)?.id).toBe('n1');
    // Au milieu du cadre, hors de tout objet : rien, l'intérieur reste libre.
    expect(objectAt(stack, { x: 600, y: 400 }, none, 2)).toBeNull();
    expect(objectAt(stack, { x: 799, y: 400 }, none, 2)?.id).toBe('c1');
    expect(objectAt(stack, { x: 60, y: -10 }, none, 2)?.id).toBe('c1');
    // Le titre est posé un peu au-dessus du bord (4 unités), sur une ligne de 16 × 1,3.
    expect(objectAt(stack, { x: 60, y: -24 }, none, 0)?.id).toBe('c1');
    expect(objectAt(stack, { x: 60, y: -26 }, none, 0)).toBeNull();
    expect(objectAt(stack, { x: 340, y: 340 }, none, 2)?.id).toBe('x1');
  });

  it('rotation comprise, et la hauteur mesurée d’un texte', () => {
    const turned = read({ ...note.raw, rotate: 90 });
    // Tourné d'un quart de tour autour de (200, 150) : 100 de large, 200 de haut.
    expect(objectAt([turned], { x: 110, y: 150 }, none, 0)).toBeNull();
    expect(objectAt([turned], { x: 200, y: 60 }, none, 0)?.id).toBe('n1');
    expect(objectAt([text], { x: 10, y: 80 }, none, 0)).toBeNull();
    expect(objectAt([text], { x: 10, y: 80 }, () => 120, 0)?.id).toBe('t1');
  });

  it('le lasso prend par le centre ; un cadre, seulement en entier ; jamais un inconnu', () => {
    const loop = [
      { x: 50, y: 50 },
      { x: 450, y: 50 },
      { x: 450, y: 450 },
      { x: 50, y: 450 },
    ];
    expect(objectsInLoop(stack, loop, none)).toEqual(['n1']);
    const wide = [
      { x: -50, y: -50 },
      { x: 900, y: -50 },
      { x: 900, y: 700 },
      { x: -50, y: 700 },
    ];
    expect(objectsInLoop(stack, wide, none)).toEqual(['c1', 'n1']);
  });
});

describe('texte tapé pendant qu’un autre appareil écrit', () => {
  it('rien de neuf ailleurs : ce qui est tapé reste tel quel', () => {
    expect(mergeText('abc', 'abcd', 'abc', 4)).toEqual({ text: 'abcd', cursor: 4 });
    expect(mergeText('abc', 'abcd', 'abcd', 4)).toEqual({ text: 'abcd', cursor: 4 });
  });

  it('rien de tapé ici : le texte reçu, et le curseur reste devant le même caractère', () => {
    expect(mergeText('Idée', 'Idée', 'Bonne idée', 4)).toEqual({ text: 'Bonne idée', cursor: 10 });
    expect(mergeText('Idée', 'Idée', 'Idée fixe', 2)).toEqual({ text: 'Idée fixe', cursor: 2 });
  });

  it('deux frappes à deux endroits : les deux sont gardées', () => {
    // Ici on tape à la fin, ailleurs on a écrit au début.
    const merged = mergeText('une idée', 'une idée simple', 'Voici une idée', 15);
    expect(merged).toEqual({ text: 'Voici une idée simple', cursor: 21 });
    // L'inverse : ici au début, ailleurs à la fin. Le curseur ne bouge pas.
    expect(mergeText('une idée', 'Voici une idée', 'une idée simple', 6)).toEqual({
      text: 'Voici une idée simple',
      cursor: 6,
    });
  });

  it('au même endroit : rien de ce qui est tapé ne disparaît, les deux ajouts restent', () => {
    expect(mergeText('ab', 'aXb', 'aYb', 2)).toEqual({ text: 'aXYb', cursor: 2 });
    // Remplacé des deux côtés : ce qui est retiré l'est, les deux textes sont gardés.
    expect(mergeText('un mot ici', 'un terme ici', 'un nom ici', 8).text).toBe('un termenom ici');
  });

  it('bord à bord : chacun son remplacement, dans l’ordre du texte', () => {
    // Ici on remplace « b », ailleurs « a », qui le touche : ce ne sont pas le même endroit.
    expect(mergeText('ab', 'aX', 'Yb', 2).text).toBe('YX');
    expect(mergeText('ab', 'Xb', 'aY', 1).text).toBe('XY');
  });

  it('effacé ailleurs, complété ici : la frappe d’ici survit', () => {
    expect(mergeText('titre', 'titre long', '', 10).text).toBe(' long');
  });
});
