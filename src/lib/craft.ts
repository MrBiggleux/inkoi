import { create } from 'zustand';
import { backend } from './backend';
import type { Reimport } from './notionImport';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

/*
 * Connecteur Craft (#326, miroir de `inkoi_connectors::craft`) : lecture d'un espace par l'API
 * Craft Connect. L'adresse de l'API et le jeton restent au trousseau ; l'interface ne reçoit que
 * `hasLink` et `hasToken`.
 */

export const CRAFT = 'craft';

/** Document de l'espace (`documents`). */
export interface CraftDocument {
  /** Bloc racine du document. */
  id: string;
  title: string;
  /** Identifiant de la page une fois importée (le même à chaque import). */
  pageId: string | null;
  lastModified: string | null;
}

export interface CraftImportRequest {
  opId: string;
  documents: { id: string; title: string }[];
  folderTitle: string;
  /** Mettre à jour les pages déjà importées ; absent : elles ne sont pas réécrites. */
  reimport?: Reimport;
}

export interface CraftProgress {
  done: number;
  pending: number;
  title: string;
}

interface CraftConfig {
  hasLink: boolean;
  hasToken: boolean;
}

/** Ce qu'on envoie au connecteur (`configure`) : jamais relu, rangé au trousseau. */
interface CraftInput {
  secret?: string;
  token?: string | null;
  forget?: boolean;
}

interface CraftState extends CraftConfig {
  enabled: boolean;
  loaded: boolean;
  load: () => Promise<void>;
  /** Enregistre l'adresse de l'API et le jeton (au trousseau) ; vides, gardés. */
  save: (link: string, token: string) => Promise<void>;
  /** Retire le jeton (connexion sans jeton). */
  removeToken: () => Promise<void>;
  forget: () => Promise<void>;
}

export const useCraft = create<CraftState>((set) => {
  const apply = (config: Partial<CraftConfig> | null) =>
    set({ hasLink: config?.hasLink ?? false, hasToken: config?.hasToken ?? false });
  return {
    enabled: false,
    hasLink: false,
    hasToken: false,
    loaded: false,
    async load() {
      if (!connectorsAvailable) return set({ loaded: true });
      const [connectors, config] = await Promise.all([
        listConnectors(),
        getConnectorConfig<CraftConfig>(CRAFT),
      ]);
      set({ enabled: connectors.some((c) => c.id === CRAFT && c.enabled), loaded: true });
      apply(config);
    },
    async save(link, token) {
      apply(
        await setConnectorConfig<CraftInput & Partial<CraftConfig>>(CRAFT, { secret: link, token }),
      );
    },
    async removeToken() {
      apply(await setConnectorConfig<CraftInput & Partial<CraftConfig>>(CRAFT, { token: null }));
    },
    async forget() {
      apply(await setConnectorConfig<CraftInput & Partial<CraftConfig>>(CRAFT, { forget: true }));
    },
  };
});

export const testCraft = () => invokeConnector<{ documents: number }>(CRAFT, 'test', {});

export const craftDocuments = () =>
  invokeConnector<{ items: CraftDocument[] }>(CRAFT, 'documents', {}).then((r) => r.items);

export const importFromCraft = (
  request: CraftImportRequest,
  onProgress: (progress: CraftProgress) => void,
) => backend.craftImport(request, onProgress);

export const cancelCraftImport = (opId: string) => backend.craftCancel(opId);

/** Documents triés pour la liste : les plus récents d'abord, puis par titre. */
export function sortDocuments(documents: CraftDocument[], locale: string): CraftDocument[] {
  return [...documents].sort(
    (a, b) =>
      (b.lastModified ?? '').localeCompare(a.lastModified ?? '') ||
      a.title.localeCompare(b.title, locale),
  );
}
