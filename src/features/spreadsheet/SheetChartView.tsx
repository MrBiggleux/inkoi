/** Vue du bloc `/Graphique de tableur` dans un document (nœud Tiptap : `editor/sheetChart.tsx`). */
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { BarChart3, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';
import { Chart } from './Chart';
import { embeddedChart, sheetCharts } from './embed';
import './sheet.css';
import { pageOpener } from '@/app/pageOpener';

/** Choix du tableur : ceux de l'espace, par titre. */
function SpreadsheetPicker({ onPick }: { onPick: (id: string) => void }) {
  const t = useT();
  // Liste entière puis filtre (un sélecteur qui rend un nouveau tableau ferait boucler Zustand 5).
  const pages = useWorkspace((s) => s.pages);
  const sheets = useMemo(() => pages.filter((p) => p.kind === 'spreadsheet'), [pages]);
  return (
    <div className="sheet-embed-picker">
      <p>
        <BarChart3 size={15} aria-hidden /> {t('spreadsheet.embed.chooseSheet')}
      </p>
      {sheets.length === 0 ? (
        <p className="hint">{t('spreadsheet.embed.noSpreadsheet')}</p>
      ) : (
        <div className="sheet-embed-choices">
          {sheets.map((p) => (
            <button key={p.id} type="button" className="btn small" onClick={() => onPick(p.id)}>
              <PageIcon kind={p.kind} icon={p.icon} size={14} /> {p.title || t('common.untitled')}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SheetChartView({ node, updateAttributes, editor, selected }: ReactNodeViewProps) {
  const t = useT();
  const pageId = node.attrs.pageId as string | null;
  const chartId = node.attrs.chartId as string | null;
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const revision = useWorkspace((s) => (pageId ? (s.revisions[pageId] ?? 0) : 0));
  const [content, setContent] = useState<unknown>(undefined);
  const editable = editor.isEditable;
  const defaultName = useCallback((n: number) => t('spreadsheet.sheets.defaultName', { n }), [t]);

  // Le tableur est relu quand il change (révision, date de modification) : le graphique suit.
  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    void backend.getPage(pageId).then(
      (p) => !cancelled && setContent(p.content),
      () => !cancelled && setContent(null),
    );
    return () => {
      cancelled = true;
    };
  }, [pageId, revision, summary?.updatedAt]);

  const charts = useMemo(
    () => (content === undefined ? [] : sheetCharts(content, defaultName)),
    [content, defaultName],
  );
  const found = useMemo(
    () => (chartId && content !== undefined ? embeddedChart(content, chartId, defaultName) : null),
    [content, chartId, defaultName],
  );

  // Premier graphique choisi d'office : le bloc montre aussitôt quelque chose. Astuce React :
  // modifier le document est un effet de bord, il a sa place dans un effet, pas dans le rendu.
  const first = charts[0]?.id;
  useEffect(() => {
    if (!chartId && first && editable) updateAttributes({ chartId: first });
  }, [chartId, first, editable, updateAttributes]);

  if (!pageId)
    return (
      <NodeViewWrapper className="sheet-embed picking" contentEditable={false}>
        <SpreadsheetPicker onPick={(id) => updateAttributes({ pageId: id, chartId: null })} />
      </NodeViewWrapper>
    );

  return (
    <NodeViewWrapper
      className={`sheet-embed${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="sheet-embed-head">
        <button
          type="button"
          className="sheet-embed-title"
          {...(pageId ? pageOpener(pageId) : {})}
          title={t('spreadsheet.embed.openPage')}
        >
          {summary && <PageIcon kind="spreadsheet" icon={summary.icon} size={16} />}
          {summary ? summary.title || t('common.untitled') : t('spreadsheet.embed.deleted')}
          {summary && <ExternalLink size={13} aria-hidden />}
        </button>
        <span className="spacer" />
        {editable && charts.length > 1 && (
          <Select
            aria-label={t('spreadsheet.embed.chart')}
            value={chartId ?? ''}
            options={charts.map((c) => ({
              value: c.id,
              label: `${c.title || t('spreadsheet.chart.defaultTitle')} · ${c.sheet}`,
            }))}
            onChange={(id) => updateAttributes({ chartId: id })}
          />
        )}
      </div>
      {found ? (
        <figure className="sheet-embed-chart">
          <figcaption>{found.chart.title}</figcaption>
          <Chart type={found.chart.type} data={found.data} />
        </figure>
      ) : (
        content !== undefined && (
          <p className="hint sheet-embed-missing">
            {summary && charts.length === 0
              ? t('spreadsheet.embed.noCharts')
              : t('spreadsheet.embed.missing')}
          </p>
        )
      )}
    </NodeViewWrapper>
  );
}
