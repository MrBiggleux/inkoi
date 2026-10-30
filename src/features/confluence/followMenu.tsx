import { BellOff, BellPlus, Eye } from 'lucide-react';
import type { MenuItem } from '@/bestiaire/contextMenu';
import { describeError } from '@/lib/backend';
import { useConfluence, type ConfluencePage } from '@/lib/confluence';
import { followId, useConfluenceWatch } from '@/store/confluenceWatch';
import { toast } from '@/store/toasts';

const run = (action: () => Promise<unknown>, done?: string) =>
  void action().then(
    (changed) => done && changed !== false && toast(done, 'success'),
    (e) => toast(describeError(e), 'error'),
  );

/**
 * Entrées « Suivre » du menu d'une page, lues au moment d'ouvrir le menu : suivre dans Notylus,
 * suivre aussi dans Confluence (confirmé), ou arrêter le suivi.
 */
export function followMenuItems(page: ConfluencePage): MenuItem[] {
  const { pages, follow, unfollow } = useConfluenceWatch.getState();
  const followed = pages.find((p) => followId(p) === followId(page));
  const site = useConfluence.getState().sites.find((s) => s.id === page.siteId);
  const hasAccount = !!site && site.auth.type !== 'none';
  if (!hasAccount) return [];
  return [
    !followed && {
      label: 'Suivre cette page',
      icon: <BellPlus size={14} />,
      onClick: () => run(() => follow(page), `Vous suivez « ${page.title} »`),
    },
    !followed?.remote && {
      label: 'Suivre aussi dans Confluence…',
      icon: <Eye size={14} />,
      onClick: () =>
        run(
          () => follow(page, { remote: true }),
          `Vous suivez « ${page.title} » dans Notylus et Confluence`,
        ),
    },
    followed && {
      label: 'Ne plus suivre',
      icon: <BellOff size={14} />,
      onClick: () => run(() => unfollow(followed)),
    },
  ];
}

/** Page suivie dans Notylus : sélecteur étroit, la carte ne se redessine que s'il change. */
export const useFollowed = (page: Pick<ConfluencePage, 'siteId' | 'id'> | null) =>
  useConfluenceWatch((s) => !!page && s.pages.some((p) => followId(p) === followId(page)));
