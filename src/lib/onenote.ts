import { create } from 'zustand';
import { currentLocale, t } from '@/i18n';
import { backend } from './backend';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

/*
 * Connecteur OneNote (#299, miroir de `inkoi_connectors::onenote`) : identifiant d'application
 * Microsoft Entra, compte connecté (jeton au trousseau ; l'interface ne reçoit que `hasToken`),
 * arbre des carnets et import des sections par Microsoft Graph.
 */

export const ONENOTE = 'onenote';

export interface OneNoteConfig {
  clientId: string;
  account: { name: string | null; hasToken: boolean } | null;
  connected: boolean;
}

export type OneNoteNodeKind = 'notebook' | 'sectionGroup' | 'section';

/** Carnet, groupe de sections ou section (action `tree`), à plat avec son parent. */
export interface OneNoteNode {
  id: string;
  kind: OneNoteNodeKind;
  title: string;
  parentId: string | null;
}

export interface OneNoteImportRequest {
  opId: string;
  nodes: OneNoteNode[];
  sections: string[];
  folderTitle: string;
}

export interface OneNoteProgress {
  done: number;
  pending: number;
  title: string;
}

const EMPTY: OneNoteConfig = { clientId: '', account: null, connected: false };

interface OneNoteState {
  enabled: boolean;
  config: OneNoteConfig;
  loaded: boolean;
  connecting: boolean;
  load: () => Promise<void>;
  saveClientId: (clientId: string) => Promise<void>;
  connect: () => Promise<void>;
  cancelConnect: () => Promise<void>;
  disconnect: () => Promise<void>;
}

export const useOneNote = create<OneNoteState>((set) => ({
  enabled: false,
  config: EMPTY,
  loaded: false,
  connecting: false,
  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<OneNoteConfig>(ONENOTE),
    ]);
    set({
      enabled: connectors.some((c) => c.id === ONENOTE && c.enabled),
      config: config ?? EMPTY,
      loaded: true,
    });
  },
  async saveClientId(clientId) {
    // Le cœur répond avec les réglages enregistrés : relus masqués ensuite.
    await setConnectorConfig(ONENOTE, { clientId: clientId.trim() });
    set({ config: (await getConnectorConfig<OneNoteConfig>(ONENOTE)) ?? EMPTY });
  },
  async connect() {
    set({ connecting: true });
    try {
      set({ config: await invokeConnector<OneNoteConfig>(ONENOTE, 'connect', {}) });
    } finally {
      set({ connecting: false });
    }
  },
  async cancelConnect() {
    await invokeConnector(ONENOTE, 'cancel_connect', {});
  },
  async disconnect() {
    set({ config: await invokeConnector<OneNoteConfig>(ONENOTE, 'disconnect', {}) });
  },
}));

export const oneNoteTree = () =>
  invokeConnector<{ nodes: OneNoteNode[] }>(ONENOTE, 'tree', {}).then((r) => r.nodes);

export const importFromOneNote = (
  request: OneNoteImportRequest,
  onProgress: (progress: OneNoteProgress) => void,
) => backend.onenoteImport(request, onProgress);

export const cancelOneNoteImport = (opId: string) => backend.onenoteCancel(opId);

export const oneNoteFolderTitle = (date = new Date()) =>
  t('onenote.folderTitle', {
    date: date.toLocaleDateString(currentLocale(), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  });

/** Nœud de l'arbre de choix. */
export interface OneNoteTreeNode {
  node: OneNoteNode;
  children: OneNoteTreeNode[];
}

/** Arbre : chaque élément sous son parent connu, sinon à la racine ; ordre reçu gardé. */
export function buildOneNoteTree(nodes: OneNoteNode[]): OneNoteTreeNode[] {
  const byId = new Map(nodes.map((node) => [node.id, { node, children: [] as OneNoteTreeNode[] }]));
  const roots: OneNoteTreeNode[] = [];
  for (const entry of byId.values()) {
    const parent = entry.node.parentId ? byId.get(entry.node.parentId) : undefined;
    (parent ? parent.children : roots).push(entry);
  }
  return roots;
}

/** Sections sous un nœud (lui compris s'il en est une). */
export function sectionsUnder(entry: OneNoteTreeNode): string[] {
  return entry.node.kind === 'section'
    ? [entry.node.id]
    : entry.children.flatMap((child) => sectionsUnder(child));
}
