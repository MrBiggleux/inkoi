import { PRINT } from '@/features/theme/contentColors';
import type { BookContent, BookOutline } from '@/lib/types';
import { layoutOf, pageSize } from './layout';

/**
 * Pages d'aperçu du moteur de démonstration (L1.5) : le navigateur n'a pas Typst, on dessine
 * donc des pages simplifiées (couverture, page de titre, table des matières, ouverture du
 * premier chapitre) aux dimensions et marges du livre. Chargé à la demande par `demo.ts`.
 */

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function sheet(width: number, height: number, body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}mm" height="${height}mm">` +
    `<rect width="${width}" height="${height}" fill="${PRINT.paper}"/>` +
    `<g fill="${PRINT.text}" font-family="Georgia, serif">${body}</g></svg>`
  );
}

const line = (x: number, y: number, w: number) =>
  `<rect x="${x}" y="${y}" width="${w}" height="1.4" fill="${PRINT.rule}"/>`;

export function demoBookPages(
  title: string,
  content: BookContent,
  outline: BookOutline,
  count: number,
): { pages: number; svg: string[] } {
  const layout = layoutOf(content);
  const [w, h] = pageSize(layout.format);
  const m = layout.margins;
  const centre = w / 2;
  const chapters = outline.parts.filter((p) => p.role === 'chapter' || p.role === 'part');
  const author = content.author ? escape(content.author) : '';
  const pages = [
    sheet(
      w,
      h,
      `<text x="${centre}" y="${h * 0.4}" font-size="9" font-weight="bold" text-anchor="middle">${escape(title)}</text>` +
        `<text x="${centre}" y="${h * 0.4 + 12}" font-size="5" text-anchor="middle">${author}</text>`,
    ),
    sheet(w, h, ''),
    sheet(
      w,
      h,
      `<text x="${centre}" y="${h * 0.3}" font-size="4.5" text-anchor="middle">${author}</text>` +
        `<text x="${centre}" y="${h * 0.3 + 12}" font-size="7" font-weight="bold" text-anchor="middle">${escape(title)}</text>`,
    ),
    sheet(
      w,
      h,
      chapters
        .slice(0, 20)
        .map(
          (c, i) =>
            `<text x="${m.inner}" y="${m.top + 10 + i * 6}" font-size="3.4">${escape(c.title)}</text>` +
            `<text x="${w - m.outer}" y="${m.top + 10 + i * 6}" font-size="3.4" text-anchor="end">${5 + i * 12}</text>`,
        )
        .join(''),
    ),
    sheet(
      w,
      h,
      `<text x="${centre}" y="${h * 0.24}" font-size="6" font-weight="bold" text-anchor="middle">${escape(chapters[0]?.title ?? title)}</text>` +
        Array.from({ length: 18 }, (_, i) =>
          line(
            m.inner + (i === 0 ? 4 : 0),
            h * 0.32 + i * 5.2,
            w - m.inner - m.outer - (i === 0 ? 4 : 0),
          ),
        ).join(''),
    ),
  ];
  // Environ 300 mots par page, plus les pages liminaires.
  const total = Math.max(pages.length, 6 + Math.ceil(outline.words / 300));
  return { pages: total, svg: pages.slice(0, count) };
}
