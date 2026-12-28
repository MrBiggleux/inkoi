// Modèles de tableau blanc (ADR 0023 § 8, lot W1.8) : ce que chaque modèle pose (des objets
// ordinaires, sous des identifiants neufs, dans la langue de l'interface), ce qu'il occupe, et la
// règle qui dit où il se pose quand la place est prise ou que le bord du plan est proche.
import { afterEach, describe, expect, it } from 'vitest';
import { LANGUAGES } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { BOARD_TEMPLATES, type BoardTemplateId } from './activeBoard';
import { insidePlane, intersects, PLANE_LIMIT, grown, type Rect } from './geometry';
import { LINE_HEIGHT, objectBox, readObject, type BoardObject } from './model';
import { HUES, newObject, restyleObject } from './objects';
import {
  boardTemplate,
  boardTemplateContent,
  boardTemplatePieces,
  freePlace,
  groupBox,
  TEMPLATE_GAP,
} from './templates';

const languages = LANGUAGES.map((language) => language.code);
const setLanguage = (language: (typeof languages)[number]) =>
  useLanguageStore.setState({ language });
afterEach(() => setLanguage('fr'));

const each = (run: (id: BoardTemplateId, language: string) => void) => {
  for (const language of languages) {
    setLanguage(language);
    for (const id of BOARD_TEMPLATES) run(id, language);
  }
};
const kinds = (objects: readonly BoardObject[]) => {
  const count: Record<string, number> = {};
  for (const object of objects) count[object.kind] = (count[object.kind] ?? 0) + 1;
  return count;
};
const inside = (inner: Rect, outer: Rect) =>
  inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
const moved = (box: Rect, by: { x: number; y: number }): Rect => ({
  x0: box.x0 + by.x,
  y0: box.y0 + by.y,
  x1: box.x1 + by.x,
  y1: box.y1 + by.y,
});

/**
 * Lignes d'un texte dans une largeur, coupé aux espaces, à 0,6 em par caractère : plus large que
 * les polices du tableau (Inter tient autour de 0,5 em), donc un texte qui tient ici tient à
 * l'écran. La mesure réelle se fait dans un navigateur (captures du lot).
 */
function lines(text: string, width: number, fontSize: number): number {
  const perLine = Math.floor(width / (fontSize * 0.6));
  let count = 1;
  let used = 0;
  for (const word of text.split(' ')) {
    // Un mot plus long que la ligne serait coupé en son milieu : refusé plus bas.
    if (word.length > perLine) return Infinity;
    if (used && used + 1 + word.length > perLine) {
      count++;
      used = word.length;
    } else used += (used ? 1 : 0) + word.length;
  }
  return count;
}

describe('ce que pose un modèle', () => {
  it('quatre modèles, la rétrospective en tête', () => {
    expect(BOARD_TEMPLATES).toEqual(['retrospective', 'swot', 'empathie', 'semaineTableau']);
    expect(kinds(boardTemplate('retrospective'))).toEqual({ text: 1, frame: 2, note: 6 });
    expect(kinds(boardTemplate('swot'))).toEqual({ text: 1, frame: 4, note: 8 });
    expect(kinds(boardTemplate('empathie'))).toEqual({ text: 2, frame: 4, note: 8 });
    expect(kinds(boardTemplate('semaineTableau'))).toEqual({ text: 1, frame: 8, note: 2 });
  });

  it('des cadres, des post-its et des textes ordinaires : les champs d’un objet posé à la main', () => {
    // Les champs qu'écrit la vue pour un objet posé à la main puis réglé par sa barre flottante.
    const byHand = {
      frame: newObject('frame', { x: 0, y: 0 }, { text: 'Titre' }),
      note: restyleObject(newObject('note', { x: 0, y: 0 }, { text: 'Texte' }), { fontSize: 14 }),
      text: restyleObject(newObject('text', { x: 0, y: 0 }, { text: 'Texte' }), { bold: true }),
    };
    each((id) => {
      for (const object of boardTemplate(id)) {
        expect(['frame', 'note', 'text']).toContain(object.kind);
        const model = byHand[object.kind as keyof typeof byHand];
        expect(Object.keys(object.raw).sort(), `${id} ${object.kind}`).toEqual(
          Object.keys(model.raw).sort(),
        );
        // Relu, c'est le même objet : rien que la lecture ignore ou range à part.
        expect(readObject(object.raw)).toEqual(object);
        // Sans clé `z` : le cœur empile dans l'ordre de la liste (ADR 0006).
        expect('z' in object.raw).toBe(false);
        expect(object.raw.rotate ?? 0).toBe(0);
      }
    });
  });

  it('teintes : celles des post-its et des cadres du thème, jamais une couleur', () => {
    each((id) => {
      for (const object of boardTemplate(id)) {
        if (object.kind === 'text') expect(object.hue).toBeNull();
        else if (object.hue !== null) expect(HUES).toContain(object.hue);
        // Le bord d'un cadre sans teinte s'efface en thème sombre : tous en ont une.
        if (object.kind === 'frame') expect(object.hue).not.toBeNull();
        // Aucune couleur écrite dans l'objet : la teinte est un nom, résolu par le thème.
        expect(JSON.stringify(object.raw)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
      }
    });
  });

  it('identifiants neufs à chaque appel : deux poses ne nomment jamais le même objet', () => {
    for (const id of BOARD_TEMPLATES) {
      const first = boardTemplate(id);
      const second = boardTemplate(id);
      const ids = [...first, ...second].map((object) => object.id);
      expect(new Set(ids).size).toBe(ids.length);
      // Le contenu d'une page née du modèle non plus.
      const born = boardTemplateContent(id).items.map((item) => item.id);
      expect(born.some((value) => ids.includes(value as string))).toBe(false);
      // Aux identifiants près, deux poses sont le même groupe.
      const bare = (objects: BoardObject[]) => objects.map(({ raw: { id: _id, ...rest } }) => rest);
      expect(bare(second)).toEqual(bare(first));
    }
  });

  it('`origin` déplace le groupe entier, sans le déformer', () => {
    for (const id of BOARD_TEMPLATES) {
      const there = boardTemplate(id, { x: 5000, y: -3000 });
      boardTemplate(id).forEach((object, index) => {
        expect(there[index].x).toBe(object.x + 5000);
        expect(there[index].y).toBe(object.y - 3000);
        expect(there[index].width).toBe(object.width);
        expect(there[index].height).toBe(object.height);
      });
    }
  });

  it('contenu d’une page : schéma 1, fond à points, les objets du modèle', () => {
    const content = boardTemplateContent('swot');
    expect(content.schema).toBe(1);
    expect(content.background).toBe('dots');
    expect(content.items.map((item) => item.type)).toEqual(
      boardTemplate('swot').map((object) => object.raw.type),
    );
  });
});

describe('mise en place d’un modèle', () => {
  it('cadres alignés, rien ne se chevauche, chaque post-it est dans un cadre', () => {
    each((id, language) => {
      const objects = boardTemplate(id);
      const frames = objects.filter((object) => object.kind === 'frame');
      const notes = objects.filter((object) => object.kind === 'note');
      const texts = objects.filter((object) => object.kind === 'text');
      const label = `${id} (${language})`;
      // Cadres : même taille, rangées et colonnes communes, jamais l'un sur l'autre, titre compris.
      expect(new Set(frames.map((frame) => `${frame.width}×${frame.height}`)).size, label).toBe(1);
      const columns = new Set(frames.map((frame) => frame.x));
      const rows = new Set(frames.map((frame) => frame.y));
      expect(columns.size * rows.size, label).toBe(frames.length);
      const occupied = frames.map((frame) => groupBox([frame])!);
      occupied.forEach((a, i) =>
        occupied.forEach((b, j) => {
          if (i < j) expect(intersects(a, b), `${label} cadres ${i} et ${j}`).toBe(false);
        }),
      );
      // Post-its : chacun en entier dans un seul cadre, sans toucher un voisin.
      for (const note of notes) {
        const box = objectBox(note);
        expect(
          frames.filter((frame) => inside(box, objectBox(frame))),
          `${label} ${note.text}`,
        ).toHaveLength(1);
      }
      notes.forEach((a, i) =>
        notes.forEach((b, j) => {
          if (i < j) expect(intersects(objectBox(a), objectBox(b)), label).toBe(false);
        }),
      );
      // Textes (titre du tableau, consigne) : au-dessus des cadres et de leurs titres.
      const top = Math.min(...occupied.map((box) => box.y0));
      for (const text of texts) {
        const box = groupBox([text])!;
        expect(box.y1, `${label} ${text.text}`).toBeLessThanOrEqual(top);
      }
      texts.forEach((a, i) =>
        texts.forEach((b, j) => {
          if (i < j) expect(intersects(groupBox([a])!, groupBox([b])!), label).toBe(false);
        }),
      );
    });
  });

  it('les textes tiennent dans leurs boîtes, dans les trois langues', () => {
    // Marge intérieure d'un post-it (`.wb-object.note`, whiteboard.css).
    const PADDING = 12;
    each((id, language) => {
      for (const piece of boardTemplatePieces(id)) {
        const label = `${id} (${language}) « ${'text' in piece ? piece.text : piece.title} »`;
        if (piece.kind === 'note') {
          const height = lines(piece.text, piece.width - PADDING * 2, piece.fontSize);
          expect(height * piece.fontSize * LINE_HEIGHT, label).toBeLessThanOrEqual(
            piece.height - PADDING * 2,
          );
        } else if (piece.kind === 'frame') {
          // Titre d'un cadre : une ligne, de la largeur du cadre (au-delà, des points de suspension).
          expect(piece.title.length * 16 * 0.6, label).toBeLessThanOrEqual(piece.width);
          expect(piece.title).not.toBe('');
        } else {
          // Un texte : une seule ligne dans sa largeur.
          expect(lines(piece.text, piece.width, piece.fontSize), label).toBe(1);
        }
      }
    });
  });

  it('semaine : les jours dans l’ordre de la langue, sans date, puis « À placer »', () => {
    const titles = () =>
      boardTemplate('semaineTableau')
        .filter((object) => object.kind === 'frame')
        .map((object) => object.text);
    expect(titles()).toEqual([
      'Lundi',
      'Mardi',
      'Mercredi',
      'Jeudi',
      'Vendredi',
      'Samedi',
      'Dimanche',
      'À placer',
    ]);
    setLanguage('en');
    expect(titles().slice(0, 2)).toEqual(['Monday', 'Tuesday']);
    expect(titles().at(-1)).toBe('To schedule');
    setLanguage('sr');
    expect(titles().slice(0, 2)).toEqual(['Ponedeljak', 'Utorak']);
    // Aucun chiffre : ni date ni numéro de semaine, le tableau sert d'une semaine à l'autre.
    each(() => {
      for (const object of boardTemplate('semaineTableau')) expect(object.text).not.toMatch(/\d/);
    });
  });

  it('les textes sont ceux de la langue au moment de la pose, et ne changent plus ensuite', () => {
    setLanguage('fr');
    const posed = boardTemplate('swot');
    setLanguage('en');
    expect(posed.find((object) => object.kind === 'frame')!.text).toBe('Forces');
    expect(boardTemplate('swot').find((object) => object.kind === 'frame')!.text).toBe('Strengths');
  });
});

describe('ce qu’un groupe occupe', () => {
  it('le titre d’un cadre, posé au-dessus de son bord, compte', () => {
    const [titled] = [newObject('frame', { x0: 0, y0: 0, x1: 400, y1: 300 }, { text: 'Titre' })];
    const [bare] = [newObject('frame', { x0: 0, y0: 0, x1: 400, y1: 300 })];
    expect(groupBox([bare])).toEqual({ x0: 0, y0: 0, x1: 400, y1: 300 });
    expect(groupBox([titled])!.y0).toBeLessThan(-16);
    expect(groupBox([])).toBeNull();
  });
});

describe('où se pose un modèle (freePlace)', () => {
  const box: Rect = { x0: -480, y0: -330, x1: 480, y1: 330 };
  const free = (at: Rect, obstacles: Rect[]) =>
    !obstacles.some((obstacle) => intersects(grown(at, TEMPLATE_GAP - 1), obstacle));

  it('tableau vide : au milieu de la vue, sans bouger', () => {
    expect(freePlace(box, [])).toEqual({ x: 0, y: 0 });
  });

  it('place libre à côté d’autre chose : il ne bouge pas', () => {
    const far: Rect = { x0: 600, y0: -100, x1: 900, y1: 100 };
    expect(freePlace(box, [far])).toEqual({ x: 0, y: 0 });
    // À moins de la marge, en revanche, la place est prise.
    const near: Rect = { x0: 500, y0: -100, x1: 900, y1: 100 };
    expect(freePlace(box, [near])).not.toEqual({ x: 0, y: 0 });
  });

  it('place prise : il glisse à droite, juste après ce qui le gêne', () => {
    const taken: Rect = { x0: -100, y0: -100, x1: 300, y1: 100 };
    const shift = freePlace(box, [taken]);
    expect(shift).toEqual({ x: 300 + TEMPLATE_GAP + 480, y: 0 });
    expect(free(moved(box, shift), [taken])).toBe(true);
  });

  it('tableau plein : il passe tous les obstacles de sa bande, pas ceux d’ailleurs', () => {
    const row: Rect[] = Array.from({ length: 40 }, (_, i) => ({
      x0: i * 500 - 200,
      y0: -50,
      x1: i * 500 + 200,
      y1: 50,
    }));
    // Hors de sa bande : ne compte pas, même tout près en x.
    const elsewhere: Rect = { x0: -400, y0: 2000, x1: 60000, y1: 2100 };
    const obstacles = [...row].reverse().concat(elsewhere);
    const shift = freePlace(box, obstacles);
    expect(shift.y).toBe(0);
    expect(shift.x).toBe(39 * 500 + 200 + TEMPLATE_GAP + 480);
    expect(free(moved(box, shift), obstacles)).toBe(true);
  });

  it('un trou assez large entre deux obstacles est pris', () => {
    const left: Rect = { x0: -100, y0: -50, x1: 100, y1: 50 };
    const right: Rect = { x0: 100 + 2 * TEMPLATE_GAP + 960 + 10, y0: -50, x1: 5000, y1: 50 };
    const shift = freePlace(box, [right, left]);
    expect(shift).toEqual({ x: 100 + TEMPLATE_GAP + 480, y: 0 });
    // Un trou trop étroit ne l'est pas : il passe aussi l'obstacle suivant.
    const tight: Rect = { ...right, x0: right.x0 - 20 };
    expect(freePlace(box, [tight, left]).x).toBe(5000 + TEMPLATE_GAP + 480);
  });

  it('près d’un bord du plan : ramené dedans en entier, jamais posé à moitié', () => {
    for (const [dx, dy] of [
      [PLANE_LIMIT - 100, 0],
      [-PLANE_LIMIT + 100, 0],
      [0, PLANE_LIMIT - 100],
      [PLANE_LIMIT - 5, -PLANE_LIMIT + 5],
    ]) {
      const edge = moved(box, { x: dx, y: dy });
      const place = moved(edge, freePlace(edge, []));
      expect(insidePlane(place), `${dx},${dy}`).toBe(true);
      // Ramené du strict nécessaire : il touche le bord qu'il dépassait, et ne bouge pas ailleurs.
      if (edge.x1 > PLANE_LIMIT) expect(place.x1).toBe(PLANE_LIMIT);
      else if (edge.x0 < -PLANE_LIMIT) expect(place.x0).toBe(-PLANE_LIMIT);
      else expect(place.x0).toBe(edge.x0);
      if (edge.y1 > PLANE_LIMIT) expect(place.y1).toBe(PLANE_LIMIT);
      else if (edge.y0 < -PLANE_LIMIT) expect(place.y0).toBe(-PLANE_LIMIT);
      else expect(place.y0).toBe(edge.y0);
    }
  });

  it('à droite, plus de place avant le bord : il glisse vers le bas', () => {
    const start = moved(box, { x: PLANE_LIMIT - 480, y: 0 });
    const taken: Rect = { x0: PLANE_LIMIT - 700, y0: -100, x1: PLANE_LIMIT - 300, y1: 100 };
    const shift = freePlace(start, [taken]);
    expect(shift).toEqual({ x: 0, y: 100 + TEMPLATE_GAP + 330 });
    expect(insidePlane(moved(start, shift))).toBe(true);
  });

  it('ni à droite ni en bas : il se pose à sa place, par-dessus, toujours dans le plan', () => {
    const start = moved(box, { x: PLANE_LIMIT - 480, y: PLANE_LIMIT - 330 });
    const taken: Rect = {
      x0: PLANE_LIMIT - 700,
      y0: PLANE_LIMIT - 400,
      x1: PLANE_LIMIT - 300,
      y1: PLANE_LIMIT - 200,
    };
    expect(freePlace(start, [taken])).toEqual({ x: 0, y: 0 });
  });

  it('coordonnées entières : un obstacle à une fraction d’unité ne donne pas de fraction', () => {
    const taken: Rect = { x0: -100.4, y0: -100, x1: 300.25, y1: 100 };
    const shift = freePlace(box, [taken]);
    expect(Number.isInteger(shift.x)).toBe(true);
    expect(shift.x).toBeGreaterThanOrEqual(300.25 + TEMPLATE_GAP + 480);
  });

  it('chaque modèle, visé hors du plan et la place prise ou non : tous ses objets dans le plan', () => {
    const far = PLANE_LIMIT + 5000;
    const everywhere: Rect = {
      x0: -PLANE_LIMIT,
      y0: -PLANE_LIMIT,
      x1: PLANE_LIMIT,
      y1: PLANE_LIMIT,
    };
    const corner: Rect = { ...everywhere, x0: PLANE_LIMIT - 3000, y0: PLANE_LIMIT - 3000 };
    for (const id of BOARD_TEMPLATES)
      for (const x of [-far, 0, far])
        for (const y of [-far, 0, far])
          for (const obstacles of [[], [corner], [everywhere]]) {
            const box = groupBox(boardTemplate(id, { x, y }))!;
            const shift = freePlace(box, obstacles);
            for (const object of boardTemplate(id, { x: x + shift.x, y: y + shift.y }))
              expect(insidePlane(objectBox(object)), `${id} ${x} ${y}`).toBe(true);
          }
  });
});
