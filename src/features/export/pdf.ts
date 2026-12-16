import { t } from '@/i18n';
import { bulletPrefix, readBullet } from '@/features/journal/bullets';
import { solidHex } from '@/lib/color';
import type {
  Alignment,
  Content,
  ContentTable,
  ContentText,
  CustomTableLayout,
  TDocumentDefinitions,
  TableCell,
  TFontContainer,
} from 'pdfmake/interfaces';
import { hasOwnSize, pageSize, type PageSize } from '@/features/ink/pageSize';
import { PAGE_WIDTH } from '@/features/ink/strokes';
import { readNotebook } from '@/lib/notebook';
import {
  blockAlign,
  blockIndent,
  blockRuns,
  calcParts,
  cardTitle,
  linkPreviewParts,
  children,
  docBlocks,
  hasMark,
  scriptOf,
  headingLevel,
  highlightColor,
  isChecked,
  isInlineContainer,
  linkHref,
  orderedStart,
  paragraphVariant,
  safeHref,
  textColor,
  type PMNode,
  footnoteNumber,
  footnotesOf,
  plainText,
  type ExportFootnote,
} from './prosemirror';
import { imageLabel, imageParts } from './images';
import {
  isPdfSafeImage,
  pdfReadyImage,
  preparePdfImageMap,
  preparePdfImages,
  printPixels,
} from './pdfImages';
import { notebookSheets, type ImageData, type NotebookSvgOptions } from './svg';
import { sectionsOf, type TableData, type Tables } from './table';
import { solidOf, type PrintLook } from './printLook';
import { PRINT } from '@/features/theme/contentColors';

const ACCENT = PRINT.accent;
const TEXT = PRINT.text;
const MUTED = PRINT.muted;
const BORDER = PRINT.border;
const HEADER_FILL = PRINT.headerFill;
const HEADER_TEXT = PRINT.headerText;
const ZEBRA_FILL = PRINT.zebraFill;
const CODE_FILL = PRINT.codeFill;
const HIGHLIGHT_FILL = PRINT.highlight;
const QUOTE_TEXT = PRINT.quoteText;

/** A4 en points, marges de 18 mm. */
const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 51;

/** Roboto (police embarquée de pdfmake) n'a pas d'emoji : on les retire plutôt que d'afficher des carrés vides. */
export function pdfText(text: string): string {
  return text.replace(
    /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]|\u{FE0F}|\u{200D}|\u{20E3}/gu,
    '',
  );
}

/** Courier (police standard PDF) ne couvre que WinAnsi : sinon on garde Roboto. */
const WIN_ANSI = /^[\x20-\x7e\xa0-\xff\n\t–—‘’“”•…€]*$/;
const monoFont = (text: string) => (WIN_ANSI.test(text) ? 'Courier' : undefined);

const CHECKBOX_SVG = (checked: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="1" y="1" width="14" height="14" rx="3" ` +
  `fill="${checked ? ACCENT : PRINT.paper}" stroke="${ACCENT}" stroke-width="1.5"/>` +
  (checked
    ? `<path d="M4.5 8.5l2.4 2.4 4.8-5.2" fill="none" stroke="${PRINT.paper}" stroke-width="2" stroke-linecap="round" ` +
      `stroke-linejoin="round"/>`
    : '') +
  `</svg>`;

const CHECK_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M3 8.5l3.2 3.2L13 4.5" fill="none" ` +
  `stroke="${ACCENT}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function textToPdf(node: PMNode, extra: ContentText | object = {}): ContentText {
  const text = pdfText(node.text ?? '');
  const code = hasMark(node, 'code') || hasMark(node, 'math');
  const decoration = [
    ...(hasMark(node, 'underline') ? (['underline'] as const) : []),
    ...(hasMark(node, 'strike') ? (['lineThrough'] as const) : []),
  ];
  const href = linkHref(node);
  const link = href ? safeHref(href) : null;
  return {
    text,
    ...(hasMark(node, 'bold') && { bold: true }),
    ...(hasMark(node, 'italic') && { italics: true }),
    ...(scriptOf(node) === 'superscript' && { sup: true }),
    ...(scriptOf(node) === 'subscript' && { sub: true }),
    ...(code && { font: monoFont(text), fontSize: 9.5, background: CODE_FILL }),
    ...(hasMark(node, 'highlight') && {
      background: solidHex(highlightColor(node)) ?? HIGHLIGHT_FILL,
    }),
    ...(textColor(node) && { color: solidHex(textColor(node))! }),
    ...(link && { link, color: ACCENT, decoration: 'underline' as const }),
    ...(decoration.length &&
      !link && { decoration: decoration.length === 1 ? decoration[0] : [...decoration] }),
    ...extra,
  };
}

function inlineToPdf(nodes: PMNode[], extra: object = {}): ContentText[] {
  return nodes.flatMap((node): ContentText[] => {
    if (node.type === 'text') return [textToPdf(node, extra)];
    if (node.type === 'hardBreak') return [{ text: '\n' }];
    if (node.type === 'footnote') {
      // `footnote` : repère lu par `pageBreakBefore` pour savoir sur quelle page tombe l'appel.
      const n = footnoteNumber(node);
      return [{ text: String(n), sup: true, color: ACCENT, footnote: n } as ContentText];
    }
    return inlineToPdf(children(node), extra);
  });
}

/** Paragraphe : un texte vide garde sa hauteur de ligne. */
function paragraph(nodes: PMNode[], style = 'paragraph', extra: object = {}): Content {
  const runs = inlineToPdf(nodes, extra);
  return { text: runs.length ? runs : ' ', style };
}

function singleCellBox(
  stack: Content[],
  layout: CustomTableLayout,
  margin: [number, number, number, number],
): ContentTable {
  return { table: { widths: ['*'], body: [[{ stack }]] }, layout, margin };
}

const QUOTE_LAYOUT: CustomTableLayout = {
  hLineWidth: () => 0,
  vLineWidth: (i) => (i === 0 ? 2.5 : 0),
  vLineColor: () => ACCENT,
  paddingLeft: () => 12,
  paddingRight: () => 0,
  paddingTop: () => 2,
  paddingBottom: () => 2,
};

/** Décorations des blocs (#317) : barre Focus à gauche, fond Bloc. */
const FOCUS_LAYOUT: CustomTableLayout = {
  ...QUOTE_LAYOUT,
  vLineWidth: (i) => (i === 0 ? 3 : 0),
  vLineColor: () => PRINT.focusBar,
  paddingLeft: () => 12,
};
const BLOCK_LAYOUT: CustomTableLayout = {
  hLineWidth: () => 0,
  vLineWidth: () => 0,
  fillColor: () => PRINT.blockFill,
  paddingLeft: () => 12,
  paddingRight: () => 12,
  paddingTop: () => 8,
  paddingBottom: () => 4,
};
const CARD_LAYOUT: CustomTableLayout = {
  hLineWidth: () => 0.75,
  vLineWidth: () => 0.75,
  hLineColor: () => PRINT.cardBorder,
  vLineColor: () => PRINT.cardBorder,
  paddingLeft: () => 10,
  paddingRight: () => 10,
  paddingTop: () => 8,
  paddingBottom: () => 8,
};

/** Alignement et retrait d'un paragraphe ou d'un titre (#317). */
function formatOf(node: PMNode): {
  alignment?: Alignment;
  margin?: [number, number, number, number];
} {
  const align = blockAlign(node);
  const indent = blockIndent(node);
  return {
    ...(align !== 'left' ? { alignment: align } : {}),
    ...(indent ? { margin: [indent * 18, 0, 0, 6] as [number, number, number, number] } : {}),
  };
}

/** Blocs avec leurs décorations et les grilles de cartes de pages (#317). */
export function blocksToPdf(
  nodes: PMNode[],
  render = (node: PMNode) => blockToPdf(node),
): Content[] {
  return blockRuns(nodes).map((run): Content => {
    if (run.kind === 'block') return render(run.node);
    if (run.kind === 'decoration')
      return singleCellBox(
        blocksToPdf(run.nodes, render),
        run.decoration === 'focus' ? FOCUS_LAYOUT : BLOCK_LAYOUT,
        [0, 2, 0, 10],
      );
    // Cartes : lignes de `columns` cellules encadrées, séparées par une gouttière.
    const rows: Content[] = [];
    for (let i = 0; i < run.nodes.length; i += run.columns) {
      const cells: Content[] = run.nodes.slice(i, i + run.columns).map((n) => ({
        table: { widths: ['*'], body: [[{ text: pdfText(cardTitle(n)).trim(), bold: true }]] },
        layout: CARD_LAYOUT,
      }));
      while (cells.length < run.columns) cells.push({ text: '' });
      rows.push({ columns: cells, columnGap: 8, margin: [0, 0, 0, 8] });
    }
    return { stack: rows, margin: [0, 2, 0, 4] };
  });
}

const CODE_LAYOUT: CustomTableLayout = {
  hLineWidth: () => 0.75,
  vLineWidth: () => 0.75,
  hLineColor: () => PRINT.rule,
  vLineColor: () => PRINT.rule,
  fillColor: () => CODE_FILL,
  paddingLeft: () => 10,
  paddingRight: () => 10,
  paddingTop: () => 7,
  paddingBottom: () => 5,
};

/** Élément de liste : premier paragraphe, éventuels paragraphes et sous-listes. */
function itemToPdf(item: PMNode, depth: number, extra: object = {}): Content {
  const parts = children(item).map((child, i) => {
    if (child.type === 'paragraph')
      return paragraph(children(child), i === 0 ? 'listItem' : 'listItemNext', extra);
    return blockToPdf(child, depth + 1);
  });
  return parts.length === 1 ? parts[0] : { stack: parts };
}

function listToPdf(node: PMNode, depth: number): Content {
  const items = children(node);
  // Bullet journal (#113) : le signe de l'entrée dans la colonne de la case.
  if (node.type === 'bulletLog') {
    return {
      stack: items.map((item) => {
        const bullet = readBullet(item.attrs);
        const extra =
          bullet.state === 'cancelled' ? { color: MUTED, decoration: 'lineThrough' as const } : {};
        return {
          columns: [
            { text: bulletPrefix(bullet).trim(), width: 22, color: ACCENT, bold: true },
            { width: '*', stack: [itemToPdf(item, depth, extra)] },
          ],
          columnGap: 4,
        } as Content;
      }),
      margin: [0, 0, 0, depth === 0 ? 6 : 0],
    };
  }
  if (node.type === 'taskList') {
    return {
      stack: items.map((item) => {
        const done = isChecked(item);
        const extra = done ? { color: MUTED, decoration: 'lineThrough' as const } : {};
        return {
          columns: [
            { svg: CHECKBOX_SVG(done), width: 9, height: 9, margin: [0, 3.2, 0, 0] },
            { width: '*', stack: [itemToPdf(item, depth, extra)] },
          ],
          columnGap: 7,
        } as Content;
      }),
      margin: [0, 0, 0, depth === 0 ? 6 : 0],
    };
  }
  const list = items.map((item) => itemToPdf(item, depth));
  const margin: [number, number, number, number] = [depth === 0 ? 4 : 0, 0, 0, depth === 0 ? 6 : 0];
  if (node.type === 'orderedList')
    return { ol: list, start: orderedStart(node), markerColor: ACCENT, margin };
  const type = (['disc', 'circle', 'square'] as const)[depth % 3];
  return { ul: list, type, markerColor: ACCENT, margin };
}

export function blockToPdf(node: PMNode, depth = 0): Content {
  switch (node.type) {
    case 'paragraph': {
      const variant = paragraphVariant(node);
      const style =
        variant === 'strong'
          ? { bold: true }
          : variant === 'caption'
            ? { fontSize: 9, color: MUTED }
            : {};
      return { ...(paragraph(children(node)) as object), ...style, ...formatOf(node) } as Content;
    }
    case 'heading':
      return {
        text: inlineToPdf(children(node)),
        style: `h${headingLevel(node)}`,
        ...formatOf(node),
      };
    case 'pageCard':
      return blocksToPdf([node])[0];
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
    case 'bulletLog':
      return listToPdf(node, depth);
    case 'listItem':
    case 'taskItem':
    case 'bulletEntry':
      return listToPdf({ type: 'bulletList', content: [node] }, depth);
    case 'blockquote': {
      const stack = children(node).map((child) => blockToPdf(child, depth));
      // Pas de marge sous le dernier paragraphe : le filet s'arrête avec le texte.
      const last = stack.at(-1);
      if (last && typeof last === 'object' && !Array.isArray(last)) {
        stack[stack.length - 1] = { ...last, margin: 0 } as Content;
      }
      return {
        ...singleCellBox(stack, QUOTE_LAYOUT, [0, 2, 0, 10]),
        italics: true,
        color: QUOTE_TEXT,
      };
    }
    case 'codeBlock': {
      const code = children(node)
        .map((c) => c.text ?? '')
        .join('');
      const box = singleCellBox(
        [{ text: code || ' ', style: 'code', font: monoFont(code), preserveLeadingSpaces: true }],
        CODE_LAYOUT,
        [0, 2, 0, 10],
      );
      // Titre (nom de fichier) au-dessus, légende au-dessous (#291).
      const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      if (!title && !caption) return box;
      const stack: Content[] = [];
      if (title)
        stack.push({
          text: pdfText(title),
          bold: true,
          color: MUTED,
          fontSize: 9,
          margin: [0, 4, 0, 0],
        });
      stack.push(box);
      if (caption)
        stack.push({
          text: pdfText(caption),
          italics: true,
          color: MUTED,
          fontSize: 9,
          margin: [0, -6, 0, 10],
        });
      return { stack };
    }
    case 'pageBreak':
      return { text: '', pageBreak: 'after' };
    case 'horizontalRule': {
      // Séparateur dans un bloc (colonnes, encadré…) : son propre style seulement.
      const variant = typeof node.attrs?.variant === 'string' ? node.attrs.variant : undefined;
      const styled = dividerToPdf(variant, ACCENT);
      if (styled) return styled;
      return {
        canvas: [
          {
            type: 'line',
            x1: 0,
            y1: 0,
            x2: A4.width - 2 * MARGIN,
            y2: 0,
            lineWidth: 0.75,
            lineColor: BORDER,
          },
        ],
        margin: [0, 8, 0, 14],
      };
    }
    case 'jiraIssue':
    case 'githubIssue':
    case 'linkPreview': {
      const parts = linkPreviewParts(node);
      if (!parts) return { text: '' };
      return {
        stack: [
          paragraph(parts.title, 'paragraph', { margin: [0, 0, 0, 2] }),
          ...(parts.description.length
            ? [paragraph(parts.description, 'paragraph', { color: MUTED, margin: [0, 0, 0, 2] })]
            : []),
          { text: pdfText(parts.site), fontSize: 9, color: MUTED },
        ],
        margin: [0, 4, 0, 10],
      };
    }
    case 'calc': {
      const { expr, result } = calcParts(node);
      if (!expr) return { text: '' };
      return {
        text: [
          { text: pdfText(expr), font: monoFont(expr), fontSize: 10, background: CODE_FILL },
          { text: '  =  ', color: MUTED },
          { text: pdfText(result), bold: true, color: ACCENT },
        ],
        style: 'paragraph',
      };
    }
    case 'dataTable':
      return tableToPdf(node.attrs?.table as TableData);
    case 'image': {
      const image = imageParts(node);
      if (!image) return { text: '' };
      const caption = image.caption
        ? [
            {
              text: pdfText(image.caption),
              italics: true,
              color: MUTED,
              fontSize: 9,
              alignment: 'center' as const,
            },
          ]
        : [];
      // Pièce jointe absente ou illisible : son texte de remplacement, la légende gardée.
      if (image.src === null)
        return {
          stack: [
            { text: pdfText(imageLabel(image)), color: MUTED, alignment: 'center' },
            ...caption,
          ],
          margin: [0, 4, 0, 10],
          // Deux lignes : la légende ne part pas seule sur la page suivante.
          unbreakable: true,
        };
      // Dessin ou diagramme : SVG, que pdfmake sait tracer.
      if (image.src.startsWith('data:image/svg+xml;base64,')) {
        // Base64 de l'UTF-8 : les textes accentués d'un diagramme reviennent intacts.
        const bytes = Uint8Array.from(atob(image.src.split(',')[1]), (c) => c.charCodeAt(0));
        const svg = new TextDecoder().decode(bytes);
        return {
          stack: [
            { svg, width: ((A4.width - 2 * MARGIN) * image.width) / 100, alignment: 'center' },
            ...caption,
          ],
          margin: [0, 4, 0, 12],
        };
      }
      // pdfmake ne lit que le PNG et le JPEG, et un PNG transparent non préparé le bloquerait
      // (`pdfImages.ts`) : une image distante ou illisible devient un lien.
      if (!isPdfSafeImage(image.src))
        return {
          stack: [
            {
              text: pdfText(imageLabel(image)),
              link: safeHref(image.src) ?? undefined,
              color: ACCENT,
            },
            ...caption,
          ],
          margin: [0, 4, 0, 10],
        };
      return {
        stack: [
          {
            image: image.src,
            width: ((A4.width - 2 * MARGIN) * image.width) / 100,
            alignment: 'center',
          },
          ...caption,
        ],
        margin: [0, 4, 0, 12],
      };
    }
    case 'text':
    case 'hardBreak':
      return paragraph([node]);
    default:
      if (isInlineContainer(node)) return paragraph(children(node));
      return { stack: children(node).map((child) => blockToPdf(child, depth)) };
  }
}

const TABLE_LAYOUT: CustomTableLayout = {
  hLineWidth: () => 0.6,
  vLineWidth: () => 0.6,
  hLineColor: () => BORDER,
  vLineColor: () => BORDER,
  fillColor: (row) => (row === 0 ? HEADER_FILL : row % 2 === 0 ? ZEBRA_FILL : null),
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 4,
  paddingBottom: () => 4,
};

/** Au-delà de 6 colonnes, la page passe en paysage. */
export const isWideTable = (table: TableData) => table.headers.length > 6;

export function tableToPdf(table: TableData): Content {
  const width = Math.max(table.headers.length, ...table.rows.map((r) => r.length));
  if (width === 0) return { text: t('exporting.emptyTable'), italics: true, color: MUTED };
  const header: TableCell[] = Array.from({ length: width }, (_, i) => ({
    text: pdfText(table.headers[i] ?? ''),
    style: 'tableHeader',
    alignment: table.align?.[0]?.[i] ?? 'left',
  }));
  const body: TableCell[][] = table.rows.map((row, r) =>
    Array.from({ length: width }, (_, c): TableCell => {
      const text = row[c] ?? '';
      const alignment = table.align?.[r]?.[c] ?? 'left';
      if (text === '✓')
        return { svg: CHECK_SVG, width: 9, height: 9, alignment: 'center', margin: [0, 2, 0, 0] };
      return {
        text: pdfText(text),
        bold: table.bold?.[r]?.[c] || undefined,
        alignment,
        fillColor: table.fill?.[r]?.[c],
        color: table.ink?.[r]?.[c],
      };
    }),
  );
  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: Array.from({ length: width }, () => '*'),
      body: [header, ...body],
    },
    layout: TABLE_LAYOUT,
    style: 'table',
  };
}

/**
 * Feuille posée sur son arrière-plan (#315) : fond de page (teinte, première teinte d'un dégradé,
 * ou image intégrée) et feuille arrondie, dessinés sous le contenu de chaque page.
 */
function sheetBackground(look: PrintLook | undefined, landscape: boolean) {
  if (!look?.sheet && !look?.paper) return undefined;
  const w = landscape ? A4.height : A4.width;
  const h = landscape ? A4.width : A4.height;
  const paper = look.paper ?? PRINT.paper;
  if (!look.sheet) return () => ({ canvas: [{ type: 'rect', x: 0, y: 0, w, h, color: paper }] });
  const image = look.sheet.image;
  const inset = MARGIN / 2;
  const sheet = {
    type: 'rect',
    x: inset,
    y: inset,
    w: w - 2 * inset,
    h: h - 2 * inset,
    r: 12,
    color: paper,
    lineColor: PRINT.sheetBorder,
    lineWidth: 0.75,
  };
  // pdfmake n'accepte que des images JPEG ou PNG intégrées (et sûres, `pdfImages.ts`).
  if (image && isPdfSafeImage(image))
    return () => ({
      stack: [
        { image, width: w, height: h, absolutePosition: { x: 0, y: 0 } },
        { canvas: [sheet], absolutePosition: { x: 0, y: 0 } },
      ],
    });
  return () => ({
    canvas: [{ type: 'rect', x: 0, y: 0, w, h, color: solidOf(look.sheet!.backdrop) }, sheet],
  });
}

/**
 * Séparateur d'un style donné (#315, #316) : trait fin, trait, trait épais, tirets, points, motif ou
 * vague tracée à la main, à la couleur de l'accent ; `null` : le trait fin par défaut.
 */
function dividerToPdf(variant: string | undefined, color: string): Content | null {
  const width = A4.width - 2 * MARGIN;
  const line = (extra: Record<string, unknown>) => ({
    canvas: [{ type: 'line', x1: 0, y1: 0, x2: width, y2: 0, lineColor: color, ...extra }],
    margin: [0, 8, 0, 14],
  });
  switch (variant) {
    case 'line':
      return line({ lineWidth: 1.5 }) as Content;
    case 'thick':
      return line({ lineWidth: 3.5, lineCap: 'round' }) as Content;
    case 'dashed':
      return line({ lineWidth: 1.5, dash: { length: 5, space: 3 } }) as Content;
    case 'dots':
      return line({ lineWidth: 3, lineCap: 'round', dash: { length: 0.01, space: 16 } }) as Content;
    case 'pattern':
      return line({
        lineWidth: 2.4,
        lineCap: 'round',
        dash: { length: 0.01, space: 9 },
      }) as Content;
    case 'hand': {
      const points = Array.from({ length: Math.round(width / 4) + 1 }, (_, i) => {
        const x = Math.min(width, i * 4);
        return { x, y: 3 + Math.sin(x / 9) * 1.6 + Math.sin(x / 23) * 0.8 };
      });
      return {
        canvas: [{ type: 'polyline', points, lineWidth: 1.2, lineColor: color, lineCap: 'round' }],
        margin: [0, 6, 0, 12],
      };
    }
    default:
      return null;
  }
}

function baseDefinition(
  heading: string,
  content: Content[],
  landscape = false,
  look?: PrintLook,
  notes?: FootnoteLayout,
): TDocumentDefinitions {
  const width = (landscape ? A4.height : A4.width) - 2 * MARGIN;
  const background = sheetBackground(look, landscape);
  const pageNumber = (current: number, total: number): Content => ({
    text: `${current} / ${total}`,
    alignment: 'center',
    fontSize: 8.5,
    color: MUTED,
    margin: [0, notes ? 10 : 22, 0, 0],
  });
  return {
    ...(background ? { background: background as TDocumentDefinitions['background'] } : {}),
    pageSize: 'A4',
    pageOrientation: landscape ? 'landscape' : 'portrait',
    pageMargins: [MARGIN, MARGIN, MARGIN, MARGIN + 6 + (notes?.reserve ?? 0)],
    info: { title: heading, creator: 'Inkoi', producer: 'Inkoi' },
    footer: (current, total) => {
      const onPage = notes?.notes.filter(
        // Une note dont la page n'est pas connue va sur la dernière : jamais perdue.
        (note) => (notes.pages.get(note.n) ?? total) === current,
      );
      if (!onPage?.length) return pageNumber(current, total);
      return {
        stack: [
          {
            canvas: [
              { type: 'line', x1: 0, y1: 0, x2: 120, y2: 0, lineWidth: 0.5, lineColor: MUTED },
            ],
            margin: [0, 0, 0, 4],
          },
          ...onPage.map(({ n, content }): Content => ({
            text: [{ text: `${n} `, sup: true, color: ACCENT }, ...inlineToPdf(content)],
            fontSize: NOTE_SIZE,
            lineHeight: 1.25,
            margin: [0, 0, 0, 2],
          })),
          pageNumber(current, total),
        ],
        margin: [MARGIN, 8, MARGIN, 0],
      };
    },
    content: [
      { text: pdfText(heading).trim() || t('exporting.untitled'), style: 'title' },
      {
        canvas: [
          {
            type: 'line',
            x1: 0,
            y1: 0,
            x2: width,
            y2: 0,
            lineWidth: 1.5,
            lineColor: look?.accent ?? ACCENT,
          },
        ],
        margin: [0, 2, 0, 16],
      },
      ...content,
    ],
    defaultStyle: { font: 'Roboto', fontSize: 11, lineHeight: 1.3, color: look?.text ?? TEXT },
    styles: {
      title: { fontSize: 24, bold: true, color: look?.text ?? PRINT.title, lineHeight: 1.15 },
      h1: {
        fontSize: 20,
        bold: true,
        color: look?.text ?? PRINT.title,
        lineHeight: 1.15,
        margin: [0, 14, 0, 6],
      },
      h2: {
        fontSize: 16,
        bold: true,
        color: look?.text ?? PRINT.title,
        lineHeight: 1.15,
        margin: [0, 12, 0, 5],
      },
      h3: { fontSize: 13, bold: true, color: HEADER_TEXT, lineHeight: 1.15, margin: [0, 10, 0, 4] },
      paragraph: { margin: [0, 0, 0, 7] },
      listItem: { margin: [0, 0, 0, 3] },
      listItemNext: { margin: [0, 0, 0, 3] },
      code: { fontSize: 9.5, lineHeight: 1.25, color: PRINT.codeText },
      table: { fontSize: 9.5, lineHeight: 1.2, margin: [0, 2, 0, 10] },
      tableHeader: { bold: true, color: HEADER_TEXT },
    },
  };
}

/** Corps des notes en bas de page. */
const NOTE_SIZE = 8.5;

/** Notes d'un PDF en bas de page (L1.1) : page de chaque appel et place réservée en bas. */
export interface FootnoteLayout {
  notes: ExportFootnote[];
  /** Numéro de note → page de son appel (première passe de mise en page). */
  pages: ReadonlyMap<number, number>;
  /** Hauteur réservée sous le texte, la même sur chaque page (en points). */
  reserve: number;
}

/**
 * Hauteur des notes d'une page, estimée d'après leur longueur (Roboto en 8,5 pt : environ
 * 4,3 pt par caractère). Volontairement large : mieux vaut un peu de blanc qu'une note rognée.
 */
export function notesHeight(notes: ExportFootnote[], width = A4.width - 2 * MARGIN): number {
  if (!notes.length) return 0;
  const perLine = Math.max(20, Math.floor(width / (NOTE_SIZE * 0.52)));
  const lines = notes.reduce((sum, note) => {
    const text = note.content.map(plainText).join('');
    const breaks = note.content.filter((n) => n.type === 'hardBreak').length;
    return sum + Math.ceil((text.length + 3) / perLine) + breaks;
  }, 0);
  // Filet, marges entre notes, numéro de page.
  return 18 + lines * NOTE_SIZE * 1.3 + notes.length * 2 + 4;
}

/** Au-delà, les notes d'une page mangeraient la page : elles passent en fin de document. */
const MAX_RESERVE = A4.height * 0.4;

export function docToPdfDefinition(
  heading: string,
  content: unknown,
  look?: PrintLook,
  layout?: Omit<FootnoteLayout, 'notes'>,
): TDocumentDefinitions {
  // Séparateurs : leur style, sinon celui de la page ; couleur de l'accent de la page.
  const color = look?.accent ?? ACCENT;
  const blocks = docBlocks(content);
  const notes = footnotesOf(blocks);
  // Trop de notes pour le bas des pages : liste en fin de document, rien n'est rogné.
  const endnotes = notes.length > 0 && (layout?.reserve ?? 0) > MAX_RESERVE;
  return baseDefinition(
    heading,
    [
      ...blocksToPdf(blocks, (node) => {
        if (node.type !== 'horizontalRule') return blockToPdf(node);
        const variant =
          typeof node.attrs?.variant === 'string' ? node.attrs.variant : look?.divider;
        return dividerToPdf(variant, color) ?? blockToPdf(node);
      }),
      ...(endnotes ? endnotesToPdf(notes) : []),
    ],
    false,
    look,
    notes.length && !endnotes
      ? { notes, pages: layout?.pages ?? new Map(), reserve: layout?.reserve ?? 0 }
      : undefined,
  );
}

function endnotesToPdf(notes: ExportFootnote[]): Content[] {
  return [
    { text: t('exporting.footnotes'), style: 'h3' },
    ...notes.map(({ n, content }): Content => ({
      text: [{ text: `${n}. `, color: ACCENT }, ...inlineToPdf(content)],
      fontSize: 9.5,
      margin: [0, 0, 0, 3],
    })),
  ];
}

/**
 * PDF d'un document. Avec des notes, la mise en page se fait en plusieurs passes : la première
 * dit sur quelle page tombe chaque appel (`pageBreakBefore`, appelé pour chaque bloc mis en
 * page), la suivante réserve en bas des pages la place des notes et les y écrit. On recommence
 * tant que la place réservée déplace des appels d'une page à l'autre (quatre passes au plus ;
 * une note dont la page reste inconnue va sur la dernière page, jamais perdue).
 */
export async function docToPdfBlob(
  heading: string,
  content: unknown,
  look?: PrintLook,
  /** Rendu (remplaçable dans les tests pour lire les passes). */
  render: (definition: TDocumentDefinitions) => Promise<Blob> = pdfBlob,
): Promise<Blob> {
  // Images ramenées à la résolution d'impression, une seule fois pour toutes les passes.
  const paper = look?.paper ?? PRINT.paper;
  content = await preparePdfImages(content, A4.width - 2 * MARGIN, paper);
  if (look?.sheet?.image) {
    const image = await pdfReadyImage(look.sheet.image, printPixels(A4.height), PRINT.paper);
    look = { ...look, sheet: { ...look.sheet, image: image ?? undefined } };
  }
  const notes = footnotesOf(docBlocks(content));
  if (!notes.length) return render(docToPdfDefinition(heading, content, look));
  let layout = { pages: new Map<number, number>(), reserve: notesHeight(notes.slice(0, 1)) };
  let blob: Blob | null = null;
  for (let pass = 0; pass < 4; pass++) {
    const seen = new Map<number, number>();
    const definition = docToPdfDefinition(heading, content, look, layout);
    definition.pageBreakBefore = (node) => {
      const page = node.pageNumbers?.[0];
      const runs = Array.isArray(node.text) ? (node.text as { footnote?: number }[]) : [];
      for (const run of runs)
        if (typeof run?.footnote === 'number' && page && !seen.has(run.footnote))
          seen.set(run.footnote, page);
      return false;
    };
    blob = await render(definition);
    if (layout.reserve > MAX_RESERVE) return blob;
    const byPage = new Map<number, ExportFootnote[]>();
    for (const note of notes) {
      const page = seen.get(note.n) ?? -1;
      byPage.set(page, [...(byPage.get(page) ?? []), note]);
    }
    const reserve = Math.max(layout.reserve, ...[...byPage.values()].map((n) => notesHeight(n)));
    const stable =
      reserve === layout.reserve &&
      notes.every((note) => seen.get(note.n) === layout.pages.get(note.n));
    if (stable) return blob;
    layout = { pages: seen, reserve };
  }
  return blob!;
}

/** Page faite d'un tableau, ou de plusieurs feuilles (un titre par feuille). */
export function tableToPdfDefinition(heading: string, tables: Tables): TDocumentDefinitions {
  const sections = sectionsOf(tables);
  const content: Content[] = sections.flatMap((s) => [
    ...(s.name ? [{ text: s.name, style: 'h2' } as Content] : []),
    tableToPdf(s.table),
  ]);
  return baseDefinition(
    heading,
    content,
    sections.some((s) => isWideTable(s.table)),
  );
}

/** Le carnet a-t-il une page à taille propre (ADR 0022 §1) ? Sans, toutes ses pages sont des A4. */
const hasOwnSizes = (content: unknown) => readNotebook(content).pages.some(hasOwnSize);

/**
 * Feuille du PDF d'un carnet. Sans page à taille propre : un A4, comme avant le lot 3 de
 * l'ADR 0022. Sinon, la plus petite feuille qui contient chacune de ses pages : pdfmake (0.3) ne
 * donne qu'une taille de feuille à tout le document, et chaque feuille est ensuite ramenée à la
 * taille de sa page par pdf-lib (`notebookPdf`, `annotatedPdf`).
 */
function notebookSheet(
  content: unknown,
  sizes: readonly PageSize[],
): TDocumentDefinitions['pageSize'] {
  if (!hasOwnSizes(content)) return 'A4';
  return {
    width: Math.max(...sizes.map((size) => size.points.width)),
    height: Math.max(...sizes.map((size) => size.points.height)),
  };
}

/**
 * Carnet : une page du carnet par page du PDF (#2), chacune dessinée à sa taille en points, en
 * haut à gauche de sa feuille (ADR 0022 §5). Le PDF se produit par `notebookPdf` (ou
 * `annotatedPdf` pour un carnet annoté), qui met chaque feuille à la taille de sa page.
 */
export function notebookToPdfDefinition(
  heading: string,
  content: unknown,
  images?: ImageData,
  options?: NotebookSvgOptions,
): TDocumentDefinitions {
  // Décorations (#664) : dessinées pour pdfmake (police standard, images en couleurs et masque).
  const sheets = notebookSheets(content, images, { ...options, pdf: true });
  return {
    pageSize: notebookSheet(
      content,
      sheets.map((sheet) => sheet.size),
    ),
    pageMargins: [0, 0, 0, 0],
    info: { title: heading, creator: 'Inkoi', producer: 'Inkoi' },
    // Les textes SVG (ex. « TAB ») passent par une police standard : pdfmake ne sait pas y charger Roboto.
    content: sheets.map(({ body, size }, i) => ({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${size.height}">${body}</svg>`,
      width: size.points.width,
      height: size.points.height,
      font: 'Helvetica',
      ...(i < sheets.length - 1 && { pageBreak: 'after' as const }),
    })),
  };
}

/**
 * PDF d'un carnet sans fond PDF (ADR 0022 §5, lot 3) : pdfmake, puis, si une page porte sa
 * taille, chaque feuille ramenée à la taille de sa page par pdf-lib, chargé à ce moment-là. Un
 * carnet sans page à taille propre en sort tel que pdfmake l'écrit, comme avant le lot.
 */
export async function notebookPdf(
  definition: TDocumentDefinitions,
  content: unknown,
): Promise<Blob> {
  const blob = await pdfBlob(definition);
  if (!hasOwnSizes(content)) return blob;
  const { fitSheets } = await import('./pdfSheets');
  const bytes = await fitSheets(content, new Uint8Array(await blob.arrayBuffer()));
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/**
 * Page Diagramme (#124) : titre, puis le diagramme à la largeur de la page (paysage s'il est plus
 * large que haut), sans dépasser la hauteur.
 */
export function diagramToPdfDefinition(
  heading: string,
  diagram: { svg: string; width: number; height: number },
): TDocumentDefinitions {
  const landscape = diagram.width > diagram.height;
  const pageWidth = landscape ? A4.height : A4.width;
  const pageHeight = landscape ? A4.width : A4.height;
  const maxWidth = pageWidth - 2 * MARGIN;
  // Place du titre et de son espace en haut de page.
  const maxHeight = pageHeight - 2 * MARGIN - 40;
  const scale = Math.min(maxWidth / diagram.width, maxHeight / diagram.height, 1.5);
  return {
    pageSize: 'A4',
    pageOrientation: landscape ? 'landscape' : 'portrait',
    pageMargins: [MARGIN, MARGIN, MARGIN, MARGIN],
    info: { title: heading, creator: 'Inkoi', producer: 'Inkoi' },
    content: [
      { text: pdfText(heading), fontSize: 16, bold: true, margin: [0, 0, 0, 12] },
      {
        svg: diagram.svg,
        width: diagram.width * scale,
        height: diagram.height * scale,
        alignment: 'center',
        // Les textes SVG passent par une police standard (comme les carnets).
        font: 'Helvetica',
      },
    ],
  };
}

type PdfMake = typeof import('pdfmake/build/pdfmake');

let pdfMakeLoader: Promise<PdfMake> | null = null;

/** pdfmake (≈ 1 Mo avec les polices) n'est chargé qu'au premier export PDF. */
function loadPdfMake(): Promise<PdfMake> {
  pdfMakeLoader ??= (async () => {
    const [mod, vfs, courier, helvetica] = await Promise.all([
      import('pdfmake/build/pdfmake'),
      import('pdfmake/build/vfs_fonts'),
      import('pdfmake/build/standard-fonts/Courier'),
      import('pdfmake/build/standard-fonts/Helvetica'),
    ]);
    const pdfMake = (mod as unknown as { default?: PdfMake }).default ?? mod;
    pdfMake.addVirtualFileSystem(vfs.default);
    for (const container of [courier, helvetica]) {
      pdfMake.addFontContainer(
        ((container as { default?: unknown }).default ?? container) as TFontContainer,
      );
    }
    return pdfMake;
  })();
  return pdfMakeLoader;
}

/**
 * Images d'un carnet prêtes pour pdfmake (`pdfImages.ts`) : à la résolution d'impression de la
 * pleine largeur de la page la plus large (ADR 0022 : 841,89 points pour un A4 en paysage), au plus.
 */
export const notebookPdfImages = (images: ImageData, content: unknown) =>
  preparePdfImageMap(
    images,
    printPixels(
      Math.max(...readNotebook(content).pages.map((page) => pageSize(page).points.width)),
    ),
    PRINT.paper,
  );

export async function pdfBlob(definition: TDocumentDefinitions): Promise<Blob> {
  const pdfMake = await loadPdfMake();
  return pdfMake.createPdf(definition).getBlob();
}
