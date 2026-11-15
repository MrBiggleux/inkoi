import {
  Database,
  FileText,
  Folder,
  GalleryVerticalEnd,
  PenLine,
  Sheet,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { t } from '@/i18n';
import type { PageKind } from '@/lib/types';

const ICONS: Record<PageKind, LucideIcon> = {
  document: FileText,
  notebook: PenLine,
  database: Database,
  spreadsheet: Sheet,
  folder: Folder,
  diagram: Workflow,
  portfolio: GalleryVerticalEnd,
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
) as Record<PageKind, { readonly label: string; readonly description: string; icon: LucideIcon }>;
