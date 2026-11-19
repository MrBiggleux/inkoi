import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';

/**
 * Page complète pour l'export ou l'impression : une base reçoit le contenu riche de ses lignes
 * (#163), qui ne voyage pas avec elle dans l'interface.
 */
export async function withRowContents(page: Page): Promise<Page> {
  if (page.kind !== 'database') return page;
  const contents = await backend.getRowContents(page.id);
  if (!Object.keys(contents).length) return page;
  const content = page.content as { rows?: { id: string }[] } | null;
  return {
    ...page,
    content: {
      ...content,
      rows: (content?.rows ?? []).map((row) =>
        row.id in contents ? { ...row, content: contents[row.id] } : row,
      ),
    },
  };
}
