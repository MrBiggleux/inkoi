/**
 * Graphiques d'un tableur vus depuis un autre document (#20) : la liste de ses graphiques, et les
 * données d'un graphique calculées sur tout le classeur. Module pur, testé dans `embed.test.ts`.
 */
import type { ChartSpec } from './model';
import { chartData, type ChartData } from './ops';
import { readWorkbook, workbookValues } from './workbook';

export interface SheetChartRef extends ChartSpec {
  /** Nom de la feuille qui porte le graphique. */
  sheet: string;
}

/** Graphiques de toutes les feuilles d'un tableur, dans l'ordre des onglets. */
export function sheetCharts(content: unknown, defaultName: (n: number) => string): SheetChartRef[] {
  return readWorkbook(content, defaultName).sheets.flatMap((sheet) =>
    sheet.charts.map((chart) => ({ ...chart, sheet: sheet.name })),
  );
}

/** Un graphique et ses données ; `null` s'il n'existe plus (supprimé dans le tableur). */
export function embeddedChart(
  content: unknown,
  chartId: string,
  defaultName: (n: number) => string,
): { chart: SheetChartRef; data: ChartData } | null {
  const workbook = readWorkbook(content, defaultName);
  const index = workbook.sheets.findIndex((s) => s.charts.some((c) => c.id === chartId));
  if (index < 0) return null;
  const sheet = workbook.sheets[index];
  const chart = sheet.charts.find((c) => c.id === chartId)!;
  const values = workbookValues(workbook)[index];
  return { chart: { ...chart, sheet: sheet.name }, data: chartData(chart.range, values) };
}
