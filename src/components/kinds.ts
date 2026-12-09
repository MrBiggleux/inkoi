import {
  BookOpen,
  Database,
  FileQuestion,
  FileText,
  Folder,
  FolderKanban,
  GalleryVerticalEnd,
  LayoutDashboard,
  PenLine,
  Presentation,
  Sheet,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { t } from '@/i18n';
import type { PageKind } from '@/lib/types';

interface KindInfo {
  readonly label: string;
  readonly description: string;
  icon: LucideIcon;
}

const ICONS: Record<PageKind, LucideIcon> = {
  document: FileText,
  notebook: PenLine,
  database: Database,
  spreadsheet: Sheet,
  folder: Folder,
  diagram: Workflow,
  portfolio: GalleryVerticalEnd,
  book: BookOpen,
  project: FolderKanban,
  dashboard: LayoutDashboard,
  whiteboard: Presentation,
};

/**
 * Nom, description et icône de chaque type de page. Les textes sont lus dans la langue courante
 * à chaque accès (accesseurs), sans changer les appels `KIND_INFO[kind].label`.
 */
export const KIND_INFO = Object.fromEntries(
  (Object.keys(ICONS) as PageKind[]).map((kind) => [
    kind,
    {
      get label() {
        return t(`pages.kinds.${kind}.label`);
      },
      get description() {
        return t(`pages.kinds.${kind}.description`);
      },
      icon: ICONS[kind],
    },
  ]),
) as Record<PageKind, KindInfo>;

const UNKNOWN: KindInfo = {
  get label() {
    return t('pages.unknownKind.label');
  },
  get description() {
    return t('pages.unknownKind.description');
  },
  icon: FileQuestion,
};

/**
 * Infos d'un type lu sur une page : un type écrit par une version plus récente (#94) n'est pas
 * dans `KIND_INFO` et prend une icône et un nom génériques plutôt que de faire planter l'écran.
 * `KIND_INFO[kind]` reste réservé aux listes de types connus (menu « Nouveau », modèles).
 */
export function kindInfo(kind: string): KindInfo {
  return Object.hasOwn(KIND_INFO, kind) ? KIND_INFO[kind as PageKind] : UNKNOWN;
}
