import { backend } from '@/lib/backend';
import type { BookContent } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';

/**
 * Enregistre seulement les champs `patch` du livre, sur son contenu relu : la mise en page et les
 * objectifs d'écriture (L1.8) s'enregistrent chacun de leur côté sans écraser l'autre.
 */
export async function patchBook(bookId: string, patch: Partial<BookContent>): Promise<void> {
  const page = await backend.getPage(bookId);
  const content = { ...((page.content ?? {}) as BookContent), ...patch };
  // Champ vidé : retiré (pas de `null` enregistré dans le livre).
  for (const key of Object.keys(patch) as (keyof BookContent)[])
    if (patch[key] === undefined) delete content[key];
  await useWorkspace.getState().update(bookId, { content });
}
