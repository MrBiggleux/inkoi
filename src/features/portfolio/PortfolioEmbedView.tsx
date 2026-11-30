/** Vue du bloc `/Portfolio` dans un document (nœud Tiptap : `editor/portfolioEmbed.tsx`). */
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { ExternalLink, GalleryVerticalEnd, Plus } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { ITEM_KINDS, type ItemKind } from './model';
import { useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { currentPageId } from '@/features/editor/pageLinks';
import { pageOpener } from '@/app/pageOpener';

const PortfolioInline = lazy(() =>
  import('./PortfolioInline').then((m) => ({ default: m.PortfolioInline })),
);

/** Nombres d'éléments proposés pour le bloc. */
const LIMITS = ['6', '12', '24', '48'] as const;

function Picker({ onPick, onCreate }: { onPick: (id: string) => void; onCreate: () => void }) {
  const t = useT();
  // Liste entière puis filtre : un sélecteur qui renvoie un nouveau tableau ferait boucler le
  // rendu (Zustand 5).
  const pages = useWorkspace((s) => s.pages);
  const portfolios = useMemo(() => pages.filter((p) => p.kind === 'portfolio'), [pages]);
  return (
    <div className="pf-inline-picker">
      <p>
        <GalleryVerticalEnd size={15} aria-hidden /> {t('portfolio.embed.choose')}
      </p>
      <div className="pf-inline-choices">
        {portfolios.map((p) => (
          <button key={p.id} type="button" className="btn small" onClick={() => onPick(p.id)}>
            <PageIcon kind={p.kind} icon={p.icon} size={14} /> {p.title || t('portfolio.untitled')}
          </button>
        ))}
        <button type="button" className="btn small primary" onClick={onCreate}>
          <Plus size={14} aria-hidden /> {t('portfolio.embed.create')}
        </button>
      </div>
    </div>
  );
}

export function PortfolioEmbedView({
  node,
  updateAttributes,
  editor,
  selected,
}: ReactNodeViewProps) {
  const t = useT();
  const pageId = node.attrs.pageId as string | null;
  const kind = (node.attrs.kind as ItemKind | null) ?? null;
  const limit = Number(node.attrs.limit) || 12;
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const revision = useWorkspace((s) => (pageId ? (s.revisions[pageId] ?? 0) : 0));
  const open = useWorkspace((s) => s.open);
  const [page, setPage] = useState<Page | null>(null);
  const editable = editor.isEditable;

  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    void backend.getPage(pageId).then(
      (p) => !cancelled && setPage(p),
      () => !cancelled && setPage(null),
    );
    return () => {
      cancelled = true;
    };
    // `summary?.updatedAt` : relu quand le portfolio change dans sa page.
  }, [pageId, revision, summary?.updatedAt]);

  const create = async () => {
    const created = await useWorkspace
      .getState()
      .create(
        'portfolio',
        currentPageId(editor),
        { title: t('portfolio.embed.newTitle') },
        { open: false },
      );
    updateAttributes({ pageId: created.id });
  };

  if (!pageId)
    return (
      <NodeViewWrapper className="pf-inline empty" contentEditable={false}>
        <Picker onPick={(id) => updateAttributes({ pageId: id })} onCreate={() => void create()} />
      </NodeViewWrapper>
    );

  return (
    <NodeViewWrapper
      className={`pf-inline${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="pf-inline-head">
        <button
          type="button"
          className="pf-inline-title"
          {...(pageId ? pageOpener(pageId) : {})}
          title={t('portfolio.embed.openPage')}
        >
          {summary && <PageIcon kind="portfolio" icon={summary.icon} size={16} />}
          {summary ? summary.title || t('portfolio.untitled') : t('portfolio.embed.deleted')}
          {summary && <ExternalLink size={13} aria-hidden />}
        </button>
        <span className="spacer" />
        {editable && summary && (
          <>
            <Select<ItemKind | ''>
              aria-label={t('portfolio.filterKind')}
              value={kind ?? ''}
              options={(['', ...ITEM_KINDS] as const).map((k) => ({
                value: k,
                label: t(`portfolio.filters.${k || 'all'}`),
              }))}
              onChange={(k) => updateAttributes({ kind: k || null })}
            />
            <Select<(typeof LIMITS)[number]>
              aria-label={t('portfolio.count', { count: limit })}
              value={String(limit) as (typeof LIMITS)[number]}
              options={LIMITS.map((n) => ({
                value: n,
                label: t('portfolio.count', { count: Number(n) }),
              }))}
              onChange={(n) => updateAttributes({ limit: Number(n) })}
            />
          </>
        )}
      </div>
      {summary && page ? (
        <Suspense fallback={<div className="loading-bar" />}>
          <PortfolioInline page={page} kind={kind} limit={limit} onOpenPage={() => open(pageId)} />
        </Suspense>
      ) : summary ? (
        <div className="loading-bar" />
      ) : (
        <p className="faint">{t('portfolio.embed.deleted')}</p>
      )}
    </NodeViewWrapper>
  );
}
