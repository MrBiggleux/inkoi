// Version publiée avec le lot 2 de l'ADR 0022 seul : l'interface dessine une page de carnet à sa
// taille, mais rien n'écrit encore de taille (lot 4). L'application ne crée donc aucun carnet de
// ce genre au premier lancement ; le moteur de démonstration, lui, reçoit un carnet d'exemple
// dont une page est en paysage, pour regarder les écrans du lot.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pageSize } from '@/features/ink/pageSize';
import { isReadOnlyPage } from '@/lib/pageKinds';
import type { NotebookContent } from '@/lib/types';

/** Premier lancement sur un moteur neuf : chaque carnet créé, avec son contenu. */
async function firstLaunch(demo: boolean) {
  vi.resetModules();
  const [{ seedWorkspace }, { backend }] = await Promise.all([
    import('./seed'),
    import('@/lib/backend'),
  ]);
  expect(await backend.listPages()).toEqual([]);
  await seedWorkspace({ demo });
  const summaries = (await backend.listPages()).filter((page) => page.kind === 'notebook');
  const notebooks = await Promise.all(summaries.map((page) => backend.getPage(page.id)));
  return { backend, notebooks };
}
const pagesOf = (content: unknown) => (content as NotebookContent).pages;
const sized = (content: unknown) => pagesOf(content).some((page) => page.size !== undefined);

beforeEach(() => {
  vi.useRealTimers();
});

describe('premier lancement et pages à leur taille (ADR 0022, lot 2)', () => {
  it('l’application ne crée aucun carnet dont une page porte une taille', async () => {
    const { notebooks } = await firstLaunch(false);
    expect(notebooks.length).toBeGreaterThan(0);
    expect(notebooks.filter((page) => sized(page.content))).toEqual([]);
    expect(notebooks.every((page) => page.schema <= 2)).toBe(true);
  });

  it('le moteur de démonstration reçoit un carnet avec une page en paysage, modifiable', async () => {
    const { backend, notebooks } = await firstLaunch(true);
    const [notebook, ...others] = notebooks.filter((page) => sized(page.content));
    expect(others).toEqual([]);
    // Rangé avec les autres exemples de la démo, pas à la racine.
    expect(notebook.parentId).not.toBeNull();
    // Schéma 3 (une page porte `size`), et l'éditeur s'ouvre : la lecture seule est levée.
    expect(notebook.schema).toBe(3);
    expect(isReadOnlyPage(notebook)).toBe(false);
    const heights = pagesOf(notebook.content).map((page) => pageSize(page).height);
    expect(heights).toEqual([1414, 707.1, 1414]);
    // Rien de la page en paysage ne sort de sa hauteur : tracés et textes tiennent dedans.
    const [, landscape] = pagesOf(notebook.content);
    // Les tracés d'une page se lisent à son affichage, comme dans l'éditeur.
    const strokes = (await backend.getNotebookPages(notebook.id, [landscape.id]))[landscape.id];
    expect(strokes.length).toBeGreaterThan(3);
    for (const stroke of strokes)
      for (const point of stroke.points) {
        expect(point.y).toBeLessThanOrEqual(707.1);
        expect(point.x).toBeLessThanOrEqual(1000);
      }
    for (const box of landscape.texts as { y: number; size: number }[])
      expect(box.y + box.size).toBeLessThanOrEqual(707.1);
  });
});
