/**
 * Serveur MCP d'Inkoi (C4b.3, `inkoi --mcp`, moteur `inkoi-core/src/mcp.rs`) : configuration à
 * donner à chaque assistant externe pour qu'il le lance. Repris de Gitsune (`src/lib/mcp.ts`).
 */

/** Réglages du serveur et commande qui le lance (`mcp_server_info`). */
export interface McpServerInfo {
  enabled: boolean;
  /** Espaces exposés ; vide : tous. */
  spaces: string[];
  command: string;
  args: string[];
  tools: string[];
}

/** Assistants dont on donne la configuration. */
export const MCP_TARGETS = ['claude', 'copilot', 'vscode', 'other'] as const;
export type McpTarget = (typeof MCP_TARGETS)[number];

/** Argument entre guillemets pour un terminal (chemins avec espaces : Program Files…). */
const quote = (value: string) => (/[\s"'$`\\]/.test(value) ? JSON.stringify(value) : value);

/** Commande ou fichier de configuration qui ajoute le serveur à l'assistant `target`. */
export function mcpSnippet(
  target: McpTarget,
  info: Pick<McpServerInfo, 'command' | 'args'>,
): string {
  const { command, args } = info;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  switch (target) {
    case 'claude':
      return `claude mcp add --scope user inkoi -- ${[command, ...args].map(quote).join(' ')}`;
    case 'copilot':
      // ~/.copilot/mcp-config.json (GitHub Copilot CLI).
      return json({ mcpServers: { inkoi: { type: 'local', command, args, tools: ['*'] } } });
    case 'vscode':
      // mcp.json de VS Code (utilisateur ou .vscode/) : GitHub Copilot en mode agent.
      return json({ servers: { inkoi: { type: 'stdio', command, args } } });
    case 'other':
      // Claude Desktop, Cursor, Windsurf… : format `mcpServers` courant.
      return json({ mcpServers: { inkoi: { command, args } } });
  }
}

/** Espaces exposés après avoir coché ou décoché `id` (liste vide : tous). */
export function toggleSpace(chosen: string[], all: string[], id: string, on: boolean): string[] {
  const current = chosen.length ? chosen : all;
  const next = on ? [...new Set([...current, id])] : current.filter((s) => s !== id);
  // Tous cochés : liste vide, pour que les espaces créés ensuite soient exposés aussi.
  return all.every((s) => next.includes(s)) ? [] : all.filter((s) => next.includes(s));
}
