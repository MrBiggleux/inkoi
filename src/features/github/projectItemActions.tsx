import { ArrowRightLeft, ExternalLink, PanelRightOpen } from 'lucide-react';
import type { ProjectItem } from '@bestiaire/connectors';
import type { MenuItem } from '@/bestiaire/contextMenu';
import type { useT } from '@/i18n';
import { openExternal } from '@/lib/links';
import { useGitHubIssues } from '@/store/githubIssues';
import { useUiStore } from '@/store/ui';
import type { ProjectColumn } from './projectsModel';

/** Actions sur un élément de projet : nom lisible, ouverture, menu (sans composant). */

type T = ReturnType<typeof useT>;

/** Nom lisible d'un élément pour les lecteurs d'écran et les menus. */
export function itemLabel(item: ProjectItem, t: T): string {
  if (item.kind === 'redacted') return t('github.projects.redacted');
  const where = item.repository && item.number ? ` (${item.repository}#${item.number})` : '';
  const kind = item.kind === 'draft-issue' ? `${t('github.projects.draft')} · ` : '';
  return `${kind}${item.title}${where}`;
}

/** Peut s'ouvrir dans la vue Issues : une issue d'un dépôt connu. */
const openableIssue = (item: ProjectItem) =>
  item.kind === 'issue' && !!item.repository && item.number !== null;

/** Ouvre un élément : une issue dans la vue Issues, une pull request sur GitHub. */
export function openItem(item: ProjectItem, account: string | null) {
  if (openableIssue(item) && account) {
    useUiStore.getState().showGitHub('issues');
    void useGitHubIssues.getState().reveal(account, item.repository!, item.number!);
  } else if (item.url) void openExternal(item.url);
}

/** Menu d'un élément : ouvrir, ouvrir sur GitHub, déplacer vers une autre colonne. */
export function itemMenu(
  item: ProjectItem,
  columns: readonly ProjectColumn[],
  current: string | null,
  options: {
    t: T;
    account: string | null;
    fieldName: string;
    onMove: (value: string | null) => void;
  },
): MenuItem[] {
  const { t, account, fieldName, onMove } = options;
  return [
    openableIssue(item) && {
      label: t('github.projects.open'),
      icon: <PanelRightOpen size={14} />,
      onClick: () => openItem(item, account),
    },
    item.url && {
      label: t('github.issues.openOnGitHub'),
      icon: <ExternalLink size={14} />,
      onClick: () => void openExternal(item.url!),
    },
    '-',
    {
      label: t('github.projects.moveTo'),
      icon: <ArrowRightLeft size={14} />,
      children: columns.map((column) => ({
        label:
          column.id === null ? t('github.projects.noValue', { field: fieldName }) : column.name,
        disabled: column.id === current,
        onClick: () => onMove(column.id),
      })),
    },
  ];
}
