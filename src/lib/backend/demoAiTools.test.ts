import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './demo';

describe('Outils de l’IA dans la démo (C4b.1), même règle que le cœur', () => {
  it('catalogue des connecteurs activés ; écriture sans accord bloquée et journalisée', async () => {
    const demo = createDemoBackend();
    await demo.setSetting('ai.provider', { provider: 'local', model: 'demo' });
    expect((await demo.aiTools()).tools.some((t) => t.connector === 'github')).toBe(false);
    await demo.setConnectorEnabled('github', true);
    await demo.setConnectorConfig('github', {
      accounts: [{ id: '', name: 'Perso', host: 'github.com', auth: { type: 'pat', token: 'x' } }],
    });
    const { supported, tools } = await demo.aiTools();
    expect(supported).toBe(true);
    expect(tools.find((t) => t.name === 'github__issues')?.write).toBe(false);
    expect(tools.find((t) => t.name === 'github__comment_issue')?.write).toBe(true);
    expect(tools.some((t) => t.action === 'login_start' || t.action === 'test')).toBe(false);

    const input = { repo: 'camille-demo/carnet', number: 11, body: 'Vu' };
    await expect(demo.aiToolRun('github__comment_issue', input, 'auto')).rejects.toMatchObject({
      code: 'aiToolNotConfirmed',
    });
    expect(await demo.aiToolRun('github__comment_issue', input, 'refused')).toEqual({
      outcome: 'refused',
      value: null,
    });
    const done = await demo.aiToolRun('github__comment_issue', input, 'confirmed');
    expect(done.outcome).toBe('run');
    const log = await demo.aiToolLog();
    expect(log.map((e) => e.outcome)).toEqual(['run', 'refused', 'blocked']);
    expect(log[0].ok).toBe(true);
    await demo.aiToolLogClear();
    expect(await demo.aiToolLog()).toEqual([]);
  });
});

describe('Outils MCP dans la démo (C4b.2)', () => {
  it('outils des serveurs activés, toujours des écritures, appel par le connecteur', async () => {
    const demo = createDemoBackend();
    await demo.setSetting('ai.provider', { provider: 'local', model: 'demo' });
    expect((await demo.aiTools()).tools.some((t) => t.connector === 'mcp')).toBe(false);
    await demo.setConnectorEnabled('mcp', true);
    const tools = (await demo.aiTools()).tools.filter((t) => t.connector === 'mcp');
    expect(tools.map((t) => t.name)).toEqual([
      'mcp__reference__echo',
      'mcp__reference__add',
      'mcp__reference__now',
    ]);
    expect(tools.every((t) => t.write)).toBe(true);
    await expect(
      demo.aiToolRun('mcp__reference__add', { a: 2, b: 3 }, 'auto'),
    ).rejects.toMatchObject({ code: 'aiToolNotConfirmed' });
    const done = await demo.aiToolRun('mcp__reference__add', { a: 2, b: 3 }, 'confirmed');
    expect(done.value).toMatchObject({ isError: false, text: '5' });

    // Secrets : gardés quand ils reviennent vides, jamais rendus.
    await demo.setConnectorConfig('mcp', {
      servers: [
        {
          id: 'h',
          name: 'Distant',
          enabled: true,
          transport: { type: 'http', url: 'https://mcp.exemple.fr/mcp', token: 'jeton' },
        },
      ],
    });
    const shown = await demo.setConnectorConfig('mcp', {
      servers: [
        {
          id: 'h',
          name: 'Distant',
          enabled: true,
          transport: { type: 'http', url: 'https://mcp.exemple.fr/mcp', token: '' },
        },
      ],
    });
    expect(shown).toMatchObject({ servers: [{ transport: { token: '', hasToken: true } }] });
  });
});
