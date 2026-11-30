import {
  CalendarCheck,
  CalendarClock,
  Flame,
  History,
  NotebookPen,
  Pin,
  Quote,
  type LucideIcon,
} from 'lucide-react';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import type { WidgetType } from './model';

/**
 * Icône de chaque widget de l'accueil, dans le sélecteur. Reprises de l'application : la page du
 * jour et le journal (`NotebookPen`), les tâches (`CalendarCheck`, panneau Tâches), l'épingle et
 * la flamme que montrent les widgets Épinglés et Écriture du jour, la pastille du connecteur
 * Jira (comme dans le menu « / »).
 */
const ICONS: Record<Exclude<WidgetType, 'jira'>, LucideIcon> = {
  today: NotebookPen,
  quote: Quote,
  tasks: CalendarCheck,
  recents: History,
  pinned: Pin,
  onThisDay: CalendarClock,
  writing: Flame,
};

export function WidgetIcon({ type, size = 16 }: { type: WidgetType; size?: number }) {
  if (type === 'jira') return <ConnectorMark id="jira" size={size * 2} />;
  const Icon = ICONS[type];
  return <Icon size={size} aria-hidden />;
}
