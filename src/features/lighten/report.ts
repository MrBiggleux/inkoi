import type { useT } from '@/i18n';
import type { LightenReport, ReportedImage } from './lighten';

type Translate = ReturnType<typeof useT>;

/** « Page : image », l'image nommée par son texte de remplacement. */
export const imageName = (image: ReportedImage, t: Translate) =>
  t('settings.data.lighten.item', {
    title: image.title || t('common.untitled'),
    name: image.alt || t('settings.data.lighten.unnamedImage'),
  });

/**
 * Ce qu'un passage laisse à savoir en plus de son résultat, en phrases : images restées dans leur
 * page, métadonnées gardées, pages laissées telles quelles. Pour un message court (une page).
 */
export function reportDetails(report: LightenReport, t: Translate): string[] {
  const named = (images: ReportedImage[]) => images.map((image) => imageName(image, t)).join(', ');
  const lines: string[] = [];
  if (report.kept.length)
    lines.push(
      `${t('settings.data.lighten.kept', { count: report.kept.length })} ${named(report.kept)}.`,
    );
  if (report.metadataKept.length)
    lines.push(
      `${t('settings.data.lighten.metadataKept', { count: report.metadataKept.length })} ${named(report.metadataKept)}.`,
    );
  if (report.readOnly) lines.push(t('settings.data.lighten.readOnly', { count: report.readOnly }));
  if (report.evicted) lines.push(t('settings.data.lighten.evicted', { count: report.evicted }));
  if (report.busy.length)
    lines.push(
      `${t('settings.data.lighten.busy', { count: report.busy.length })} ${report.busy.map((title) => title || t('common.untitled')).join(', ')}.`,
    );
  return lines;
}
