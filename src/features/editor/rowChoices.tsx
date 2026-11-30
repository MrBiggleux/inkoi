import { PageIcon } from '@/components/PageIcon';
import { RowIcon } from '@/features/database/RowIcon';
import { t } from '@/i18n';
import type { RowHit } from '@/lib/pageLinks';
import type { PageSummary } from '@/lib/types';
import type { PageChoice } from './pageLinks';

/** Lignes proposées au plus par « [[ », après les pages : autant que le cœur en rend. */
export const ROW_CHOICES = 5;

/**
 * Lignes de base proposées pour « [[ » (ADR 0021 §5), telles que le cœur les a choisies
 * (`searchRows` : celles dont le **titre** porte chaque mot tapé, ADR 0006) : mises en forme de
 * choix, sans doublon, `ROW_CHOICES` au plus.
 */
export function rowChoices(hits: RowHit[], pages: PageSummary[]): PageChoice[] {
  const seen = new Set<string>();
  const found: PageChoice[] = [];
  for (const hit of hits) {
    const key = `${hit.pageId}/${hit.rowId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = pages.find((p) => p.id === hit.pageId);
    found.push({
      key,
      pageId: hit.pageId,
      rowId: hit.rowId,
      rowTitle: hit.title,
      title: hit.title || t('database.untitled'),
      hint: base ? base.title || t('editor.untitled') : undefined,
      icon: hit.icon ? (
        <RowIcon icon={hit.icon} size={16} />
      ) : (
        <PageIcon kind="database" icon={base?.icon ?? null} size={16} />
      ),
      group: t('editor.pages.rows'),
    });
    if (found.length === ROW_CHOICES) break;
  }
  return found;
}
