import type { JSONContent } from '@tiptap/core';
import { uid } from '@/lib/id';
import type { AiRequest } from '@/lib/ai/types';
import { mermaidToDiagram } from './mermaidImport';
import {
  addChild,
  estimateMeasure,
  layoutMindmap,
  mindTree,
  startMindmap,
  type MindTree,
} from './mindmap';
import type { DiagramContent, DiagramEdge, DiagramNode } from './model';
import { emptyDiagram, snap } from './ops';

/*
 * Diagrammes et IA (#125) : générer une carte mentale ou un flux depuis un texte, compléter un
 * diagramme, le transformer en plan ou en tâches. Les échanges avec le modèle passent par deux
 * formats texte qu'il connaît bien : une liste Markdown imbriquée (carte mentale) et un
 * flowchart Mermaid (flux), relus par les mêmes fonctions que le clavier et la conversion
 * Mermaid. Plan et tâches se déduisent du diagramme sans IA : rien ne part pour cela.
 */

export type DiagramKind = 'mindmap' | 'flow';

/** Onglets de l'assistant : générer, compléter, transformer. */
export type AiTab = 'generate' | 'complete' | 'transform';

/** Onglets offerts pour un diagramme : compléter et transformer demandent des formes. */
export function aiTabs(diagram: DiagramContent | null): AiTab[] {
  if (!diagram || !diagram.nodes.some((n) => n.text.trim())) return ['generate'];
  return diagram.mode === 'board'
    ? ['generate', 'transform']
    : ['generate', 'complete', 'transform'];
}

/** Branche d'un plan : un texte et ses sous-branches. */
export interface OutlineItem {
  text: string;
  children: OutlineItem[];
}

const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

/** Retire un bloc de code autour de la réponse (```mermaid … ```), s'il y en a un. */
export function unfence(text: string): string {
  const fenced = /```[\w-]*\n([\s\S]*?)```/.exec(text);
  return (fenced ? fenced[1] : text).trim();
}

/**
 * Liste Markdown imbriquée → branches. L'indentation fixe la profondeur ; les lignes qui ne
 * sont pas des éléments de liste (titres, phrases) sont ignorées, sauf un titre `#` en tête,
 * gardé comme sujet.
 */
export function parseOutline(markdown: string): { title: string | null; items: OutlineItem[] } {
  const lines = unfence(markdown).split('\n');
  let title: string | null = null;
  const root: OutlineItem = { text: '', children: [] };
  // Pile des niveaux ouverts : indentation et branche.
  const stack: { indent: number; item: OutlineItem }[] = [{ indent: -1, item: root }];
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (heading && title === null && !root.children.length) {
      title = clean(heading[1]);
      continue;
    }
    const match = LIST_ITEM.exec(line.replace(/\t/g, '  '));
    if (!match) continue;
    const text = clean(match[2]);
    if (!text) continue;
    const indent = match[1].length;
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    const item: OutlineItem = { text, children: [] };
    stack[stack.length - 1].item.children.push(item);
    stack.push({ indent, item });
  }
  return { title, items: root.children };
}

/** Texte d'une branche : sans gras, italique ni code Markdown. */
const clean = (text: string) =>
  text
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
    .replace(/(^|\s)[*_](.+?)[*_](?=\s|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .trim();

/**
 * Branches → carte mentale. Un seul élément de premier niveau devient le sujet central ; sinon
 * le sujet est le titre (ou `fallback`) et les éléments en sont les branches.
 */
export function outlineToMindmap(
  outline: { title: string | null; items: OutlineItem[] },
  fallback: string,
): DiagramContent | null {
  if (!outline.items.length) return null;
  const single = outline.items.length === 1 && !outline.title;
  const central = single ? outline.items[0].text : (outline.title ?? fallback);
  const branches = single ? outline.items[0].children : outline.items;
  let [diagram, root] = startMindmap(emptyDiagram(), central, 0, 0);
  const grow = (parent: string, items: OutlineItem[]) => {
    for (const item of items) {
      let id: string;
      [diagram, id] = addChild(diagram, parent, item.text);
      grow(id, item.children);
    }
  };
  grow(root, branches);
  // Mise en page approchée : l'éditeur la refait avec la police de l'appareil à l'ouverture.
  return { ...layoutMindmap(diagram, estimateMeasure), viewport: { x: 320, y: 220, zoom: 0.9 } };
}

/** Branches d'une carte mentale, depuis chaque racine. */
function treeOf(diagram: DiagramContent, tree: MindTree = mindTree(diagram)): OutlineItem[] {
  const build = (id: string): OutlineItem => ({
    text: tree.byId.get(id)?.text.replace(/\n+/g, ' ').trim() ?? '',
    children: (tree.children.get(id) ?? []).map(build),
  });
  return tree.roots.map(build);
}

/** Branches → liste Markdown imbriquée (deux espaces par niveau). */
export function outlineMarkdown(items: OutlineItem[], tasks = false, depth = 0): string {
  return items
    .flatMap((item) => [
      `${'  '.repeat(depth)}- ${tasks ? '[ ] ' : ''}${item.text}`,
      ...(item.children.length ? [outlineMarkdown(item.children, tasks, depth + 1)] : []),
    ])
    .join('\n');
}

/** Formes d'un flux dans l'ordre du parcours (sources d'abord, puis en suivant les liens). */
export function flowOrder(diagram: DiagramContent): DiagramNode[] {
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const out = new Map<string, string[]>();
  const incoming = new Map(diagram.nodes.map((n) => [n.id, 0]));
  for (const e of diagram.edges) {
    if (!byId.has(e.source) || !byId.has(e.target) || e.source === e.target) continue;
    out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }
  // Sources en premier (de haut en bas puis de gauche à droite), puis en largeur.
  const position = (a: DiagramNode, b: DiagramNode) => a.y - b.y || a.x - b.x;
  const starts = diagram.nodes.filter((n) => !incoming.get(n.id)).sort(position);
  const seen = new Set<string>();
  const order: DiagramNode[] = [];
  const queue = [...starts, ...[...diagram.nodes].sort(position)];
  while (queue.length) {
    const node = queue.shift()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    order.push(node);
    for (const next of out.get(node.id) ?? []) if (!seen.has(next)) queue.unshift(byId.get(next)!);
  }
  return order.filter((n) => n.text.trim());
}

/**
 * Diagramme → plan : une carte mentale garde son arbre ; un flux devient la liste de ses
 * étapes dans l'ordre du parcours.
 */
export function diagramOutline(diagram: DiagramContent): OutlineItem[] {
  if (diagram.mode === 'mindmap') return treeOf(diagram).filter((item) => item.text);
  return flowOrder(diagram).map((n) => ({
    text: n.text.replace(/\n+/g, ' ').trim(),
    children: [],
  }));
}

/** Tâches d'un diagramme : les feuilles d'une carte mentale, les étapes d'un flux. */
export function diagramTasks(diagram: DiagramContent): string[] {
  if (diagram.mode !== 'mindmap') return diagramOutline(diagram).map((item) => item.text);
  const leaves: string[] = [];
  const visit = (item: OutlineItem, top: boolean) => {
    if (!item.children.length && !top) leaves.push(item.text);
    item.children.forEach((child) => visit(child, false));
  };
  treeOf(diagram).forEach((item) => visit(item, true));
  return leaves.filter(Boolean);
}

const text = (value: string): JSONContent => ({ type: 'text', text: value });
const paragraph = (value: string): JSONContent => ({ type: 'paragraph', content: [text(value)] });

/** Plan → contenu de document : un titre par branche du premier niveau, des listes en dessous. */
export function outlineDocument(items: OutlineItem[]): JSONContent {
  const list = (children: OutlineItem[]): JSONContent => ({
    type: 'bulletList',
    content: children.map((child) => ({
      type: 'listItem',
      content: [paragraph(child.text), ...(child.children.length ? [list(child.children)] : [])],
    })),
  });
  // Une seule racine (carte mentale) : ses branches deviennent les titres.
  const sections = items.length === 1 && items[0].children.length ? items[0].children : items;
  const flat = sections.every((s) => !s.children.length);
  const content: JSONContent[] = flat
    ? [
        {
          type: 'orderedList',
          content: sections.map((s) => ({ type: 'listItem', content: [paragraph(s.text)] })),
        },
      ]
    : sections.flatMap((section) => [
        { type: 'heading', attrs: { level: 2 }, content: [text(section.text)] },
        ...(section.children.length ? [list(section.children)] : []),
      ]);
  return { type: 'doc', content };
}

/** Tâches → contenu de document : une liste de cases à cocher. */
export function tasksDocument(tasks: string[]): JSONContent {
  return {
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: tasks.map((task) => ({
          type: 'taskItem',
          attrs: { checked: false },
          content: [paragraph(task)],
        })),
      },
    ],
  };
}

/** Diagramme → flowchart Mermaid, avec des identifiants courts (`n1`, `n2`…) et leur table. */
export function flowMermaid(diagram: DiagramContent): { code: string; ids: Map<string, string> } {
  const ids = new Map<string, string>();
  diagram.nodes.forEach((n, i) => ids.set(n.id, `n${i + 1}`));
  const label = (value: string) => `"${value.replace(/"/g, "'").replace(/\n+/g, ' ').trim()}"`;
  const shape = (n: DiagramNode) => {
    const t = label(n.text || ' ');
    if (n.shape === 'diamond' || n.shape === 'flowDecision') return `{${t}}`;
    if (n.shape === 'ellipse' || n.shape === 'circle') return `((${t}))`;
    if (n.shape === 'flowTerminator') return `([${t}])`;
    if (n.shape === 'cylinder') return `[(${t})]`;
    if (n.shape === 'rounded') return `(${t})`;
    return `[${t}]`;
  };
  const lines = ['flowchart TB'];
  for (const n of diagram.nodes) lines.push(`  ${ids.get(n.id)}${shape(n)}`);
  for (const e of diagram.edges) {
    const a = ids.get(e.source);
    const b = ids.get(e.target);
    if (!a || !b) continue;
    const arrow = e.dashed ? '-.->' : e.arrow === 'none' ? '---' : '-->';
    lines.push(`  ${a} ${arrow}${e.label ? `|${e.label.replace(/\|/g, '/')}|` : ''} ${b}`);
  }
  return { code: lines.join('\n'), ids };
}

const SYSTEM =
  "Tu es l'assistant de diagrammes intégré à Inkoi, une application de prise de notes. Tu réponds uniquement dans le format demandé, sans phrase avant ni après, dans la langue du texte fourni.";

/** Demande de génération d'un diagramme depuis un texte. */
export function generateRequest(kind: DiagramKind, source: string): AiRequest {
  const prompt =
    kind === 'mindmap'
      ? `Construis une carte mentale du texte suivant, sous forme de liste Markdown imbriquée (tirets, deux espaces par niveau). Le premier élément est le sujet central ; dessous, 3 à 7 branches, chacune avec ses idées ; des intitulés courts (quelques mots).\n\nTexte :\n${source}`
      : `Construis un logigramme du processus décrit dans le texte suivant, en syntaxe Mermaid « flowchart TB » dans un bloc \`\`\`mermaid. Étapes courtes ; décisions en losange {…} avec des liens étiquetés |oui| et |non| ; début et fin en ([…]).\n\nTexte :\n${source}`;
  return { system: SYSTEM, prompt, maxTokens: 1500 };
}

/** Demande pour compléter un diagramme : il est envoyé dans son format texte. */
export function completeRequest(diagram: DiagramContent, hint: string): AiRequest {
  const extra = hint.trim() ? `\n\nConsigne : ${hint.trim()}` : '';
  if (diagram.mode === 'mindmap') {
    return {
      system: SYSTEM,
      prompt: `Complète la carte mentale suivante : ajoute des idées pertinentes là où elle est pauvre, sans retirer ni renommer celles qui existent. Réponds avec la carte complète, sous forme de la même liste Markdown imbriquée.${extra}\n\nCarte :\n${outlineMarkdown(treeOf(diagram))}`,
      maxTokens: 2000,
    };
  }
  return {
    system: SYSTEM,
    prompt: `Complète le logigramme Mermaid suivant : ajoute les étapes, décisions ou liens qui manquent, sans retirer ni renommer ce qui existe et en gardant les identifiants (n1, n2…). Réponds avec le flowchart complet dans un bloc \`\`\`mermaid.${extra}\n\n\`\`\`mermaid\n${flowMermaid(diagram).code}\n\`\`\``,
    maxTokens: 2000,
  };
}

/** Réponse du modèle → diagramme proposé ; `null` si elle est inutilisable. */
export function parseGenerated(
  kind: DiagramKind,
  answer: string,
  fallback: string,
): DiagramContent | null {
  if (kind === 'flow') return mermaidToDiagram(unfence(answer));
  return outlineToMindmap(parseOutline(answer), fallback);
}

/** Résultat d'une complétion : diagramme complété et nombre d'éléments ajoutés. */
export interface Completion {
  diagram: DiagramContent;
  added: number;
}

const norm = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Ajoute à une carte mentale les branches nouvelles d'une réponse : chaque élément est
 * rapproché par son texte de la branche existante au même endroit ; rien n'est retiré ni
 * renommé.
 */
function completeMindmap(diagram: DiagramContent, answer: string): Completion | null {
  const proposal = parseOutline(answer).items;
  if (!proposal.length) return null;
  const tree = mindTree(diagram);
  let next = diagram;
  let added = 0;
  const merge = (parent: string, items: OutlineItem[]) => {
    const kids = (tree.children.get(parent) ?? []).map((id) => tree.byId.get(id)!);
    for (const item of items) {
      const match = kids.find((k) => norm(k.text) === norm(item.text));
      if (match) {
        merge(match.id, item.children);
        continue;
      }
      let id: string;
      [next, id] = addChild(next, parent, item.text);
      added++;
      const addAll = (at: string, children: OutlineItem[]) => {
        for (const child of children) {
          let childId: string;
          [next, childId] = addChild(next, at, child.text);
          added++;
          addAll(childId, child.children);
        }
      };
      addAll(id, item.children);
    }
  };
  const root = tree.roots[0];
  if (!root) return null;
  // La réponse commence par le sujet central (comme la carte envoyée) ; sinon, ses éléments
  // sont des branches.
  const top = proposal.length === 1 && norm(proposal[0].text) === norm(tree.byId.get(root)!.text);
  merge(root, top ? proposal[0].children : proposal);
  return { diagram: layoutMindmap(next, estimateMeasure), added };
}

/**
 * Ajoute à un flux les formes et liens nouveaux d'une réponse Mermaid : les identifiants
 * envoyés (`n1`…) désignent les formes existantes, les autres sont nouvelles et se posent près
 * de la forme à laquelle elles se rattachent.
 */
function completeFlow(diagram: DiagramContent, answer: string): Completion | null {
  const proposal = mermaidToDiagram(unfence(answer));
  if (!proposal) return null;
  const { ids } = flowMermaid(diagram);
  const real = new Map([...ids].map(([id, short]) => [short, id]));
  const nodes = [...diagram.nodes];
  const edges = [...diagram.edges];
  const known = (id: string) => real.get(id) ?? id;
  let added = 0;
  const overlaps = (box: { x: number; y: number; width: number; height: number }) =>
    nodes.some(
      (n) =>
        box.x < n.x + n.width + 16 &&
        box.x + box.width + 16 > n.x &&
        box.y < n.y + n.height + 16 &&
        box.y + box.height + 16 > n.y,
    );
  // Nouvelles formes dans l'ordre de la proposition (les parents d'abord).
  for (const node of proposal.nodes) {
    if (real.has(node.id)) continue;
    const anchorEdge = proposal.edges.find(
      (e) => e.target === node.id && nodes.some((n) => n.id === known(e.source)),
    );
    const anchor = anchorEdge ? nodes.find((n) => n.id === known(anchorEdge.source)) : undefined;
    const box = {
      x: anchor
        ? anchor.x + (anchor.width - node.width) / 2
        : Math.max(0, ...nodes.map((n) => n.x + n.width)) + 80,
      y: anchor ? anchor.y + anchor.height + 64 : 0,
      width: node.width,
      height: node.height,
    };
    // Place libre : on glisse vers la droite tant qu'une forme gêne.
    for (let guard = 0; overlaps(box) && guard < 50; guard++) box.x += node.width + 32;
    const created: DiagramNode = { ...node, id: uid(), x: snap(box.x), y: snap(box.y) };
    real.set(node.id, created.id);
    nodes.push(created);
    added++;
  }
  const exists = (source: string, target: string) =>
    edges.some((e) => e.source === source && e.target === target);
  for (const edge of proposal.edges) {
    const source = known(edge.source);
    const target = known(edge.target);
    if (!nodes.some((n) => n.id === source) || !nodes.some((n) => n.id === target)) continue;
    if (exists(source, target)) continue;
    const { id: _id, sourceSide: _s, targetSide: _t, ...rest } = edge;
    edges.push({ ...rest, id: uid(), source, target } as DiagramEdge);
    added++;
  }
  return { diagram: { ...diagram, nodes, edges }, added };
}

/** Réponse à « compléter » → diagramme complété ; `null` si elle est inutilisable. */
export function parseCompletion(diagram: DiagramContent, answer: string): Completion | null {
  return diagram.mode === 'mindmap'
    ? completeMindmap(diagram, answer)
    : completeFlow(diagram, answer);
}
