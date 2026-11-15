import { useMemo, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import type { Page } from '@/lib/types';
import { ItemCard } from './ItemCard';
import type { ItemKind } from './model';
import { readPortfolio, visibleItems } from './ops';
import { Viewer } from './Viewer';
import './portfolio.css';

const NO_OP = () => {};

interface PortfolioInlineProps {
  page: Page;
  /** Type affiché seulement (images…), ou tous. */
  kind: ItemKind | null;
  /** Nombre d'éléments affichés au plus. */
  limit: number;
  onOpenPage: () => void;
}

/**
 * Portfolio affiché dans un document (bloc `/Portfolio`), en lecture : sa disposition, ses
 * premiers éléments, la visionneuse. Les modifications se font dans la page du portfolio.
 */
export function PortfolioInline({ page, kind, limit, onOpenPage }: PortfolioInlineProps) {
  const t = useT();
  const locale = useLocale();
  const [viewing, setViewing] = useState<number | null>(null);
  const read = useMemo(() => readPortfolio(page.content), [page.content]);
  const items = useMemo(
    () => (read.ok ? visibleItems(read.portfolio, { kind }, locale) : []),
    [read, kind, locale],
  );
  if (!read.ok)
    return (
      <p className="pf-message">
        {t(read.reason === 'invalid' ? 'portfolio.invalid' : 'portfolio.newer')}
      </p>
    );
  const shown = items.slice(0, limit);
  const open = (id: string) => setViewing(items.findIndex((i) => i.id === id));
  return (
    <>
      {shown.length === 0 ? (
        <p className="faint">{t('portfolio.empty')}</p>
      ) : (
        <div className={`pf-items layout-${read.portfolio.layout}`}>
          {shown.map((item) => (
            <ItemCard key={item.id} item={item} reorder={false} onOpen={open} onKeyDown={NO_OP} />
          ))}
        </div>
      )}
      {items.length > shown.length && (
        <p className="pf-inline-more">
          <button type="button" className="btn small ghost" onClick={onOpenPage}>
            {t('portfolio.embed.more', { count: items.length - shown.length })}
          </button>
        </p>
      )}
      <Viewer items={items} index={viewing} readOnly onIndex={setViewing} />
    </>
  );
}
