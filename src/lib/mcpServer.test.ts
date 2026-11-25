import { describe, expect, it } from 'vitest';
import { mcpSnippet, toggleSpace } from './mcpServer';

const info = {
  command: 'C:\\Program Files\\Inkoi\\inkoi.exe',
  args: ['--mcp', '--data', 'C:\\Users\\a\\AppData\\Roaming\\io.github.mrbiggleux.notylus'],
};

describe('serveur MCP', () => {
  it('donne une commande Claude Code avec les chemins entre guillemets', () => {
    expect(mcpSnippet('claude', info)).toBe(
      'claude mcp add --scope user inkoi -- "C:\\\\Program Files\\\\Inkoi\\\\inkoi.exe" --mcp --data "C:\\\\Users\\\\a\\\\AppData\\\\Roaming\\\\io.github.mrbiggleux.notylus"',
    );
  });

  it('donne les fichiers JSON des autres assistants', () => {
    expect(JSON.parse(mcpSnippet('vscode', info))).toEqual({
      servers: { inkoi: { type: 'stdio', ...info } },
    });
    expect(JSON.parse(mcpSnippet('copilot', info)).mcpServers.inkoi.tools).toEqual(['*']);
    expect(JSON.parse(mcpSnippet('other', info))).toEqual({ mcpServers: { inkoi: info } });
  });

  it('garde une liste vide quand tous les espaces sont exposés', () => {
    const all = ['personal', 'work', 'home'];
    expect(toggleSpace([], all, 'work', false)).toEqual(['personal', 'home']);
    expect(toggleSpace(['personal', 'home'], all, 'work', true)).toEqual([]);
    expect(toggleSpace(['personal'], all, 'home', true)).toEqual(['personal', 'home']);
  });
});
