import { describe, expect, it } from 'vitest';
import { parseArgs, serverId, transportSummary } from './mcp';

describe('Client MCP : réglages (C4b.2)', () => {
  it('identifiant court, sans accent, unique', () => {
    expect(serverId('Système de fichiers', [])).toBe('systeme-de-f');
    expect(serverId('GitHub', ['github'])).toBe('github-2');
    expect(serverId('GitHub', ['github', 'github-2'])).toBe('github-3');
    expect(serverId('***', [])).toBe('serveur');
  });

  it('arguments un par ligne, résumé lisible', () => {
    expect(parseArgs('-y\n @modelcontextprotocol/server-everything \n\n')).toEqual([
      '-y',
      '@modelcontextprotocol/server-everything',
    ]);
    expect(transportSummary({ type: 'stdio', command: 'npx', args: ['-y', 'x'], env: [] })).toBe(
      'npx -y x',
    );
    expect(transportSummary({ type: 'http', url: 'https://h/mcp', token: '' })).toBe(
      'https://h/mcp',
    );
  });
});
