import type { PageSummary } from '@/lib/types';

/**
 * Bloc « Sommaire des pages » (E1.2) : logique pure, testée. Le bloc ne garde que sa racine et
 * sa profondeur ; les titres viennent toujours de l'arbre des pages, jamais recopiés dans le
 * document (ils suivent les renommages, les déplacements et les suppressions).
 */

export const PAGE_TREE = 'pageTree';

/** Racine : la page du bloc, tout l'espace, ou une page choisie (son identifiant). */
export type PageTreeRoot = 'self' | 'all' | (string & {});

/** Profondeur affichée : 1 à 3 niveaux, ou 0 pour tous. */
export const PAGE_TREE_DEPTHS = [1, 2, 3, 0] as const;
export type PageTreeDepth = (typeof PAGE_TREE_DEPTHS)[number];

export interface PageTreeAttrs {
  root: PageTreeRoot;
  depth: PageTreeDepth;
}

export function readPageTree(attrs: Record<string, unknown> | null | undefined): PageTreeAttrs {
  const root = typeof attrs?.root === 'string' && attrs.root ? attrs.root : 'self';
  const depth = PAGE_TREE_DEPTHS.includes(attrs?.depth as PageTreeDepth)
    ? (attrs?.depth as PageTreeDepth)
    : 2;
  return { root, depth };
}

export interface PageTreeItem {
  page: PageSummary;
  /** Sous-pages affichées (vide au-delà de la profondeur choisie). */
  children: PageTreeItem[];
  /** La page a des sous-pages, même au-delà de la profondeur choisie. */
  hasChildren: boolean;
}

/** Sous-pages de chaque page, dans l'ordre de l'arbre. Un seul parcours (ADR 0007). */
function childrenOf(pages: readonly PageSummary[]): Map<string | null, PageSummary[]> {
  const map = new Map<string | null, PageSummary[]>();
  for (const page of pages) {
    const siblings = map.get(page.parentId);
    if (siblings) siblings.push(page);
    else map.set(page.parentId, [page]);
  }
  for (const siblings of map.values()) siblings.sort((a, b) => a.position - b.position);
  return map;
}

/** Identifiant de la page racine (`null` : tout l'espace), ou `undefined` si elle n'existe plus. */
export function rootIdOf(
  root: PageTreeRoot,
  pageId: string | null,
  pages: readonly PageSummary[],
): string | null | undefined {
  if (root === 'all') return null;
  const id = root === 'self' ? pageId : root;
  return id && pages.some((p) => p.id === id) ? id : undefined;
}

/** Branche de l'arbre sous `rootId`, limitée à `depth` niveaux (0 : tous). */
export function pageTreeOf(
  pages: readonly PageSummary[],
  rootId: string | null,
  depth: PageTreeDepth,
): PageTreeItem[] {
  const children = childrenOf(pages);
  // Garde contre un cycle (base abîmée) : une page n'est jamais montrée deux fois.
  const seen = new Set<string>();
  const build = (parentId: string | null, level: number): PageTreeItem[] =>
    (children.get(parentId) ?? [])
      .filter((page) => !seen.has(page.id) && (seen.add(page.id), true))
      .map((page) => {
        const kids = children.get(page.id) ?? [];
        return {
          page,
          hasChildren: kids.length > 0,
          children: depth === 0 || level < depth ? build(page.id, level + 1) : [],
        };
      });
  return build(rootId, 1);
}

/** Nombre de pages d'une branche (pour l'annoncer et pour les tests). */
export function countItems(items: readonly PageTreeItem[]): number {
  return items.reduce((sum, item) => sum + 1 + countItems(item.children), 0);
}

interface JsonNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
}

/**
 * Exports et impression : chaque bloc « Sommaire des pages » devient une liste à puces imbriquée
 * des titres de sa branche (titres de l'arbre au moment de l'export). Le reste du document est
 * rendu tel quel ; un document sans sommaire n'est pas recopié.
 */
export function expandPageTrees(
  content: unknown,
  pages: readonly PageSummary[],
  pageId: string | null,
  untitled: string,
): unknown {
  const doc = content as JsonNode | null;
  if (!doc || typeof doc !== 'object' || !JSON.stringify(doc).includes(`"${PAGE_TREE}"`))
    return content;
  const list = (items: PageTreeItem[]): JsonNode => ({
    type: 'bulletList',
    content: items.map((item) => ({
      type: 'listItem',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: item.page.title || untitled }],
        },
        ...(item.children.length ? [list(item.children)] : []),
      ],
    })),
  });
  const visit = (node: JsonNode): JsonNode[] => {
    if (node.type === PAGE_TREE) {
      const { root, depth } = readPageTree(node.attrs);
      const rootId = rootIdOf(root, pageId, pages);
      const items = rootId === undefined ? [] : pageTreeOf(pages, rootId, depth);
      return items.length ? [list(items)] : [];
    }
    return node.content ? [{ ...node, content: node.content.flatMap(visit) }] : [node];
  };
  return visit(doc)[0];
}
