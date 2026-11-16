import { Copy, ExternalLink } from 'lucide-react';
import { copyLink } from '@/components/LinkCard';
import type { MenuItem } from '@/bestiaire/contextMenu';
import { t } from '@/i18n';
import type { ConfluencePage } from '@/lib/confluence';
import { openExternal } from '@/lib/links';

/** Entrées communes du menu d'une page (carte, liste), suivies des entrées du bloc. */
export function pageMenuItems(page: ConfluencePage, extra: MenuItem[] = []): MenuItem[] {
  return [
    `#${page.title || t('confluence.page.fallbackTitle')}`,
    {
      label: t('confluence.page.openInConfluence'),
      icon: <ExternalLink size={14} />,
      onClick: () => void openExternal(page.url),
    },
    {
      label: t('confluence.page.copyAddress'),
      icon: <Copy size={14} />,
      onClick: () => void copyLink(page.url),
    },
    extra.length > 0 && '-',
    ...extra,
  ];
}

/** Espace d'une page : son nom, sinon sa clé. */
export const spaceLabel = (page: Pick<ConfluencePage, 'space'>) =>
  page.space?.name || page.space?.key || '';
