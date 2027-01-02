import type { Translate } from '@/i18n';
import { lineError, type GoodnotesLine, type GoodnotesNotTaken } from '@/lib/goodnotes';

// Phrases du bilan d'un import Goodnotes (`GoodnotesReportDialog`), à part pour être testées.

/** Ce qui n'est pas repris, en toutes lettres : « 86 tracés · 4 images ». */
export function notTakenText(n: GoodnotesNotTaken, t: Translate): string {
  return [
    n.strokes && t('goodnotes.report.strokes', { count: n.strokes }),
    n.texts && t('goodnotes.report.texts', { count: n.texts }),
    n.images && t('goodnotes.report.images', { count: n.images }),
    n.unknown && t('goodnotes.report.unknown', { count: n.unknown }),
    n.unreadablePages && t('goodnotes.report.unreadablePages', { count: n.unreadablePages }),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Ce qu'un carnet est devenu, en une phrase : statut, pages écrites, pages gardées… */
export function lineText(line: GoodnotesLine, t: Translate): string {
  const error = lineError(line.error);
  const parts = [
    line.status === 'failed' && error
      ? t('goodnotes.report.failedBecause', { reason: t(`goodnotes.report.errors.${error}`) })
      : t(`goodnotes.report.status.${line.status}`),
    line.status === 'created'
      ? t('goodnotes.report.pages', { count: line.pagesAdded })
      : line.pagesAdded && t('goodnotes.report.pagesAdded', { count: line.pagesAdded }),
    line.pagesUpdated && t('goodnotes.report.pagesUpdated', { count: line.pagesUpdated }),
    line.pagesKept && t('goodnotes.report.pagesKept', { count: line.pagesKept }),
    line.pagesDeleted && t('goodnotes.report.pagesDeleted', { count: line.pagesDeleted }),
    line.pagesMissing && t('goodnotes.report.pagesMissing', { count: line.pagesMissing }),
    line.pagesUnknown && t('goodnotes.report.pagesUnknown', { count: line.pagesUnknown }),
    line.backgroundsMissing &&
      t('goodnotes.report.backgroundsMissing', { count: line.backgroundsMissing }),
  ];
  return parts.filter(Boolean).join(' · ');
}
