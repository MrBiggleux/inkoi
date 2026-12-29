/**
 * Références de bloc (#21) : un bloc cité porte un identifiant stable, `blockId`, posé à la
 * première citation (comme le `^id` d'Obsidian) ; le bloc « Citation de bloc » ou « Bloc
 * synchronisé » d'une autre page le désigne par `pageId` + `blockId`.
 *
 * Fonctions pures sur le JSON d'un document : elles servent aussi bien à la page ouverte qu'à
 * une page lue par le moteur, et sont testées (`blockRefs.test.ts`).
 */

/** Nœud JSON d'un document (ProseMirror). */
export interface DocNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

/** Blocs qui se citent seuls. Les listes se citent élément par élément. */
export const CITABLE = [
  'paragraph',
  'heading',
  'blockquote',
  'details',
  'codeBlock',
  'callout',
  'image',
  'table',
  'listItem',
  'taskItem',
  'bulletEntry',
  'mermaid',
  'diagram',
  'drawing',
] as const;

const CITABLE_SET = new Set<string>(CITABLE);
const LISTS = new Set(['bulletList', 'orderedList', 'taskList', 'bulletLog']);
/** Conteneurs de mise en page traversés pour trouver des blocs (colonnes). */
const LAYOUT = new Set(['columns', 'column']);

/** Un bloc proposé à la citation. */
export interface CitableBlock {
  /** Chemin d'index depuis la racine du document. */
  path: number[];
  type: string;
  blockId: string | null;
  /** Texte du bloc, raccourci (aperçu du choix). */
  text: string;
  /** Profondeur dans les listes (retrait de l'aperçu). */
  depth: number;
}

/** Texte brut d'un nœud (sans ses sous-listes pour un élément de liste). */
export function nodeText(node: DocNode, skipLists = false): string {
  if (typeof node.text === 'string') return node.text;
  return (node.content ?? [])
    .filter((child) => !(skipLists && child.type && LISTS.has(child.type)))
    .map((child) => nodeText(child))
    .join(node.type === 'paragraph' || node.type === 'heading' ? '' : ' ');
}

const PREVIEW = 140;
const shorten = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW ? `${flat.slice(0, PREVIEW - 1)}…` : flat;
};

/**
 * Blocs citables d'un document, dans l'ordre de lecture : les blocs de premier niveau (et ceux
 * des colonnes), et chaque élément d'une liste, sous-éléments compris. Les paragraphes vides ne
 * sont pas proposés.
 */
export function citableBlocks(doc: unknown): CitableBlock[] {
  const found: CitableBlock[] = [];
  const visit = (nodes: DocNode[] | undefined, path: number[], depth: number) => {
    (nodes ?? []).forEach((node, i) => {
      const here = [...path, i];
      const type = node.type ?? '';
      if (LISTS.has(type) || LAYOUT.has(type)) {
        visit(node.content, here, depth);
        return;
      }
      if (!CITABLE_SET.has(type)) return;
      const isItem = type === 'listItem' || type === 'taskItem' || type === 'bulletEntry';
      const text = shorten(nodeText(node, isItem));
      const blockId = typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null;
      if (text || !['paragraph', 'heading'].includes(type))
        found.push({ path: here, type, blockId, text, depth });
      // Sous-listes d'un élément : leurs éléments se citent aussi.
      if (isItem)
        (node.content ?? []).forEach((child, j) => {
          if (child.type && LISTS.has(child.type)) visit(child.content, [...here, j], depth + 1);
        });
    });
  };
  visit((doc as DocNode | null)?.content, [], 0);
  return found;
}

/** Tous les identifiants de bloc d'un document. */
export function blockIds(doc: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: DocNode) => {
    if (typeof node.attrs?.blockId === 'string') ids.add(node.attrs.blockId);
    node.content?.forEach(visit);
  };
  if (doc && typeof doc === 'object') visit(doc as DocNode);
  return ids;
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Nouvel identifiant de six signes, absent de `taken`. */
export function newBlockId(taken: Set<string>, random: () => number = Math.random): string {
  for (;;) {
    let id = '';
    for (let i = 0; i < 6; i++) id += ALPHABET[Math.floor(random() * ALPHABET.length)];
    if (!taken.has(id)) return id;
  }
}

/**
 * Identifiant du bloc au chemin `path`, posé s'il manque. Le document n'est pas modifié : une
 * copie est rendue (`content`) seulement si l'identifiant vient d'être créé (`changed`).
 */
export function ensureBlockId(
  doc: unknown,
  path: number[],
  random?: () => number,
): { content: unknown; blockId: string; changed: boolean } | null {
  const root = doc as DocNode;
  let node: DocNode | undefined = root;
  for (const i of path) node = node?.content?.[i];
  if (!node || !CITABLE_SET.has(node.type ?? '')) return null;
  if (typeof node.attrs?.blockId === 'string')
    return { content: doc, blockId: node.attrs.blockId, changed: false };
  const blockId = newBlockId(blockIds(doc), random);
  const rewrite = (current: DocNode, rest: number[]): DocNode => {
    if (rest.length === 0) return { ...current, attrs: { ...current.attrs, blockId } };
    const [i, ...tail] = rest;
    const content = [...(current.content ?? [])];
    content[i] = rewrite(content[i], tail);
    return { ...current, content };
  };
  return { content: rewrite(root, path), blockId, changed: true };
}

/** Le bloc d'identifiant `blockId`, où qu'il soit dans le document ; `null` s'il n'y est plus. */
export function findBlock(doc: unknown, blockId: string): DocNode | null {
  const visit = (node: DocNode): DocNode | null => {
    if (node.attrs?.blockId === blockId) return node;
    for (const child of node.content ?? []) {
      const found = visit(child);
      if (found) return found;
    }
    return null;
  };
  return doc && typeof doc === 'object' ? visit(doc as DocNode) : null;
}

/**
 * Le bloc cité, prêt à être affiché ou exporté seul : un élément de liste devient une liste d'un
 * élément (une citation de « - acheter du pain » reste une puce). Les blocs `blockRef` qu'il
 * contiendrait sont retirés (pas de citation en cascade ni de boucle).
 */
export function citedFragment(block: DocNode): DocNode[] {
  const clean = (node: DocNode): DocNode => {
    const { blockId: _id, ...attrs } = node.attrs ?? {};
    return {
      ...node,
      ...(node.attrs ? { attrs } : {}),
      ...(node.content
        ? { content: node.content.filter((c) => c.type !== 'blockRef').map(clean) }
        : {}),
    };
  };
  const node = clean(block);
  if (block.type === 'listItem') return [{ type: 'bulletList', content: [node] }];
  if (block.type === 'taskItem') return [{ type: 'taskList', content: [node] }];
  if (block.type === 'bulletEntry') return [{ type: 'bulletLog', content: [node] }];
  return [node];
}

/** Pourquoi une citation n'a pas de bloc à montrer. */
export type BlockRefIssue = 'page' | 'block' | 'locked';

/** Page source d'une citation : son titre et son contenu, `'locked'` (jamais lue), ou absente. */
export type CitedSource = { title: string; content: unknown } | 'locked' | null;

/**
 * Document dont chaque citation est remplacée par le bloc cité : suivi de sa source en citation
 * (`quote`), tel quel s'il est synchronisé. Chaque page source n'est demandée qu'une fois.
 * `missing` donne ce qui remplace une citation sans bloc ; rien par défaut. Une citation dont la
 * page ou le bloc n'est pas encore choisi ne laisse rien.
 *
 * Le livre exporté suit les mêmes règles dans le cœur (`inkoi_book::quotes`) : les cas partagés
 * sont dans `crates/inkoi-book/tests/fixtures/block_ref_cases.json`.
 */
export async function resolveBlockRefs(
  doc: DocNode,
  source: (pageId: string) => Promise<CitedSource>,
  untitled: string,
  missing: (issue: BlockRefIssue, title: string) => DocNode[] = () => [],
): Promise<DocNode> {
  const sources = new Map<string, Promise<CitedSource>>();
  const resolve = async (node: DocNode): Promise<DocNode[]> => {
    const { pageId, blockId, mode } = node.attrs ?? {};
    if (typeof pageId !== 'string' || typeof blockId !== 'string') return [];
    let pending = sources.get(pageId);
    if (!pending) sources.set(pageId, (pending = source(pageId)));
    const page = await pending;
    if (page === 'locked') return missing('locked', '');
    if (!page) return missing('page', '');
    const block = findBlock(page.content, blockId);
    if (!block) return missing('block', page.title);
    const fragment = citedFragment(block);
    if (mode === 'synced') return fragment;
    const from = `— ${page.title || untitled}`;
    return [
      {
        type: 'blockquote',
        content: [
          ...fragment,
          {
            type: 'paragraph',
            content: [{ type: 'text', text: from, marks: [{ type: 'italic' }] }],
          },
        ],
      },
    ];
  };
  const visit = async (node: DocNode): Promise<DocNode> => {
    if (!node.content) return node;
    const content: DocNode[] = [];
    for (const child of node.content)
      content.push(...(child.type === 'blockRef' ? await resolve(child) : [await visit(child)]));
    return { ...node, content };
  };
  return visit(doc);
}
