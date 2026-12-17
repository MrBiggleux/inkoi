import { describe, expect, it } from 'vitest';
import { linkPath } from '@/features/diagram/edgeGeometry';
import type { DiagramEdge, DiagramNode } from '@/features/diagram/model';
import { edgePath } from '@/features/diagram/svg';
import { IDENTITY } from '@/features/ink/lasso';
import {
  connectorAnchors,
  connectorAt,
  connectorLink,
  connectorsInLoop,
  copyConnector,
  distanceToLine,
  endReach,
  facingSide,
  LABEL_CHARACTERS,
  linkPolyline,
  newConnector,
  reattachConnector,
  relabelConnector,
  restyleConnector,
  sideAnchor,
  shownLabel,
  sideNear,
  transformConnector,
  unstackedConnector,
  withPoints,
} from './connectors';
import { readConnector, readObject, type BoardConnector, type BoardObject } from './model';

// Connecteurs du tableau blanc (ADR 0023 § 3 et § 8, lot W1.4), en fonctions pures : accroches,
// tracé (celui des diagrammes), prise, dernier point connu, et l'objet JSON écrit par chaque
// commande. Chaque cas de la liste du lot a son essai ici ou dans `session.connectors.test.ts`.

const object = (raw: Record<string, unknown>): BoardObject => readObject(raw)!;
const A = object({ id: 'a', type: 'note', x: 0, y: 0, width: 200, height: 100 });
const B = object({
  id: 'b',
  type: 'shape',
  shape: 'rounded',
  x: 400,
  y: 300,
  width: 160,
  height: 80,
});
const FRAME = object({
  id: 'c',
  type: 'frame',
  x: -100,
  y: 600,
  width: 800,
  height: 400,
  title: 'Plan',
});
const UNKNOWN = object({ id: 'x', type: 'sticker', x: 900, y: 0, width: 80, height: 80, glue: 7 });
const TEXT = object({
  id: 't',
  type: 'text',
  x: 0,
  y: 400,
  width: 200,
  text: 'Haut',
  fontSize: 20,
});
const board = (...objects: BoardObject[]) => {
  const byId = new Map(objects.map((o) => [o.id, o]));
  return (id: string) => byId.get(id) ?? null;
};
const none = () => null;
const link = (raw: Record<string, unknown> = {}): BoardConnector =>
  readConnector({
    id: 'k',
    type: 'connector',
    z: 'a5',
    from: { item: 'a', point: { x: 1, y: 1 } },
    to: { item: 'b', point: { x: 2, y: 2 } },
    path: 'curve',
    arrow: 'end',
    dashed: false,
    hue: null,
    label: '',
    ...raw,
  })!;

describe('accroches', () => {
  it('au milieu d’un côté, avec la direction qui sort de l’objet', () => {
    expect(sideAnchor(A, 'right')).toEqual({ x: 200, y: 50, dx: 1, dy: 0 });
    expect(sideAnchor(A, 'top')).toEqual({ x: 100, y: 0, dx: 0, dy: -1 });
    expect(sideAnchor(A, 'bottom')).toEqual({ x: 100, y: 100, dx: 0, dy: 1 });
    expect(sideAnchor(A, 'left')).toEqual({ x: 0, y: 50, dx: -1, dy: 0 });
  });

  it('objet tourné : l’accroche tourne avec lui, autour de son centre', () => {
    // Un quart de tour : le côté droit de l'objet est maintenant en bas.
    const turned = object({ ...A.raw, rotate: 90 });
    const right = sideAnchor(turned, 'right');
    expect(right.x).toBeCloseTo(100);
    expect(right.y).toBeCloseTo(150);
    expect(right.dx).toBeCloseTo(0);
    expect(right.dy).toBeCloseTo(1);
    // Le côté qui fait face à un point se choisit dans le repère de l'objet : vers le bas de
    // l'écran, c'est son côté droit.
    expect(facingSide(turned, { x: 100, y: 900 })).toBe('right');
    expect(facingSide(A, { x: 100, y: 900 })).toBe('bottom');
    // À 45° : l'accroche est sur le bord tourné, pas sur la boîte qui l'entoure.
    const tilted = sideAnchor(object({ ...A.raw, rotate: 45 }), 'right');
    expect(tilted.x).toBeCloseTo(100 + 100 * Math.SQRT1_2);
    expect(tilted.y).toBeCloseTo(50 + 100 * Math.SQRT1_2);
  });

  it('texte haut : le côté du bas est à sa hauteur affichée, pas à une ligne', () => {
    // Le cœur ne range qu'une ligne pour un texte (26 unités ici) ; à l'écran il en fait 300.
    expect(sideAnchor(TEXT, 'bottom', 300)).toEqual({ x: 100, y: 700, dx: 0, dy: 1 });
    expect(sideAnchor(TEXT, 'right', 300)).toEqual({ x: 200, y: 550, dx: 1, dy: 0 });
    const down = link({ from: { item: 't', side: 'bottom' }, to: { item: 'c' } });
    expect(connectorAnchors(down, board(TEXT, FRAME), () => 300)!.from.y).toBe(700);
  });

  it('un bout lâché sur une accroche choisit ce côté ; ailleurs sur l’objet, aucun', () => {
    expect(sideNear(A, { x: 196, y: 54 }, 10)).toBe('right');
    expect(sideNear(A, { x: 100, y: 50 }, 10)).toBeNull();
    // Le plus proche, quand deux accroches sont à portée (objet petit à l'écran).
    expect(sideNear(A, { x: 110, y: 20 }, 200)).toBe('top');
  });
});

describe('tracé : celui des diagrammes', () => {
  // ADR 0023 § 8 : « comme `edgePath` des diagrammes ». Pour deux objets droits, le tableau
  // dessine exactement le tracé qu'un diagramme dessine entre deux formes de même boîte.
  const node = (o: BoardObject): DiagramNode =>
    ({
      id: o.id,
      shape: 'rectangle',
      x: o.x,
      y: o.y,
      width: o.width,
      height: o.height!,
      text: '',
    }) as DiagramNode;
  const places: [number, number][] = [
    [400, 300],
    [400, -20],
    [-500, 30],
    [20, 400],
    [10, -600],
    [300, 300],
  ];
  it.each(['straight', 'step', 'curve'] as const)('%s, côtés choisis ou non', (path) => {
    for (const [x, y] of places) {
      const b = object({ ...B.raw, x, y });
      for (const sides of [
        {},
        { sourceSide: 'bottom', targetSide: 'left' },
        { targetSide: 'top' },
      ]) {
        const edge = { id: 'e', source: 'a', target: 'b', path, ...sides } as DiagramEdge;
        const connector = link({
          path,
          from: { item: 'a', ...('sourceSide' in sides ? { side: sides.sourceSide } : {}) },
          to: { item: 'b', ...('targetSide' in sides ? { side: sides.targetSide } : {}) },
        });
        expect(connectorLink(connector, board(A, b), none)).toEqual(
          edgePath(edge, node(A), node(b)),
        );
      }
    }
  });

  it('la courbe : ses points de contrôle s’écartent d’un tiers de la distance, 40 au moins', () => {
    const a = { x: 0, y: 0, dx: 1, dy: 0 };
    expect(linkPath(a, { x: 300, y: 0, dx: -1, dy: 0 }, 'curve').via).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 },
      { x: 300, y: 0 },
    ]);
    expect(linkPath(a, { x: 60, y: 0, dx: 0, dy: 1 }, 'curve').via[2]).toEqual({ x: 60, y: 40 });
  });

  it('objet tourné et tracé à angles droits : la direction est ramenée à l’axe le plus proche', () => {
    const turned = object({ ...A.raw, rotate: 30 });
    const anchors = connectorAnchors(link({ path: 'step' }), board(turned, B), none)!;
    expect([anchors.from.dx, anchors.from.dy]).toEqual([1, 0]);
    // La courbe, elle, garde la direction du côté tourné.
    const curved = connectorAnchors(link(), board(turned, B), none)!;
    expect(curved.from.dx).toBeCloseTo(Math.cos(Math.PI / 6));
  });

  it('la courbe se touche sur toute sa longueur', () => {
    const shown = connectorLink(link(), board(A, B), none)!;
    const line = linkPolyline(shown, 'curve');
    expect(line[0]).toEqual({ x: shown.start.x, y: shown.start.y });
    expect(line.at(-1)).toEqual({ x: shown.end.x, y: shown.end.y });
    // Le milieu du tracé (la place de l'étiquette) est sur la ligne brisée.
    expect(distanceToLine(line, shown.mid)).toBeLessThan(0.5);
    // Un tracé à angles droits est déjà une ligne brisée.
    const stepped = linkPath(sideAnchor(A, 'right'), sideAnchor(B, 'left'), 'step');
    expect(linkPolyline(stepped, 'step')).toBe(stepped.via);
  });
});

describe('bout sans objet connu ici', () => {
  it('va à son dernier point connu ; sans point, rien ne se trace', () => {
    const far = link({ to: { item: 'loin', point: { x: 900, y: 50 } } });
    const anchors = connectorAnchors(far, board(A), none)!;
    // Le bout relié fait face au dernier point de l'autre.
    expect(anchors.from).toEqual({ x: 200, y: 50, dx: 1, dy: 0 });
    expect([anchors.to.x, anchors.to.y]).toEqual([900, 50]);
    // Sans côté enregistré, il regarde vers l'autre bout ; avec, il garde son côté.
    expect([anchors.to.dx, anchors.to.dy]).toEqual([-1, 0]);
    const sided = link({ to: { item: 'loin', side: 'top', point: { x: 900, y: 50 } } });
    expect(connectorAnchors(sided, board(A), none)!.to).toEqual({ x: 900, y: 50, dx: 0, dy: -1 });
    expect(connectorAnchors(link({ to: { item: 'loin' } }), board(A), none)).toBeNull();
  });

  it('les deux bouts disparus : il reste entre ses deux points', () => {
    const shown = connectorLink(link({ path: 'straight' }), none, none)!;
    expect(shown.d).toBe('M1,1 L2,2');
  });

  it('bout abîmé ou d’une version plus récente : lu au mieux, gardé tel quel', () => {
    const odd = link({
      from: 'abîmé',
      to: { item: 7, side: 'diagonal', point: { x: 'a' } },
      path: 'spline',
    });
    expect(odd.from).toEqual({ item: null, side: null, point: null });
    expect(odd.to).toEqual({ item: null, side: null, point: null });
    expect(odd.path).toBe('curve');
    expect(odd.raw).toMatchObject({ from: 'abîmé', path: 'spline' });
    expect(connectorLink(odd, board(A, B), none)).toBeNull();
  });
});

describe('prendre un connecteur', () => {
  const find = board(A, B);
  it('par son tracé, celui du dessus d’abord', () => {
    const under = link({ id: 'dessous', z: 'a1', path: 'straight' });
    const over = link({ id: 'dessus', z: 'a2', path: 'straight' });
    const mid = connectorLink(under, find, none)!.mid;
    // Deux connecteurs entre les mêmes objets sont permis, et se superposent : le plus haut est pris.
    expect(connectorAt([under, over], mid, 4, find, none)!.id).toBe('dessus');
    expect(connectorAt([under, over], { x: mid.x, y: mid.y + 40 }, 4, find, none)).toBeNull();
    expect(connectorAt([under], { x: mid.x, y: mid.y + 40 }, 60, find, none)!.id).toBe('dessous');
  });

  it('par une boucle qui contient le milieu de son tracé', () => {
    const k = link({ path: 'straight' });
    const mid = connectorLink(k, find, none)!.mid;
    const around = (x: number, y: number, r: number) => [
      { x: x - r, y: y - r },
      { x: x + r, y: y - r },
      { x: x + r, y: y + r },
      { x: x - r, y: y + r },
    ];
    expect(connectorsInLoop([k], around(mid.x, mid.y, 20), find, none)).toEqual(['k']);
    // Un bout dans la boucle ne suffit pas.
    expect(connectorsInLoop([k], around(200, 50, 20), find, none)).toEqual([]);
  });

  it('les zones de toucher des deux bouts ne se recouvrent jamais', () => {
    // 44 px de zone par poignée (14 px et 15 px de marge) quand il y a la place.
    expect(endReach(400)).toBe(15);
    expect(endReach(44)).toBe(15);
    // Connecteur court à l'écran : la marge se réduit, les deux zones se touchent sans se couvrir.
    for (const distance of [43, 30, 20, 14, 5, 0]) {
      const reach = endReach(distance);
      expect(reach).toBeGreaterThanOrEqual(0);
      expect(2 * (7 + reach)).toBeLessThanOrEqual(Math.max(distance, 14));
    }
  });
});

describe('dernier point connu (§ 3)', () => {
  it('suit l’accroche de chaque bout dont l’objet est connu ici', () => {
    const moved = withPoints(link(), board(A, B), none);
    // Le côté droit du post-it fait face à la forme, dont le côté gauche lui fait face.
    expect(moved.from.point).toEqual({ x: 200, y: 50 });
    expect(moved.to.point).toEqual({ x: 400, y: 340 });
    expect(moved.z).toBe('a5');
    // Déjà à jour : le même connecteur, rien à écrire.
    expect(withPoints(moved, board(A, B), none)).toBe(moved);
  });

  it('un bout dont l’objet n’est pas lu ici garde le point enregistré', () => {
    const kept = withPoints(
      link({ to: { item: 'loin', point: { x: 900, y: 40 } } }),
      board(A),
      none,
    );
    expect(kept.to.point).toEqual({ x: 900, y: 40 });
    expect(kept.from.point).toEqual({ x: 200, y: 50 });
  });

  it('les champs inconnus du connecteur, du bout et du point repartent avec lui', () => {
    const odd = link({
      futur: 1,
      path: 'spline',
      from: { item: 'a', poids: 2, point: { x: 1, y: 1, précis: true } },
    });
    const raw = withPoints(odd, board(A, B), none).raw;
    expect(raw).toMatchObject({ futur: 1, path: 'spline' });
    expect(raw.from).toEqual({ item: 'a', poids: 2, point: { x: 200, y: 50, précis: true } });
  });
});

describe('ce que chaque commande écrit', () => {
  it('connecteur neuf : courbe, flèche à l’arrivée, côté seulement s’il est choisi', () => {
    const made = newConnector({ item: 'a' }, { item: 'b', side: 'top' }, 'neuf')!;
    expect(made.raw).toEqual({
      id: 'neuf',
      type: 'connector',
      from: { item: 'a' },
      to: { item: 'b', side: 'top' },
      path: 'curve',
      arrow: 'end',
      dashed: false,
      hue: null,
      label: '',
    });
    expect(made.z).toBe('');
    // Ses points sont posés avec lui.
    expect(withPoints(made, board(A, B), none).raw.to).toEqual({
      item: 'b',
      side: 'top',
      point: { x: 480, y: 300 },
    });
  });

  it('un connecteur ne relie jamais un objet à lui-même', () => {
    expect(newConnector({ item: 'a' }, { item: 'a' })).toBeNull();
    const k = link();
    expect(reattachConnector(k, 'to', 'a', null)).toBe(k);
    expect(reattachConnector(k, 'from', 'b', 'left')).toBe(k);
  });

  it('vers un cadre ou un objet d’un type inconnu : comme vers un autre', () => {
    const k = link({ from: { item: 'c' }, to: { item: 'x' } });
    const anchors = connectorAnchors(k, board(FRAME, UNKNOWN), none)!;
    // Le cadre (centre 300, 800) et l'objet inconnu (centre 940, 40) : côté du haut, côté du bas.
    expect(anchors.from).toEqual({ x: 300, y: 600, dx: 0, dy: -1 });
    expect(anchors.to).toEqual({ x: 940, y: 80, dx: 0, dy: 1 });
  });

  it('style : seul le champ changé est écrit, et rien si rien ne change', () => {
    const k = link({ futur: 1 });
    expect(restyleConnector(k, { path: 'curve', arrow: 'end', dashed: false, hue: null })).toBe(k);
    const next = restyleConnector(k, { path: 'step', hue: 'blue' });
    expect(next.raw).toMatchObject({ path: 'step', hue: 'blue', arrow: 'end', futur: 1 });
    expect(next.z).toBe('a5');
    // Un tracé d'une version plus récente, dessiné en courbe : choisir « courbe » ne l'écrase pas.
    const newer = link({ path: 'spline' });
    expect(restyleConnector(newer, { path: 'curve' })).toBe(newer);
    expect(restyleConnector(newer, { path: 'straight' }).raw.path).toBe('straight');
  });

  it('étiquette et rattachement gardent le reste du connecteur', () => {
    const k = link({ from: { item: 'a', side: 'right', poids: 2, point: { x: 200, y: 50 } } });
    expect(relabelConnector(k, '')).toBe(k);
    expect(relabelConnector(k, 'mène à').raw).toMatchObject({ label: 'mène à', path: 'curve' });
    // Rattaché sans côté choisi : le côté d'avant part, le reste du bout reste.
    const moved = reattachConnector(k, 'from', 'c', null);
    expect(moved.raw.from).toEqual({ item: 'c', poids: 2, point: { x: 200, y: 50 } });
    expect(reattachConnector(k, 'from', 'c', 'top').raw.from).toMatchObject({
      item: 'c',
      side: 'top',
    });
    // Même objet, autre côté : c'est un changement.
    expect(reattachConnector(k, 'from', 'a', 'top').from.side).toBe('top');
    expect(reattachConnector(k, 'from', 'a', 'right')).toBe(k);
  });

  it('copie avec ses deux objets : les bouts visent les copies, pas les originaux', () => {
    const k = link({
      from: { item: 'a', point: { x: 200, y: 50 } },
      to: { item: 'b', point: { x: 400, y: 340 } },
    });
    const ids = new Map([
      ['a', 'a2'],
      ['b', 'b2'],
    ]);
    const copy = copyConnector(k, ids, { x: 20, y: 30 }, () => true, 'k2');
    expect(copy.id).toBe('k2');
    expect(copy.raw.z).toBeUndefined();
    expect(copy.raw.from).toEqual({ item: 'a2', point: { x: 220, y: 80 } });
    expect(copy.raw.to).toEqual({ item: 'b2', point: { x: 420, y: 370 } });
  });

  it('copie avec un seul de ses objets : l’autre bout reste sur l’objet d’origine', () => {
    const k = link({
      from: { item: 'a', point: { x: 200, y: 50 } },
      to: { item: 'b', point: { x: 400, y: 340 } },
    });
    const copy = copyConnector(k, new Map([['a', 'a2']]), { x: 20, y: 30 }, () => true);
    expect(copy.raw.from).toEqual({ item: 'a2', point: { x: 220, y: 80 } });
    // Il vise toujours `b`, à sa place : seul le bout copié a bougé.
    expect(copy.raw.to).toEqual({ item: 'b', point: { x: 400, y: 340 } });
  });

  it('collé dans un autre tableau : le bout sans copie suit la copie, jusqu’à son dernier point', () => {
    const k = link({
      from: { item: 'a', point: { x: 200, y: 50 } },
      to: { item: 'b', point: { x: 400, y: 340 } },
    });
    const copy = copyConnector(k, new Map([['a', 'a2']]), { x: 1000, y: 0 }, () => false);
    // L'objet visé n'existe pas là-bas : le bout garde ce qu'il visait (le cœur le dira disparu),
    // et son point a suivi la copie.
    expect(copy.raw.to).toEqual({ item: 'b', point: { x: 1400, y: 340 } });
  });

  it('une sélection déplacée n’emporte que le point d’un bout sans objet', () => {
    const k = link({
      from: { item: 'a', point: { x: 200, y: 50 } },
      to: { item: 'parti', point: { x: 400, y: 340 } },
    });
    const move = { ...IDENTITY, dx: 10, dy: -5 };
    const loose = (end: { item: string | null }) => end.item === 'parti';
    const moved = transformConnector(k, move, loose);
    expect(moved.from.point).toEqual({ x: 200, y: 50 });
    expect(moved.to.point).toEqual({ x: 410, y: 335 });
    // Deux bouts reliés : il suit ses objets, rien à écrire pour lui.
    expect(transformConnector(k, move, () => false)).toBe(k);
  });

  it('replacé dans l’empilement : il part sans sa clé, le cœur lui en donne une', () => {
    const k = unstackedConnector(link());
    expect(k.z).toBe('');
    expect(k.raw.z).toBeUndefined();
    expect(k.raw.label).toBe('');
  });
});

describe('étiquette sur le tracé', () => {
  it('trop longue, elle finit par des points de suspension, sans couper un caractère', () => {
    expect(shownLabel('mène à')).toBe('mène à');
    const long = 'une étiquette beaucoup trop longue pour tenir entre deux objets';
    const shown = shownLabel(long);
    expect(shown.endsWith('…')).toBe(true);
    expect([...shown].length).toBeLessThanOrEqual(LABEL_CHARACTERS);
    expect(long.startsWith(shown.slice(0, -1))).toBe(true);
    // Un caractère hors du plan de base (emoji) n'est pas coupé en deux.
    expect(shownLabel('🧭'.repeat(40)).slice(0, -1)).toBe('🧭'.repeat(LABEL_CHARACTERS - 1));
  });
});
