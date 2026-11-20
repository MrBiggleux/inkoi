import { create } from 'zustand';
import { backend } from './backend';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

/*
 * Connecteur Notion (miroir de `inkoi_connectors::notion`) : jeton d'intégration au trousseau
 * (l'interface ne reçoit que `hasToken`), pages partagées et import par l'API.
 */

/** Page ou source de données partagée avec l'intégration (`search`). */
export interface NotionItem {
  /** Identifiant Notion. */
  id: string;
  object: 'page' | 'data_source';
  /** Identifiant de la page une fois importée (le même à chaque import). */
  pageId: string;
  /** Base d'une source de données. */
  databaseId: string | null;
  title: string;
  icon: string | null;
  /** Parent Notion (page, source de données, base ou bloc), `null` à la racine de l'espace. */
  parentId: string | null;
  url: string | null;
  lastEdited: string | null;
}

export interface NotionSearch {
  items: NotionItem[];
  /** Plus de 2 000 résultats : seuls les premiers sont listés. */
  truncated: boolean;
}

export interface NotionImportRequest {
  opId: string;
  roots: { id: string; object: NotionItem['object'] }[];
  /** Pages déjà importées dont l'utilisateur a accepté la mise à jour. */
  update: string[];
  folderTitle: string;
}

export interface NotionProgress {
  done: number;
  pending: number;
  title: string;
}

interface NotionState {
  enabled: boolean;
  hasToken: boolean;
  loaded: boolean;
  load: () => Promise<void>;
  /** Enregistre un nouveau jeton (au trousseau) ; vide, garde l'actuel. */
  saveToken: (token: string) => Promise<void>;
  forgetToken: () => Promise<void>;
}

export const useNotion = create<NotionState>((set) => ({
  enabled: false,
  hasToken: false,
  loaded: false,
  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<{ hasToken: boolean }>('notion'),
    ]);
    set({
      enabled: connectors.some((c) => c.id === 'notion' && c.enabled),
      hasToken: config?.hasToken ?? false,
      loaded: true,
    });
  },
  async saveToken(token) {
    const config = await setConnectorConfig<{ token?: string; hasToken?: boolean }>('notion', {
      token,
    });
    set({ hasToken: config?.hasToken ?? false });
  },
  async forgetToken() {
    const config = await setConnectorConfig<{ forget?: boolean; hasToken?: boolean }>('notion', {
      forget: true,
    });
    set({ hasToken: config?.hasToken ?? false });
  },
}));

export const testNotion = () =>
  invokeConnector<{ name: string | null; workspace: string | null }>('notion', 'test', {});

export const searchNotion = (query = '') =>
  invokeConnector<NotionSearch>('notion', 'search', { query });

export const importFromNotion = (
  request: NotionImportRequest,
  onProgress: (progress: NotionProgress) => void,
) => backend.notionImport(request, onProgress);

export const cancelNotionImport = (opId: string) => backend.notionCancel(opId);

/** Nœud de l'arbre de choix : un élément et ses enfants partagés. */
export interface NotionNode {
  item: NotionItem;
  children: NotionNode[];
}

/**
 * Éléments cochés à envoyer au moteur : seulement ceux dont aucun ancêtre n'est coché, puisque
 * les sous-pages, bases et lignes d'une page suivent d'elles-mêmes. Avec « Tout sélectionner »,
 * cela évite de demander des centaines de lignes en double.
 */
export function topSelected(tree: NotionNode[], selected: Set<string>): NotionItem[] {
  const out: NotionItem[] = [];
  const visit = (nodes: NotionNode[]) => {
    for (const node of nodes) {
      if (selected.has(node.item.id)) out.push(node.item);
      else visit(node.children);
    }
  };
  visit(tree);
  return out;
}

/**
 * Arbre des pages partagées : chaque élément sous son parent s'il est partagé aussi (une page
 * de base peut désigner sa source ou sa base), sinon à la racine. Tri par titre.
 */
export function notionTree(items: NotionItem[]): NotionNode[] {
  const nodes = new Map(items.map((item) => [item.id, { item, children: [] as NotionNode[] }]));
  // Une page rangée sous la base (ancien parent `database_id`) rejoint sa source.
  const byDatabase = new Map(
    items.filter((i) => i.databaseId).map((i) => [i.databaseId as string, i.id]),
  );
  const roots: NotionNode[] = [];
  for (const node of nodes.values()) {
    const parentId = node.item.parentId;
    const parent = parentId
      ? (nodes.get(parentId) ?? nodes.get(byDatabase.get(parentId) ?? ''))
      : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const sort = (list: NotionNode[]) => {
    list.sort((a, b) => a.item.title.localeCompare(b.item.title, 'fr'));
    list.forEach((n) => sort(n.children));
    return list;
  };
  return sort(roots);
}
