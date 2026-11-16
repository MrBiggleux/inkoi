import { Copy, ExternalLink } from 'lucide-react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { copyLink } from '@/components/LinkCard';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { t } from '@/i18n';
import type { JiraIssue } from '@/lib/jira';
import { openExternal } from '@/lib/links';

/** Entrées communes du menu d'un ticket (liste, tableau), suivies des entrées du bloc. */
export function issueMenuItems(issue: JiraIssue, extra: MenuItem[] = []): MenuItem[] {
  return [
    `#${issue.key}`,
    {
      label: t('jira.issue.openInJira'),
      icon: <ExternalLink size={14} />,
      onClick: () => void openExternal(issue.url),
    },
    {
      label: t('jira.issue.copyKey'),
      icon: <Copy size={14} />,
      onClick: () => void copyLink(issue.key),
    },
    extra.length > 0 && '-',
    ...extra,
  ];
}

/** Clic droit sur un ticket. */
export const onIssueContextMenu = (e: MouseEvent, items: MenuItem[]) => {
  e.stopPropagation();
  openMenu(e, items);
};

/**
 * Touches d'un ticket : Entrée l'ouvre dans Jira, la touche Menu ou Maj+F10 ouvre son menu.
 * Renvoie `true` si la touche a été traitée.
 */
export function onIssueKey(
  e: KeyboardEvent<HTMLElement>,
  issue: JiraIssue,
  items: () => MenuItem[],
): boolean {
  if (e.key === 'Enter') {
    void openExternal(issue.url);
  } else if (isMenuKey(e)) {
    openMenuFrom(e.currentTarget, items());
  } else return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}
