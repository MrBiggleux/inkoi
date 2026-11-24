import { uid } from '@/lib/id';
import type { DiagramContent, DiagramEdge, DiagramHue, DiagramNode, MindmapSide } from './model';

/*
 * Cartes mentales (#120) : l'arbre se lit dans les connecteurs d'une page Diagramme en mode
 * `mindmap` (parent → enfant, l'ordre des connecteurs donne l'ordre des enfants). Opérations au
 * clavier et mise en page automatique, en fonctions pures, testées. Le format reste celui des
 * diagrammes : une carte s'ouvre aussi comme un flux ordinaire.
 */

/** Écart horizontal entre un nœud et ses enfants, vertical entre deux frères (pixels du canevas). */
export const GAP_X = 56;
export const GAP_Y = 14;

/** Teintes données à tour de rôle aux branches du premier niveau. */
export const BRANCH_HUES: readonly DiagramHue[] = [
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'yellow',
  'red',
  'brown',
];

export interface MindTree {
  /** Racines, dans l'ordre des nœuds : la première est le sujet central. */
  roots: string[];
  parent: Map<string, string>;
  /** Enfants dans l'ordre des connecteurs. */
  children: Map<string, string[]>;
  /** Connecteur qui relie chaque nœud à son parent. */
  edgeOf: Map<string, string>;
  /** Nœuds par identifiant. */
  byId: Map<string, DiagramNode>;
}

/**
 * Arbre d'une carte. Un connecteur ne compte que s'il donne un premier parent à sa cible sans
 * former de boucle ; les autres (liens transverses, carte importée) restent tracés tels quels.
 */
export function mindTree(diagram: DiagramContent): MindTree {
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const edgeOf = new Map<string, string>();
  const isAncestor = (candidate: string, of: string) => {
    for (let at: string | undefined = of; at !== undefined; at = parent.get(at))
      if (at === candidate) return true;
    return false;
  };
  for (const e of diagram.edges) {
    if (!byId.has(e.source) || !byId.has(e.target) || parent.has(e.target)) continue;
    if (isAncestor(e.target, e.source)) continue;
    parent.set(e.target, e.source);
    edgeOf.set(e.target, e.id);
    const list = children.get(e.source);
    if (list) list.push(e.target);
    else children.set(e.source, [e.target]);
  }
  const roots = diagram.nodes.filter((n) => !parent.has(n.id)).map((n) => n.id);
  return { roots, parent, children, edgeOf, byId };
}

/** Profondeur d'un nœud (0 pour une racine). */
export function depthOf(tree: MindTree, id: string): number {
  let depth = 0;
  for (let at = tree.parent.get(id); at !== undefined; at = tree.parent.get(at)) depth++;
  return depth;
}

/** Racine de l'arbre d'un nœud. */
export function rootOf(tree: MindTree, id: string): string {
  let at = id;
  for (let up = tree.parent.get(at); up !== undefined; up = tree.parent.get(at)) at = up;
  return at;
}

/** Branche du premier niveau qui porte un nœud (lui-même s'il en est une), `null` pour une racine. */
function branchOf(tree: MindTree, id: string): string | null {
  if (!tree.parent.has(id)) return null;
  let at = id;
  while (tree.parent.has(tree.parent.get(at)!)) at = tree.parent.get(at)!;
  return at;
}

/** Côté de la racine où se trouve un nœud ; une racine est « à droite » (ses enfants partent des deux côtés). */
export function sideOf(tree: MindTree, id: string, sides = branchSides(tree)): MindmapSide {
  const branch = branchOf(tree, id);
  return branch ? (sides.get(branch) ?? 'right') : 'right';
}

/** Profondeur de chaque nœud, en un seul parcours. */
export function depths(tree: MindTree): Map<string, number> {
  const depth = new Map<string, number>();
  const stack: [string, number][] = tree.roots.map((id) => [id, 0]);
  while (stack.length) {
    const [id, d] = stack.pop()!;
    depth.set(id, d);
    for (const child of tree.children.get(id) ?? []) stack.push([child, d + 1]);
  }
  return depth;
}

/** Nœuds cachés : descendants d'un nœud replié. */
export function hiddenNodes(tree: MindTree): Set<string> {
  const hidden = new Set<string>();
  const hide = (id: string) => {
    for (const child of tree.children.get(id) ?? []) {
      hidden.add(child);
      hide(child);
    }
  };
  for (const [id, node] of tree.byId) if (node.collapsed && !hidden.has(id)) hide(id);
  return hidden;
}

/** Nombre de descendants d'un nœud (affiché sur un nœud replié). */
export function descendantCount(tree: MindTree, id: string): number {
  let count = 0;
  const stack = [...(tree.children.get(id) ?? [])];
  while (stack.length) {
    const at = stack.pop()!;
    count++;
    stack.push(...(tree.children.get(at) ?? []));
  }
  return count;
}

/**
 * Côté de chaque branche du premier niveau. Un côté enregistré est gardé ; les autres sont
 * répartis pour équilibrer les deux moitiés (nombre de nœuds visibles).
 */
export function branchSides(tree: MindTree): Map<string, MindmapSide> {
  const sides = new Map<string, MindmapSide>();
  for (const root of tree.roots) {
    const weight = { left: 0, right: 0 };
    const pending: string[] = [];
    for (const child of tree.children.get(root) ?? []) {
      const side = tree.byId.get(child)?.side;
      if (side) {
        sides.set(child, side);
        weight[side] += 1 + descendantCount(tree, child);
      } else pending.push(child);
    }
    for (const child of pending) {
      const side: MindmapSide = weight.right <= weight.left ? 'right' : 'left';
      sides.set(child, side);
      weight[side] += 1 + descendantCount(tree, child);
    }
  }
  return sides;
}

/** Mesure d'un texte : taille de la boîte d'un nœud, selon sa profondeur. */
export type Measure = (node: DiagramNode, depth: number) => { width: number; height: number };

/** Taille du texte d'un nœud : celle choisie, sinon plus grande près du centre (voir diagram.css). */
export const mindFontSize = (node: DiagramNode, depth: number) =>
  node.style?.fontSize ?? (depth === 0 ? 18 : depth === 1 ? 15 : 14);

/** Mesure approchée (tests, sans police) : un peu plus d'une demi-taille de texte par signe. */
export const estimateMeasure: Measure = (node, depth) => {
  const fontSize = mindFontSize(node, depth);
  return boxFor(node.text, fontSize, depth, (line) => line.length * fontSize * 0.55);
};

/** Boîte d'un nœud pour un texte, avec une fonction qui mesure une ligne en pixels. */
export function boxFor(
  text: string,
  fontSize: number,
  depth: number,
  lineWidth: (line: string) => number,
): { width: number; height: number } {
  const padX = depth === 0 ? 28 : 18;
  const padY = depth === 0 ? 16 : 10;
  const max = depth === 0 ? 280 : 240;
  const min = depth === 0 ? 120 : 64;
  const lines = (text || ' ').split('\n');
  let rows = 0;
  let widest = 0;
  for (const line of lines) {
    const w = lineWidth(line);
    rows += Math.max(1, Math.ceil(w / (max - padX * 2)));
    widest = Math.max(widest, w);
  }
  const lineHeight = Math.round(fontSize * 1.3);
  return {
    width: Math.round(Math.min(max, Math.max(min, widest + padX * 2 + 2))),
    height: Math.round(rows * lineHeight + padY * 2),
  };
}

/**
 * Mise en page automatique : chaque racine reste où elle est ; ses branches partent à droite et
 * à gauche, chaque sous-arbre empilé et centré sur son parent. Parcours en O(n) ; un nœud dont la
 * place et la taille ne changent pas garde le même objet (les formes en `memo` ne se redessinent
 * pas), et un diagramme inchangé est renvoyé tel quel.
 */
export function layoutMindmap(diagram: DiagramContent, measure: Measure): DiagramContent {
  const tree = mindTree(diagram);
  const hidden = hiddenNodes(tree);
  const sides = branchSides(tree);
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>();
  const size = new Map<string, { width: number; height: number }>();
  const visibleChildren = (id: string) =>
    tree.byId.get(id)?.collapsed ? [] : (tree.children.get(id) ?? []);

  // Tailles, puis hauteur de chaque sous-arbre (après les enfants).
  const span = new Map<string, number>();
  const measureTree = (id: string, depth: number): number => {
    const box = measure(tree.byId.get(id)!, depth);
    size.set(id, box);
    const kids = visibleChildren(id);
    let total = 0;
    kids.forEach((kid, i) => (total += measureTree(kid, depth + 1) + (i ? GAP_Y : 0)));
    const height = Math.max(box.height, total);
    span.set(id, height);
    return height;
  };
  const place = (ids: string[], parentId: string, side: MindmapSide) => {
    if (!ids.length) return;
    const parentBox = boxes.get(parentId)!;
    const centre = parentBox.y + parentBox.height / 2;
    const total = ids.reduce((sum, id, i) => sum + span.get(id)! + (i ? GAP_Y : 0), 0);
    let top = centre - total / 2;
    for (const id of ids) {
      const { width, height } = size.get(id)!;
      const room = span.get(id)!;
      const x =
        side === 'right' ? parentBox.x + parentBox.width + GAP_X : parentBox.x - GAP_X - width;
      boxes.set(id, { x, y: Math.round(top + room / 2 - height / 2), width, height });
      place(visibleChildren(id), id, side);
      top += room + GAP_Y;
    }
  };

  for (const root of tree.roots) {
    const node = tree.byId.get(root)!;
    const kids = visibleChildren(root);
    measureTree(root, 0);
    const { width, height } = size.get(root)!;
    // La racine garde son centre : la carte ne glisse pas quand le texte du sujet change.
    const x = Math.round(node.x + node.width / 2 - width / 2);
    const y = Math.round(node.y + node.height / 2 - height / 2);
    boxes.set(root, { x, y, width, height });
    place(
      kids.filter((k) => sides.get(k) !== 'left'),
      root,
      'right',
    );
    place(
      kids.filter((k) => sides.get(k) === 'left'),
      root,
      'left',
    );
  }

  let changed = false;
  const nodes = diagram.nodes.map((n) => {
    const box = hidden.has(n.id) ? undefined : boxes.get(n.id);
    if (
      !box ||
      (box.x === n.x && box.y === n.y && box.width === n.width && box.height === n.height)
    )
      return n;
    changed = true;
    return { ...n, ...box };
  });
  // Connecteurs de l'arbre : du côté de l'enfant, courbes et sans flèche.
  const edges = diagram.edges.map((e) => {
    if (tree.edgeOf.get(e.target) !== e.id) return e;
    const side = sideOf(tree, e.target, sides);
    const sourceSide = side === 'right' ? 'right' : 'left';
    const targetSide = side === 'right' ? 'left' : 'right';
    if (e.sourceSide === sourceSide && e.targetSide === targetSide) return e;
    changed = true;
    return { ...e, sourceSide, targetSide } as DiagramEdge;
  });
  return changed ? { ...diagram, nodes, edges } : diagram;
}

/** Nouveau nœud de carte (taille provisoire, calculée par la mise en page). */
function topic(text: string, x = 0, y = 0, extra: Partial<DiagramNode> = {}): DiagramNode {
  return { id: uid(), shape: 'rounded', x, y, width: 120, height: 40, text, ...extra };
}

const branchEdge = (source: string, target: string): DiagramEdge => ({
  id: uid(),
  source,
  target,
  path: 'curve',
  arrow: 'none',
});

/** Teinte de la branche suivante : celle qui sert le moins parmi les branches de la racine. */
function nextHue(tree: MindTree, root: string): DiagramHue {
  const used = new Map<DiagramHue, number>(BRANCH_HUES.map((h) => [h, 0]));
  for (const id of tree.children.get(root) ?? []) {
    const hue = tree.byId.get(id)?.style?.hue;
    if (hue && used.has(hue)) used.set(hue, used.get(hue)! + 1);
  }
  let best = BRANCH_HUES[0];
  for (const hue of BRANCH_HUES) if (used.get(hue)! < used.get(best)!) best = hue;
  return best;
}

/** Style d'un nouveau nœud sous `parent` : une branche reçoit sa teinte, un descendant hérite. */
function styleFor(tree: MindTree, parent: string) {
  if (!tree.parent.has(parent)) return { hue: nextHue(tree, parent) };
  const hue = tree.byId.get(parent)?.style?.hue;
  return hue ? { hue } : undefined;
}

/** Carte vide : le sujet central, centré sur `(cx, cy)`. */
export function startMindmap(
  diagram: DiagramContent,
  text: string,
  cx: number,
  cy: number,
): [DiagramContent, string] {
  const root = topic(text, cx - 80, cy - 28, { width: 160, height: 56 });
  root.style = { bold: true };
  return [{ ...diagram, mode: 'mindmap', nodes: [...diagram.nodes, root] }, root.id];
}

/**
 * Ajoute un enfant à la fin des enfants de `parent` ; une branche du premier niveau va du côté
 * le moins chargé, et le nœud replié se déplie pour la montrer.
 */
export function addChild(
  diagram: DiagramContent,
  parent: string,
  text: string,
): [DiagramContent, string] {
  const tree = mindTree(diagram);
  const owner = tree.byId.get(parent);
  if (!owner) return [diagram, parent];
  const extra: Partial<DiagramNode> = {};
  const style = styleFor(tree, parent);
  if (style) extra.style = style;
  if (!tree.parent.has(parent)) {
    const sides = branchSides(tree);
    const weight = { left: 0, right: 0 };
    for (const kid of tree.children.get(parent) ?? [])
      weight[sides.get(kid) ?? 'right'] += 1 + descendantCount(tree, kid);
    extra.side = weight.right <= weight.left ? 'right' : 'left';
  }
  const node = topic(text, owner.x, owner.y, extra);
  // Le nouvel enfant suit le dernier connecteur de ses frères (ordre des enfants).
  const siblings = tree.children.get(parent) ?? [];
  const last = siblings.length ? tree.edgeOf.get(siblings[siblings.length - 1])! : null;
  const edges = [...diagram.edges];
  const at = last ? edges.findIndex((e) => e.id === last) + 1 : edges.length;
  edges.splice(at, 0, branchEdge(parent, node.id));
  const nodes = diagram.nodes.map((n) => (n.id === parent && n.collapsed ? unfold(n) : n));
  return [{ ...diagram, nodes: [...nodes, node], edges }, node.id];
}

const unfold = (n: DiagramNode): DiagramNode => {
  const { collapsed: _collapsed, ...rest } = n;
  return rest;
};

/** Ajoute un frère juste après `id` (même côté). Sur une racine : un enfant. */
export function addSibling(
  diagram: DiagramContent,
  id: string,
  text: string,
): [DiagramContent, string] {
  const tree = mindTree(diagram);
  const parent = tree.parent.get(id);
  if (parent === undefined) return addChild(diagram, id, text);
  const extra: Partial<DiagramNode> = {};
  const style = styleFor(tree, parent);
  if (style) extra.style = style;
  if (!tree.parent.has(parent)) extra.side = sideOf(tree, id);
  const owner = tree.byId.get(id)!;
  const node = topic(text, owner.x, owner.y, extra);
  const edges = [...diagram.edges];
  edges.splice(
    edges.findIndex((e) => e.id === tree.edgeOf.get(id)) + 1,
    0,
    branchEdge(parent, node.id),
  );
  return [{ ...diagram, nodes: [...diagram.nodes, node], edges }, node.id];
}

/** Replie ou déplie un nœud qui a des enfants. */
export function toggleFold(diagram: DiagramContent, id: string): DiagramContent {
  const tree = mindTree(diagram);
  if (!tree.children.get(id)?.length) return diagram;
  return {
    ...diagram,
    nodes: diagram.nodes.map((n) =>
      n.id !== id ? n : n.collapsed ? unfold(n) : { ...n, collapsed: true },
    ),
  };
}

/** Supprime un nœud et tout son sous-arbre ; renvoie aussi le nœud à sélectionner ensuite. */
export function removeSubtree(
  diagram: DiagramContent,
  id: string,
): [DiagramContent, string | null] {
  const tree = mindTree(diagram);
  if (!tree.byId.has(id)) return [diagram, null];
  const gone = new Set([id]);
  const stack = [...(tree.children.get(id) ?? [])];
  while (stack.length) {
    const at = stack.pop()!;
    gone.add(at);
    stack.push(...(tree.children.get(at) ?? []));
  }
  const parent = tree.parent.get(id) ?? null;
  const siblings = parent ? tree.children.get(parent)! : [];
  const index = siblings.indexOf(id);
  const next = siblings[index + 1] ?? siblings[index - 1] ?? parent;
  return [
    {
      ...diagram,
      nodes: diagram.nodes.filter((n) => !gone.has(n.id)),
      edges: diagram.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)),
    },
    next,
  ];
}

/** Déplace le connecteur de `id` à la position voulue parmi ceux de ses frères. */
function reattach(
  diagram: DiagramContent,
  tree: MindTree,
  id: string,
  parent: string,
  /** Frère après lequel se placer ; `null` : en tête des enfants de `parent`. */
  after: string | null,
  patch: Partial<DiagramNode> = {},
): DiagramContent {
  const edgeId = tree.edgeOf.get(id)!;
  const edge = diagram.edges.find((e) => e.id === edgeId)!;
  const edges = diagram.edges.filter((e) => e.id !== edgeId);
  const moved = { ...edge, source: parent };
  let at: number;
  if (after !== null) at = edges.findIndex((e) => e.id === tree.edgeOf.get(after)) + 1;
  else {
    const first = (tree.children.get(parent) ?? []).find((c) => c !== id);
    at = first ? edges.findIndex((e) => e.id === tree.edgeOf.get(first)) : edges.length;
  }
  edges.splice(at, 0, moved);
  const nodes = diagram.nodes.map((n) => {
    if (n.id === parent && n.collapsed) return unfold(n);
    if (n.id !== id) return n;
    const next = { ...n, ...patch };
    // Seule une branche du premier niveau garde un côté.
    if (tree.parent.has(parent)) delete next.side;
    return next;
  });
  return { ...diagram, nodes, edges };
}

/** Frères d'un nœud du même côté (premier niveau : la moitié où il se trouve). */
export function siblingsOf(tree: MindTree, id: string): string[] {
  const parent = tree.parent.get(id);
  if (parent === undefined) return [id];
  const all = tree.children.get(parent) ?? [];
  if (tree.parent.has(parent)) return all;
  const sides = branchSides(tree);
  const side = sides.get(id);
  return all.filter((c) => sides.get(c) === side);
}

/** Remonte ou descend un nœud parmi ses frères (Alt+↑ / Alt+↓). */
export function reorder(diagram: DiagramContent, id: string, delta: -1 | 1): DiagramContent {
  const tree = mindTree(diagram);
  const parent = tree.parent.get(id);
  if (parent === undefined) return diagram;
  const same = siblingsOf(tree, id);
  const index = same.indexOf(id);
  const swap = same[index + delta];
  if (swap === undefined) return diagram;
  const all = tree.children.get(parent)!;
  // Place dans la liste complète : après `swap` en descendant, avant lui en montant.
  const target = all.indexOf(swap);
  const after =
    delta === 1
      ? swap
      : (all
          .slice(0, target)
          .filter((c) => c !== id)
          .pop() ?? null);
  return reattach(diagram, tree, id, parent, after);
}

/**
 * Remonte un nœud d'un niveau (Maj+Tab) : il devient le frère de son parent, juste après lui.
 * Une branche du premier niveau reste en place (la racine n'a pas de frère).
 */
export function outdent(diagram: DiagramContent, id: string): DiagramContent {
  const tree = mindTree(diagram);
  const parent = tree.parent.get(id);
  if (parent === undefined) return diagram;
  const grand = tree.parent.get(parent);
  if (grand === undefined) return diagram;
  const patch: Partial<DiagramNode> = {};
  // Devenu branche du premier niveau : il garde le côté de son ancienne branche.
  if (!tree.parent.has(grand)) patch.side = sideOf(tree, id);
  return reattach(diagram, tree, id, grand, parent, patch);
}

/** Descend un nœud d'un niveau : il devient le dernier enfant de son frère précédent. */
export function indent(diagram: DiagramContent, id: string): DiagramContent {
  const tree = mindTree(diagram);
  const same = siblingsOf(tree, id);
  const index = same.indexOf(id);
  const host = same[index - 1] ?? same[index + 1];
  if (host === undefined || host === id) return diagram;
  const kids = tree.children.get(host) ?? [];
  return reattach(diagram, tree, id, host, kids.length ? kids[kids.length - 1] : null);
}

/** Change de côté une branche du premier niveau (Alt+← / Alt+→ sur une branche). */
export function setSide(diagram: DiagramContent, id: string, side: MindmapSide): DiagramContent {
  const tree = mindTree(diagram);
  const parent = tree.parent.get(id);
  if (parent === undefined || tree.parent.has(parent)) return diagram;
  if (sideOf(tree, id) === side && tree.byId.get(id)?.side === side) return diagram;
  return { ...diagram, nodes: diagram.nodes.map((n) => (n.id === id ? { ...n, side } : n)) };
}

/**
 * Alt+← / Alt+→ : une branche du premier niveau change de côté ; plus loin, vers la racine le
 * nœud remonte d'un niveau, à l'opposé il descend sous son frère précédent.
 */
export function moveHorizontally(
  diagram: DiagramContent,
  id: string,
  direction: MindmapSide,
): DiagramContent {
  const tree = mindTree(diagram);
  const parent = tree.parent.get(id);
  if (parent === undefined) return diagram;
  if (!tree.parent.has(parent)) return setSide(diagram, id, direction);
  return direction === sideOf(tree, id) ? indent(diagram, id) : outdent(diagram, id);
}

/**
 * Navigation aux flèches : vers l'extérieur, le premier enfant visible ; vers la racine, le
 * parent ; en haut et en bas, le frère voisin du même côté.
 */
export function neighbour(
  diagram: DiagramContent,
  id: string,
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown',
): string | null {
  const tree = mindTree(diagram);
  if (!tree.byId.has(id)) return null;
  const sides = branchSides(tree);
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const same = siblingsOf(tree, id);
    return same[same.indexOf(id) + (key === 'ArrowUp' ? -1 : 1)] ?? null;
  }
  const direction: MindmapSide = key === 'ArrowRight' ? 'right' : 'left';
  const kids = tree.byId.get(id)!.collapsed ? [] : (tree.children.get(id) ?? []);
  if (!tree.parent.has(id))
    return kids.find((k) => (sides.get(k) ?? 'right') === direction) ?? null;
  if (sideOf(tree, id, sides) === direction) return kids[0] ?? null;
  return tree.parent.get(id) ?? null;
}
