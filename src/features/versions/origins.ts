import {
  Archive,
  Bot,
  Download,
  History,
  RefreshCw,
  RotateCcw,
  Save,
  Shuffle,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { VersionOrigin } from '@/lib/types';

/** Icône de chaque origine (le texte suit toujours : l'icône seule ne dit rien). */
export const ORIGIN_ICONS: Record<VersionOrigin, LucideIcon> = {
  auto: History,
  manual: Save,
  'before-restore': RotateCcw,
  'before-ai': Bot,
  'before-import': Download,
  'before-sync': RefreshCw,
  'before-convert': Shuffle,
  'before-repair': Wrench,
  'from-archive': Archive,
};
