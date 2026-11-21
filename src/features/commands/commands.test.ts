// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createDemoBackend } from '@/lib/backend/demo';
import { COMMAND_SETTINGS_KEY } from '@/lib/shell';
import { fingerprint, normalizeSettings, revealHidden } from './model';

vi.useFakeTimers({ shouldAdvanceTime: true });

const SRC = join(__dirname, '../..');

function sources(dir = SRC, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

describe('blocs de commande (#318)', () => {
  it('désactivés par défaut, réglage invalide ignoré', () => {
    expect(normalizeSettings(null)).toEqual({ enabled: false, shell: 'auto', approved: [] });
    expect(normalizeSettings({ enabled: 'oui', shell: 'rm -rf', approved: [1, 'a'] })).toEqual({
      enabled: false,
      shell: 'auto',
      approved: ['a'],
    });
  });

  it('une commande modifiée, ou un autre dossier, redemande la confirmation', async () => {
    const base = await fingerprint('npm run build', '/projets/atlas');
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(await fingerprint('npm run build', '/projets/atlas')).toBe(base);
    expect(await fingerprint('npm run build ', '/projets/atlas')).not.toBe(base);
    expect(await fingerprint('npm run build', '/projets/lune')).not.toBe(base);
  });

  it('seul le bouton du bloc lance une commande', () => {
    // Aucun appel au moteur hors du bloc (ni ouverture, ni synchronisation, ni import, ni IA).
    const callers = sources()
      .filter((path) => readFileSync(path, 'utf8').includes('.shellRun('))
      .map((path) => relative(SRC, path));
    expect(callers).toEqual([join('features', 'commands', 'CommandBlock.tsx')]);
    // Dans le bloc, `execute` n'est appelé que par le clic sur son bouton.
    const block = readFileSync(join(__dirname, 'CommandBlock.tsx'), 'utf8');
    const uses = [...block.matchAll(/\bexecute\(/g)].length;
    expect(uses).toBe(1);
    expect(block).toMatch(/onClick=\{\(\) => void \(run\?\.running \? stop\(\) : execute\(\)\)\}/);
    // Ni effet ni chargement qui lancerait quoi que ce soit.
    const effects = [...block.matchAll(/useEffect\([^]*?\]\);/g)].map((m) => m[0]);
    expect(effects.length).toBeGreaterThan(0);
    for (const effect of effects) expect(effect).not.toMatch(/execute|shellRun/);
  });

  it('moteur démo : refus tant que le réglage est désactivé ou le dossier absent', async () => {
    const demo = createDemoBackend();
    const request = { runId: 'r1', blockId: 'b1', command: 'npm run build' };
    await expect(demo.shellRun(request, () => undefined)).rejects.toMatchObject({
      code: 'commandBlocksDisabled',
    });
    await demo.setSetting(COMMAND_SETTINGS_KEY, { enabled: true, shell: 'auto', approved: [] });
    await expect(demo.shellRun(request, () => undefined)).rejects.toMatchObject({
      code: 'commandNoFolder',
    });
    expect(await demo.shellDir('b1')).toBeNull();
    await demo.shellPickDir('b1');
    const output: string[] = [];
    const result = await demo.shellRun(request, (chunk) => output.push(chunk.text));
    expect(result).toMatchObject({ code: 0, stopped: false });
    expect(output.join('')).toContain('built in');
  });

  it('moteur démo : « Arrêter » interrompt l’exécution', async () => {
    const demo = createDemoBackend();
    await demo.setSetting(COMMAND_SETTINGS_KEY, { enabled: true, shell: 'auto', approved: [] });
    await demo.shellPickDir('b2');
    const running = demo.shellRun({ runId: 'r2', blockId: 'b2', command: 'npm run build' }, () =>
      demo.shellStop('r2'),
    );
    expect(await running).toMatchObject({ stopped: true, code: null });
  });
});

describe('caractères cachés dans une commande', () => {
  it('rend visibles les caractères bidi et de largeur nulle', () => {
    expect(revealHidden('ls -la')).toEqual({ text: 'ls -la', hidden: 0 });
    expect(revealHidden('ls \u202E-la')).toEqual({ text: 'ls ⟨U+202E⟩-la', hidden: 1 });
    expect(revealHidden('a\u200Bb\uFEFF').hidden).toBe(2);
    // Saut de ligne et tabulation restent tels quels.
    expect(revealHidden('a\n\tb').hidden).toBe(0);
  });
});
