import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

/*
 * Client MCP (C4b.2, miroir de `inkoi_connectors::mcp`) : serveurs stdio (commande lancée par
 * Inkoi) ou HTTP. Jetons et valeurs des variables d'environnement au trousseau : l'interface ne
 * reçoit que `hasToken` / `hasSecret`, et renvoie un secret vide pour garder l'actuel.
 */

export const MCP = 'mcp';

export interface McpEnvVar {
  /** Nom de la variable. */
  id: string;
  /** Nouvelle valeur ; vide : garder l'actuelle. */
  secret: string;
  hasSecret?: boolean;
}

export type McpTransport =
  | { type: 'stdio'; command: string; args: string[]; env: McpEnvVar[] }
  | { type: 'http'; url: string; token: string; hasToken?: boolean };

export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
}

export interface McpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Identifiant court d'un serveur (`[a-z0-9-]`, 16 caractères), tiré de son nom, unique. */
export function serverId(name: string, taken: readonly string[]): string {
  const base =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 12)
      .replace(/-+$/, '') || 'serveur';
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

/** Arguments, un par ligne (lignes vides retirées) : jamais interprétés par un shell. */
export const parseArgs = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Résumé lisible d'un serveur : commande et arguments, ou adresse. */
export const transportSummary = (transport: McpTransport): string =>
  transport.type === 'stdio' ? [transport.command, ...transport.args].join(' ') : transport.url;

interface McpState {
  enabled: boolean;
  servers: McpServer[];
  loaded: boolean;
  load: () => Promise<void>;
  /** Enregistre la liste des serveurs (secrets vides : gardés). */
  save: (servers: McpServer[]) => Promise<void>;
}

export const useMcp = create<McpState>((set) => ({
  enabled: false,
  servers: [],
  loaded: false,
  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<{ servers: McpServer[] }>(MCP),
    ]);
    set({
      enabled: connectors.some((c) => c.id === MCP && c.enabled),
      servers: config?.servers ?? [],
      loaded: true,
    });
  },
  async save(servers) {
    const config = await setConnectorConfig<{ servers: McpServer[] }>(MCP, { servers });
    set({ servers: config?.servers ?? servers });
  },
}));

/** Se connecte au serveur et liste ses outils. */
export const testMcpServer = (server: string) =>
  invokeConnector<{ server: string; tools: McpTool[] }>(MCP, 'test', { server });
