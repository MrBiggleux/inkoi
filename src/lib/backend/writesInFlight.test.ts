// Écritures en cours suivies pour quitter sans rien perdre (`writesInFlight.ts`).
import { describe, expect, it } from 'vitest';
import { backend, type Backend } from './index';
import { demoBackend } from './demo';
import { tauriBackend } from './tauri';
import {
  QUIT_CLASSIFIED,
  QUIT_WRITES,
  trackWrites,
  writesInFlightCount,
  writesSettled,
} from './writesInFlight';

describe('écritures suivies avant de quitter', () => {
  it('chaque commande du contrat est classée, une seule fois (une commande oubliée échoue ici)', () => {
    const { awaited, notAwaited } = QUIT_CLASSIFIED;
    expect(awaited.filter((name) => notAwaited.includes(name))).toEqual([]);
    for (const [engineName, engine] of [
      ['démonstration', demoBackend],
      ['Tauri', tauriBackend],
    ] as const) {
      const commands = Object.entries(engine)
        .filter(([, value]) => typeof value === 'function')
        .map(([name]) => name);
      const unclassified = commands.filter(
        (name) => !awaited.includes(name) && !notAwaited.includes(name),
      );
      expect(unclassified, `commandes non classées (${engineName})`).toEqual([]);
      for (const name of [...awaited, ...notAwaited])
        expect(commands, `${name} (${engineName})`).toContain(name);
    }
  });

  it('les écritures de contenu et de réglages sont attendues', () => {
    for (const name of ['saveDoc', 'updatePage', 'setRowContent', 'setSetting', 'aiToolRun'])
      expect(QUIT_WRITES).toContain(name);
  });

  it('le moteur de l’application les suit (`index.ts`)', async () => {
    const write = backend.setSetting('essai.quitter', 1);
    expect(writesInFlightCount()).toBe(1);
    await write;
    await writesSettled();
    expect(writesInFlightCount()).toBe(0);
  });

  it('attend les écritures en cours, et celles qui partent pendant l’attente ; pas les lectures', async () => {
    const log: string[] = [];
    const later = (label: string, ms: number) =>
      new Promise<void>((resolve) =>
        setTimeout(() => {
          log.push(label);
          resolve();
        }, ms),
      );
    let chained = false;
    const tracked = trackWrites({
      setSetting: () => later('réglage', 30),
      updatePage: () => {
        // Une écriture qui en lance une autre en finissant.
        return later('page', 10).then(() => {
          chained = true;
          void tracked.setSetting('a', 1);
        });
      },
      getPage: () => later('lecture', 200),
      // Une écriture qui échoue compte comme terminée.
      saveDoc: () => Promise.reject(new Error('refusée')),
    } as unknown as Backend);
    void tracked.getPage('p');
    void tracked.setSetting('ui.home', {});
    void tracked.updatePage('p', {});
    void tracked.saveDoc('p', '' as never, null).catch(() => undefined);
    await writesSettled();
    expect(chained).toBe(true);
    expect(log).toEqual(['page', 'réglage', 'réglage']);
  });

  it('sans écriture en cours, rend la main tout de suite', async () => {
    await expect(writesSettled()).resolves.toBeUndefined();
  });
});
