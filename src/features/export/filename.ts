import { t } from '@/i18n';
import type { Page } from '@/lib/types';

/** Titre affiché en tête d'export : emoji éventuel + titre (ou « Sans titre » dans la langue courante). */
export function pageHeading(page: Pick<Page, 'title' | 'icon'>): string {
  const title = page.title.trim() || t('exporting.untitled');
  return page.icon ? `${page.icon} ${title}` : title;
}

/** « Réunion d'équipe ! » → « reunion-d-equipe » (sans accents, sûr pour tous les systèmes de fichiers). */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return slug || t('exporting.untitledFile');
}

export function exportFilename(title: string, extension: string): string {
  return `${slugify(title)}.${extension}`;
}
