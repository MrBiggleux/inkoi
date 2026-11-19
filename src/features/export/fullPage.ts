import { backend } from '@/lib/backend';
import { readNotebook } from '@/lib/notebook';
import type { Page } from '@/lib/types';
import { withRowContents } from './rowContents';

/**
 * Page complète, telle que le cœur la garde : la page que l'interface ouvre est légère (contenu
 * riche des lignes d'une base, #163 ; tracés des pages d'un carnet autres que la première, #2).
 * À utiliser pour tout ce qui recopie ou exporte une page : dupliquer, exporter, imprimer,
 * enregistrer comme modèle.
 */
export async function fullPage(page: Page): Promise<Page> {
  if (page.kind === 'database') return withRowContents(page);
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

/** Page complète lue par son identifiant. */
export const getFullPage = async (id: string) => fullPage(await backend.getPage(id));
