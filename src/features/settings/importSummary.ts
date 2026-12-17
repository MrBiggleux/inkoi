import type { ImportReport } from '@/lib/archive';
import type { Translate } from '@/i18n';

/**
 * Ce que dit l'import d'une archive, en une ligne : les pages arrivées et celles qui étaient déjà
 * là, puis ce qu'il faut savoir des états Yjs (#647, #656). Une page ou un tableau blanc rangé
 * d'après ses états ne montre pas ce que porte l'archive, gardé dans ses versions ; un tableau
 * arrivé sans ses états reste en lecture seule ; un état illisible a été laissé de côté. Rien de
 * cela ne se passe en silence : `quiet` est faux dès qu'une de ces phrases est dite, et le message
 * ne s'annonce plus comme un simple succès.
 */
export function importSummary(
  report: ImportReport,
  t: Translate,
): { text: string; quiet: boolean } {
  const pages = report.pages
    ? t('settings.data.imported', { count: report.pages }) +
      (report.skipped ? `, ${t('settings.data.alreadyThere', { count: report.skipped })}` : '')
    : t('settings.data.nothingToImport');
  const notes = [
    report.pagesRealigned
      ? t('settings.data.pagesRealigned', { count: report.pagesRealigned })
      : null,
    report.whiteboardsAwaiting
      ? t('settings.data.whiteboardsAwaiting', { count: report.whiteboardsAwaiting })
      : null,
    report.whiteboardsRealigned
      ? t('settings.data.whiteboardsRealigned', { count: report.whiteboardsRealigned })
      : null,
    report.statesRejected.length
      ? t('settings.data.statesRejected', { count: report.statesRejected.length })
      : null,
  ].filter((note): note is string => note !== null);
  return { text: [pages, ...notes].join('. '), quiet: notes.length === 0 };
}
