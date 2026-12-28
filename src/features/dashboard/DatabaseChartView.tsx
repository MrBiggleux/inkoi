/** Vue du bloc « Graphique de base » d'un document (#21, nœud : `editor/databaseChart.tsx`). */
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { ExternalLink, Settings2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { pageOpener } from '@/app/pageOpener';
import { PageIcon } from '@/components/PageIcon';
import type { Property } from '@/features/database/model';
import { InlinePagePicker } from '@/features/editor/InlinePagePicker';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { PageSummary, WidgetResult } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { chartCaption, chartWidget, defaultChart, readChart, widgetChart } from './embed';
import { errorKey } from './format';
import type { Widget } from './model';
import { ChartBody } from './widgets';
import '@/features/spreadsheet/sheet.css';
import './dashboard.css';

const WidgetDialog = lazy(() =>
  import('./WidgetDialog').then((m) => ({ default: m.WidgetDialog })),
);

const isDatabase = (page: PageSummary) => page.kind === 'database';

export function DatabaseChartView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  selected,
}: ReactNodeViewProps) {
  const t = useT();
  // Un nœud ProseMirror est immuable : ses attributs ne changent d'identité que modifiés.
  const attrs = useMemo(() => readChart(node.attrs), [node.attrs]);
  const widget = useMemo(() => chartWidget(attrs), [attrs]);
  const { pageId } = attrs;
  const base = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const revision = useWorkspace((s) => (pageId ? (s.revisions[pageId] ?? 0) : 0));
  const hasBases = useWorkspace((s) => s.pages.some(isDatabase));
  const [result, setResult] = useState<WidgetResult | null>(null);
  const [editing, setEditing] = useState(false);
  const editable = editor.isEditable;

  // Recalculé par le cœur quand le réglage ou la base change (révision, date de modification).
  useEffect(() => {
    if (!widget?.query?.groupBy) return;
    let cancelled = false;
    void backend.dashboardRun([widget]).then(
      (list) => !cancelled && setResult(list[0] ?? null),
      () => !cancelled && setResult({ id: widget.id, error: 'failed' }),
    );
    return () => {
      cancelled = true;
    };
  }, [widget, revision, base?.updatedAt]);

  const pick = async (id: string) => {
    try {
      const content = (await backend.getPage(id)).content as { properties?: Property[] } | null;
      updateAttributes({ ...defaultChart(id, content?.properties ?? []) });
      // Le choix se referme : le focus revient au texte, il ne retombe pas sur la page.
      editor.commands.focus();
    } catch (error) {
      toast(describeError(error), 'error');
    }
  };

  if (!widget)
    return (
      <NodeViewWrapper className="block-ref picking" contentEditable={false}>
        <InlinePagePicker
          accept={isDatabase}
          label={t('dashboard.embed.choose')}
          none={t(hasBases ? 'editor.blockRef.noPage' : 'dashboard.editor.noBase')}
          onPick={(id) => void pick(id)}
          onCancel={() => {
            deleteNode();
            editor.commands.focus();
          }}
        />
      </NodeViewWrapper>
    );

  const title = base ? base.title || t('common.untitled') : t('dashboard.embed.deleted');
  const caption = result && !result.error ? chartCaption(attrs, result, t) : attrs.title;
  return (
    <NodeViewWrapper
      className={`sheet-embed${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="sheet-embed-head">
        <button
          type="button"
          className="sheet-embed-title"
          disabled={!base}
          title={t('dashboard.embed.openBase')}
          {...(base ? pageOpener(base.id) : {})}
        >
          {base && <PageIcon kind="database" icon={base.icon} size={16} />}
          {title}
          {base && <ExternalLink size={13} aria-hidden />}
        </button>
        <span className="spacer" />
        {editable && (
          <button
            type="button"
            className="icon-btn"
            aria-label={t('dashboard.embed.settings')}
            title={t('dashboard.embed.settings')}
            onClick={() => setEditing(true)}
          >
            <Settings2 size={15} aria-hidden />
          </button>
        )}
      </div>
      {!attrs.groupBy ? (
        <p className="hint sheet-embed-missing">{t('dashboard.embed.noGroup')}</p>
      ) : !result ? (
        <div className="loading-bar" />
      ) : result.error ? (
        <p className="hint sheet-embed-missing">{t(errorKey(result.error))}</p>
      ) : (
        <figure className="sheet-embed-chart database-chart">
          <figcaption>{caption}</figcaption>
          <ChartBody widget={{ ...widget, title: caption }} result={result} />
        </figure>
      )}
      {editing && (
        <Suspense fallback={null}>
          <WidgetDialog
            initial={widget}
            kind="chart"
            heading={t('dashboard.embed.settings')}
            onClose={() => setEditing(false)}
            onSave={(next) => {
              updateAttributes({ ...widgetChart(next as Widget) });
              setEditing(false);
            }}
          />
        </Suspense>
      )}
    </NodeViewWrapper>
  );
}
