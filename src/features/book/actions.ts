import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { bookOf, insertBefore, ROLE_ICONS } from '@/lib/book';
import type { BookRole } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';

/**
 * Ajoute une partie de rôle `role` dans `parentId` (le livre, ou une partie du livre) : un
 * document avec l'icône et le titre du rôle, placé à sa place dans le livre (couverture et pages
 * de début en tête, index et pages de fin à la fin), puis ouvert. Les règles de place sont pures
 * (`insertBefore`) ; le déplacement passe par le cœur (positions, ADR 0006).
 */
export async function addBookPart(parentId: string, role: BookRole): Promise<void> {
  const { pages, create, move } = useWorkspace.getState();
  const parent = pages.find((p) => p.id === parentId);
  const book = parent?.kind === 'book' ? parent : bookOf(pages, parentId);
  const outline = book ? await backend.bookOutline(book.id) : null;
  const chapters = outline?.parts.filter((p) => p.role === 'chapter').length ?? 0;
  const title =
    role === 'chapter'
      ? t('pages.book.newChapter', { n: chapters + 1 })
      : t(`pages.book.roles.${role}`);
  const page = await create('document', parentId, { title, icon: ROLE_ICONS[role] });
  if (role !== 'chapter') await useLibrary.getState().setBookRole(page.id, role);
  const before = outline ? insertBefore(outline, role, parentId) : null;
  if (before) await move(page.id, parentId, before);
}
