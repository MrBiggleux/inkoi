// Écritures en cours suivies pour quitter sans rien perdre (`writesInFlight.ts`).
import { describe, expect, it } from 'vitest';
import type { Backend } from './index';
import { demoBackend } from './demo';
import { tauriBackend } from './tauri';
import { QUIT_WRITES, trackWrites, writesSettled } from './writesInFlight';

describe('écritures suivies avant de quitter', () => {
  it('existent toutes dans les deux moteurs (une commande renommée sortirait du suivi sans bruit)', () => {
    for (const name of QUIT_WRITES)
      for (const [engineName, backend] of [
        ['démonstration', demoBackend],
        ['Tauri', tauriBackend],
      ] as const)
        expect(
          typeof (backend as unknown as Record<string, unknown>)[name],
          `${name} (${engineName})`,
        ).toBe('function');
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
    const backend = trackWrites({
      setSetting: () => later('réglage', 30),
      updatePage: () => {
        // Une écriture qui en lance une autre en finissant.
        return later('page', 10).then(() => {
          chained = true;
          void backend.setSetting('a', 1);
        });
      },
      getPage: () => later('lecture', 200),
      // Une écriture qui échoue compte comme terminée.
      saveDoc: () => Promise.reject(new Error('refusée')),
    } as unknown as Backend);
    void backend.getPage('p');
    void backend.setSetting('ui.home', {});
    void backend.updatePage('p', {});
    void backend.saveDoc('p', '' as never, null).catch(() => undefined);
    await writesSettled();
    expect(chained).toBe(true);
    expect(log).toEqual(['page', 'réglage', 'réglage']);
  });

  it('sans écriture en cours, rend la main tout de suite', async () => {
    await expect(writesSettled()).resolves.toBeUndefined();
  });
});
