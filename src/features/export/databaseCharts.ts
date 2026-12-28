import { chartCaption, chartWidget, readChart } from '@/features/dashboard/embed';
import { chartData, measureName } from '@/features/dashboard/format';
import type { Widget } from '@/features/dashboard/model';
import { currentLocale, t } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page, WidgetResult } from '@/lib/types';
import type { ResolvedChart } from './sheetCharts';

interface Node {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
}

/**
 * Document dont les blocs « Graphique de base » (#21) portent leurs chiffres (`attrs.resolved`,
 * comme les graphiques de tableur), calculés par le cœur au moment de l'export ou de
 * l'impression, tous en une demande. Un graphique incalculable (base supprimée…) ne laisse rien.
 */
export async function withDatabaseCharts(page: Page): Promise<Page> {
  if (page.kind !== 'document' || !JSON.stringify(page.content ?? null).includes('"databaseChart"'))
    return page;
  const widgets = new Map<Node, Widget>();
  const collect = (node: Node) => {
    if (node.type === 'databaseChart') {
      const widget = chartWidget(readChart(node.attrs), `chart-${widgets.size}`);
      if (widget?.query?.groupBy) widgets.set(node, widget);
    }
    node.content?.forEach(collect);
  };
  collect(page.content as Node);
  let results: WidgetResult[] = [];
  try {
    if (widgets.size) results = await backend.dashboardRun([...widgets.values()]);
  } catch {
    // L'export du document ne s'arrête pas pour un graphique : il sort sans lui.
  }
  const resolve = (node: Node): ResolvedChart | null => {
    const result = results.find((r) => r.id === widgets.get(node)?.id);
    if (!result || result.error) return null;
    const attrs = readChart(node.attrs);
    const name = measureName(attrs.op, result, t);
    return {
      title: chartCaption(attrs, result, t),
      data: chartData(result, name, attrs.bucket, t, currentLocale()),
    };
  };
  const visit = (node: Node): Node => {
    if (node.type === 'databaseChart')
      return { ...node, attrs: { ...node.attrs, resolved: resolve(node) } };
    return node.content ? { ...node, content: node.content.map(visit) } : node;
  };
  return { ...page, content: visit(page.content as Node) };
}
