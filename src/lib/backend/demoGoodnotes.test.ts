// Import Goodnotes dans le moteur de démonstration (#559) : mêmes règles que le cœur
// (`crates/inkoi-core/src/goodnotes/tests.rs`), sur une sauvegarde simulée.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoodnotesProgress } from '../goodnotes';
import { readNotebook } from '../notebook';
import { createDemoBackend } from './demo';

/** Fait avancer les minuteries simulées jusqu'à ce que `promise` se règle. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false;
  const out = promise.finally(() => {
    done = true;
  });
  // Rejet attendu par l'appelant, une fois les minuteries passées : pas un rejet perdu.
  out.catch(() => {});
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return out;
}

const request = (token: string, opId = 'op') => ({
  opId,
  token,
  folderTitle: 'Importé de Goodnotes — 1er janvier 2027',
  untitled: 'Sans titre',
});

describe('import Goodnotes (moteur démo)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('crée dossiers et carnets, compte ce qui n’est pas repris, garde l’illisible au bilan', async () => {
    const demo = createDemoBackend();
    const backup = await settle(demo.goodnotesChoose());
    expect(backup).toMatchObject({ notebooks: 5, folders: 3 });
    const progress: GoodnotesProgress[] = [];
    const report = await settle(
      demo.goodnotesImport(request(backup!.token), (p) => progress.push(p)),
    );
    expect(report).toMatchObject({ notebooks: 4, folders: 3, notebookPages: 60, cancelled: false });
    expect(report.lines.map((l) => l.status)).toEqual([
      'created',
      'created',
      'created',
      'created',
      'failed',
    ]);
    expect(report.lines[4].error).toBe('goodnotes.unsupportedVersion');
    expect(report.notTaken.strokes).toBe(86 + 312 + 540 + 75);
    expect(progress.some((p) => p.pagesDone > 0 && p.pagesDone < p.pages)).toBe(true);
    // L'agenda, en paysage : chaque page à la taille de son fond.
    const agenda = await demo.getPage(report.lines[0].pageId!);
    const pages = readNotebook(agenda.content).pages;
    expect(pages).toHaveLength(24);
    expect(pages.every((p) => JSON.stringify(p.size) === '{"width":841.89,"height":595.28}')).toBe(
      true,
    );
    // Dossier d'accueil, puis l'arborescence de la sauvegarde.
    const all = await demo.listPages();
    const root = all.find((p) => p.id === report.folderId)!;
    expect(root.title).toBe('Importé de Goodnotes — 1er janvier 2027');
    expect(all.filter((p) => p.parentId === root.id).map((p) => p.title)).toEqual(
      expect.arrayContaining(['Travail', 'Études', 'Croquis']),
    );
  });

  it('un second import ne crée pas de doublon, et un jeton ne sert qu’une fois', async () => {
    const demo = createDemoBackend();
    const backup = await settle(demo.goodnotesChoose());
    await settle(demo.goodnotesImport(request(backup!.token), () => {}));
    const count = (await demo.listPages()).length;
    await expect(
      settle(demo.goodnotesImport(request(backup!.token), () => {})),
    ).rejects.toMatchObject({ code: 'pathNotAllowed' });
    const again = await settle(demo.goodnotesChoose());
    const second = await settle(demo.goodnotesImport(request(again!.token), () => {}));
    expect(second).toMatchObject({ notebooks: 0, skipped: 4, folderId: null });
    expect((await demo.listPages()).length).toBe(count);
  });

  it('refuse un second import tant que le premier tourne', async () => {
    const demo = createDemoBackend();
    const first = await settle(demo.goodnotesChoose());
    const second = await settle(demo.goodnotesChoose());
    const running = demo.goodnotesImport(request(first!.token, 'op-1'), () => {});
    await expect(
      settle(demo.goodnotesImport(request(second!.token, 'op-2'), () => {})),
    ).rejects.toMatchObject({ code: 'goodnotesImportRunning' });
    expect(await settle(running)).toMatchObject({ notebooks: 4 });
    // Le premier terminé, le jeton du second sert encore.
    expect(await settle(demo.goodnotesImport(request(second!.token), () => {}))).toMatchObject({
      skipped: 4,
    });
  });

  it('interrompu, il garde les carnets arrivés complets et liste le reste', async () => {
    const demo = createDemoBackend();
    const backup = await settle(demo.goodnotesChoose());
    const report = await settle(
      demo.goodnotesImport(request(backup!.token, 'op-1'), (p) => {
        if (p.notebook === 2 && p.pagesDone > 0) void demo.goodnotesCancel('op-1');
      }),
    );
    expect(report.cancelled).toBe(true);
    expect(report.notebooks).toBe(1);
    expect(report.remaining).toEqual([
      'Travail/Réunions.goodnotes',
      'Études/2026/Physique.goodnotes',
      'Croquis.goodnotes',
      'Études/Ancien carnet.goodnotes',
    ]);
    expect(readNotebook((await demo.getPage(report.lines[0].pageId!)).content).pages).toHaveLength(
      24,
    );
    // Relancé, il reprend ce qui manque.
    const again = await settle(demo.goodnotesChoose());
    const rest = await settle(demo.goodnotesImport(request(again!.token), () => {}));
    expect(rest).toMatchObject({ notebooks: 3, skipped: 1 });
  });
});
