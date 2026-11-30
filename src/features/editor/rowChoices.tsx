import { PageIcon } from '@/components/PageIcon';
import { RowIcon } from '@/features/database/RowIcon';
import { t } from '@/i18n';
import type { RowHit } from '@/lib/pageLinks';
import type { PageSummary } from '@/lib/types';
import { normalize } from './floatingMenu';
import type { PageChoice } from './pageLinks';

/** Lignes proposées au plus par « [[ », après les pages. */
const ROW_CHOICES = 5;

/**
 * Lignes de base proposées pour « [[ » (ADR 0021 §5), parmi celles que l'index de recherche a
 * trouvées : seulement celles dont le **titre** porte ce qui est tapé. L'index cherche dans tout
 * le texte d'une ligne ; une ligne trouvée par une cellule ou par son contenu ne se reconnaîtrait
 * pas dans une liste de titres.
 */
export function rowChoices(hits: RowHit[], query: string, pages: PageSummary[]): PageChoice[] {
  const words = normalize(query.trim()).split(/\s+/u).filter(Boolean);
  const seen = new Set<string>();
  const found: PageChoice[] = [];
  for (const hit of hits) {
    const key = `${hit.pageId}/${hit.rowId}`;
    const title = normalize(hit.title);
    if (seen.has(key) || !words.every((word) => title.includes(word))) continue;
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
