import type { ConnectorInfo } from '../connectors';
import type { McpServer, McpTool } from '../mcp';
import { BackendError } from './errors';

/*
 * Client MCP simulé (C4b.2) pour le moteur de démonstration : mêmes réglages que le cœur
 * (`inkoi_connectors::mcp`, secrets gardés quand ils sont renvoyés vides, jamais rendus) et un
 * serveur de référence fictif (`echo`, `add`, `now`) derrière chaque serveur configuré.
 */

export const MCP_CONNECTOR: ConnectorInfo = {
  id: 'mcp',
  name: 'MCP',
  version: '1.0.0',
  description:
    "Serveurs MCP (Model Context Protocol) : leurs outils, proposés à l'Assistant avec votre accord pour chaque appel",
  permissions: [{ kind: 'network', hosts: ['*'] }],
  actions: [
    { id: 'test', title: 'Tester un serveur', description: '', inputSchema: { type: 'object' } },
    { id: 'tools', title: "Outils d'un serveur", description: '', inputSchema: { type: 'object' } },
    {
      id: 'catalog',
      title: 'Outils des serveurs',
      description: '',
      inputSchema: { type: 'object' },
    },
    { id: 'call', title: 'Appeler un outil', description: '', inputSchema: { type: 'object' } },
  ],
  // Comme le cœur : désactivé par défaut.
  enabled: false,
};

const TOOLS: McpTool[] = [
  {
    name: 'echo',
    description: 'Répète le message',
    inputSchema: {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
    },
  },
  {
    name: 'add',
    description: 'Additionne deux nombres',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
  {
    name: 'now',
    description: 'Date et heure du serveur',
    inputSchema: { type: 'object', properties: {} },
  },
];

export function createDemoMcp() {
  /** Réglages, secrets compris (jamais rendus à l'interface). */
  let servers: McpServer[] = [
    {
      id: 'reference',
      name: 'Serveur de référence (démo)',
      enabled: true,
      transport: {
        type: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-everything'],
        env: [],
      },
    },
  ];

  const shown = (): { servers: McpServer[] } => ({
    servers: servers.map((s) =>
      s.transport.type === 'http'
        ? { ...s, transport: { ...s.transport, token: '', hasToken: !!s.transport.token } }
        : {
            ...s,
            transport: {
              ...s.transport,
              env: s.transport.env.map((v) => ({ id: v.id, secret: '', hasSecret: !!v.secret })),
            },
          },
    ),
  });

  function setConfig(config: { servers?: McpServer[] }) {
    const next = structuredClone(config.servers ?? []);
    const ids = new Set<string>();
    for (const server of next) {
      if (!/^[a-z0-9-]{1,16}$/.test(server.id) || ids.has(server.id))
        throw new BackendError('invalidInput', 'id', server.id);
      ids.add(server.id);
      if (!server.name.trim()) throw new BackendError('invalidInput', 'name', server.id);
      const before = servers.find((s) => s.id === server.id)?.transport;
      if (server.transport.type === 'stdio') {
        if (!server.transport.command.trim())
          throw new BackendError('invalidInput', 'command', server.id);
        for (const v of server.transport.env) {
          if (!v.secret && before?.type === 'stdio')
            v.secret = before.env.find((o) => o.id === v.id)?.secret ?? '';
        }
      } else {
        if (!/^https?:\/\//.test(server.transport.url))
          throw new BackendError('invalidUrl', server.transport.url);
        if (!server.transport.token && before?.type === 'http')
          server.transport.token = before.token;
      }
    }
    servers = next;
    return shown();
  }

  const server = (id: unknown) => {
    const found = servers.find((s) => s.id === id);
    if (!found) throw new BackendError('connectorUnknownSite', String(id));
    return found;
  };

  function invoke(action: string, input: Record<string, unknown>): unknown {
    switch (action) {
      case 'test':
      case 'tools':
        return { server: server(input.server).id, tools: structuredClone(TOOLS) };
      case 'catalog':
        return servers
          .filter((s) => s.enabled)
          .map((s) => ({ server: s.id, serverName: s.name, tools: structuredClone(TOOLS) }));
      case 'call': {
        server(input.server);
        const args = (input.arguments ?? {}) as Record<string, unknown>;
        switch (input.tool) {
          case 'echo':
            return { isError: false, text: `Echo: ${String(args.message ?? '')}` };
          case 'add': {
            const sum = Number(args.a ?? 0) + Number(args.b ?? 0);
            return { isError: false, text: String(sum), structuredContent: { sum } };
          }
          case 'now':
            return { isError: false, text: new Date().toISOString() };
          default:
            return { isError: true, text: `outil inconnu : ${String(input.tool)}` };
        }
      }
      default:
        throw new BackendError('connectorActionNotFound', action);
    }
  }

  return { config: shown, setConfig, invoke, catalog: () => invoke('catalog', {}) };
}
