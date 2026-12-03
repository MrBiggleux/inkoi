import type { CSSProperties } from 'react';
import { useLocale, useT } from '@/i18n';
import { taskLabel, taskPercent, taskText, usePageTasks, type TaskCount } from './taskProgress';

/** Le compteur d'un bloc dépliant (`showTaskProgress`), en React : un petit disque qui se remplit, suivi du compte. */
export function TaskProgressBadge({ count }: { count: TaskCount }) {
  const translate = useT();
  const locale = useLocale();
  const name = taskLabel(count, translate);
  return (
    <span
      className="task-progress"
      role="img"
      aria-label={name}
      title={name}
      style={{ '--task-progress': taskPercent(count) } as CSSProperties}
    >
      {taskText(count, locale)}
    </span>
  );
}

/** Rappel de l'avancement des tâches d'une page, dans son en-tête ; rien sans case. */
export function PageTaskProgress({ pageId }: { pageId: string }) {
  // Astuce React : le sélecteur rend le même objet tant que le compte n'a pas changé, donc ce
  // composant ne se redessine pas quand une autre page publie le sien.
  const count = usePageTasks((s) => s.pages.get(pageId));
  return count ? <TaskProgressBadge count={count} /> : null;
}
