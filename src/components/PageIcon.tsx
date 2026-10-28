import { Database, FileText, Folder, PenLine, Sheet, type LucideIcon } from 'lucide-react';
import type { PageKind } from '@/lib/types';

export const KIND_INFO: Record<PageKind, { label: string; description: string; icon: LucideIcon }> =
  {
    document: {
      label: 'Document',
      description: 'Texte, titres, listes, tâches, calculs',
      icon: FileText,
    },
    notebook: {
      label: 'Carnet manuscrit',
      description: 'Écriture au stylet sur papier au choix',
      icon: PenLine,
    },
    database: {
      label: 'Base de données',
      description: 'Tableau, kanban, calendrier, rappels',
      icon: Database,
    },
    spreadsheet: { label: 'Tableur', description: 'Cellules, formules et graphiques', icon: Sheet },
    folder: { label: 'Dossier', description: 'Regrouper des pages', icon: Folder },
  };

/** Icône d'une page : son émoji s'il y en a un, sinon l'icône colorée de son type. */
export function PageIcon({
  kind,
  icon,
  size = 16,
}: {
  kind: PageKind;
  icon?: string | null;
  size?: number;
}) {
  if (icon) {
    return (
      <span className="page-emoji" style={{ fontSize: size, width: size + 2 }}>
        {icon}
      </span>
    );
  }
  const Icon = KIND_INFO[kind].icon;
  return <Icon size={size} className={`kind-icon kind-${kind}`} />;
}
