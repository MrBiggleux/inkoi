import { backend } from '@/lib/backend';
import { startPendingSaves } from '@/lib/hooks';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { readNotebook } from '@/lib/notebook';
import type { Page, RegionKey } from '@/lib/types';
import { withRowContents } from './rowContents';

/** Régions d'un tableau blanc lues par appel : un tableau de référence en compte 300. */
const REGION_BATCH = 48;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Tableau blanc entier (ADR 0023 § 3), dans sa forme d'échange : l'enveloppe de la page légère,
 * plus les objets de toutes ses régions, sans le résumé `regions`. Écrit tel quel par
 * `pages_update`, il remplace tout un tableau ; la page légère, elle, n'écrirait que l'enveloppe
 * et une copie perdrait tout ce qui est dessiné.
 */
async function fullWhiteboard(page: Page): Promise<Page> {
  if (!isRecord(page.content) || !Array.isArray(page.content.regions)) return page;
  const { regions, items, ...fields } = page.content;
  const keys = (regions as RegionKey[]).map(({ rx, ry }) => ({ rx, ry }));
  const all: unknown[] = Array.isArray(items) ? [...items] : [];
  for (let i = 0; i < keys.length; i += REGION_BATCH)
    for (const region of await backend.getWhiteboardRegions(
      page.id,
      keys.slice(i, i + REGION_BATCH),
    ))
      all.push(...region.items);
  return { ...page, content: { ...fields, items: all } as Page['content'] };
}

/**
 * Page complète, telle que le cœur la garde : la page que l'interface ouvre est légère (contenu
 * riche des lignes d'une base, #163 ; tracés des pages d'un carnet autres que la première, #2 ;
 * objets des régions d'un tableau blanc, ADR 0023).
 * À utiliser pour tout ce qui recopie ou exporte une page : dupliquer, exporter, imprimer,
 * enregistrer comme modèle.
 */
export async function fullPage(page: Page): Promise<Page> {
  if (page.kind === 'database') return withRowContents(page);
  if (page.kind === 'whiteboard') return fullWhiteboard(page);
  if (page.kind !== 'notebook' || page.content === null) return page;
  const notebook = readNotebook(page.content);
  const missing = notebook.pages.filter((p) => !p.strokes).map((p) => p.id);
  if (!missing.length) return page;
  const strokes = await backend.getNotebookPages(page.id, missing);
  return {
    ...page,
    content: {
      ...notebook,
      pages: notebook.pages.map(({ strokeCount: _count, ...p }) => ({
        ...p,
        strokes: p.strokes ?? strokes[p.id] ?? [],
      })),
    },
  };
}

/**
 * Tableau blanc ouvert (lot W1.5) : une frappe en attente (texte écrit en différé), un tracé en
 * cours, et les écritures parties sont d'abord enregistrés ; la page lue ensuite les porte.
 */
async function settleOpenBoard(id: string) {
  if (useActiveBoard.getState().pageId !== id) return;
  await startPendingSaves().started;
  await useActiveBoard.getState().settle();
}

/** Page complète lue par son identifiant. */
export const getFullPage = async (id: string) => {
  await settleOpenBoard(id);
  return fullPage(await backend.getPage(id));
};
