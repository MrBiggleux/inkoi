import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { embeddedChart } from '@/features/spreadsheet/embed';
import type { ChartData } from '@/features/spreadsheet/ops';

/** Données d'un graphique de tableur résolues pour l'export (`attrs.resolved` du bloc). */
export interface ResolvedChart {
  title: string;
  data: ChartData;
}

interface Node {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
}

/**
 * Document dont les blocs « Graphique de tableur » (#20) portent les données de leur graphique,
 * lues dans le tableur au moment de l'export ou de l'impression (`attrs.resolved`). Chaque
 * tableur n'est lu qu'une fois. Rendu tel quel sans bloc de ce type.
 */
export async function withSheetCharts(page: Page): Promise<Page> {
  if (page.kind !== 'document' || !JSON.stringify(page.content ?? null).includes('"sheetChart"'))
    return page;
  const sources = new Map<string, Promise<unknown>>();
  const read = (id: string) => {
    let pending = sources.get(id);
    if (!pending) {
      pending = backend.getPage(id).then(
        (p) => p.content,
        () => null,
      );
      sources.set(id, pending);
    }
    return pending;
  };
  const defaultName = (n: number) => t('spreadsheet.sheets.defaultName', { n });
  const visit = async (node: Node): Promise<Node> => {
    if (node.type === 'sheetChart') {
      const pageId = node.attrs?.pageId;
      const chartId = node.attrs?.chartId;
      const found =
        typeof pageId === 'string' && typeof chartId === 'string'
          ? embeddedChart(await read(pageId), chartId, defaultName)
          : null;
      const resolved: ResolvedChart | null = found
        ? { title: found.chart.title, data: found.data }
        : null;
      return { ...node, attrs: { ...node.attrs, resolved } };
    }
    if (!node.content) return node;
    return { ...node, content: await Promise.all(node.content.map(visit)) };
  };
  return { ...page, content: await visit(page.content as Node) };
}
