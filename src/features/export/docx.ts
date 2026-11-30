import { t } from '@/i18n';
import { bulletPrefix, readBullet } from '@/features/journal/bullets';
import { solidHex } from '@/lib/color';
import {
  AlignmentType,
  BorderStyle,
  PageBreak,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  type ILevelsOptions,
  type IRunOptions,
  type ParagraphChild,
  FootnoteReferenceRun,
} from 'docx';
import { imageLabel, imageParts, isEmbeddableImage } from './images';
import {
  calcParts,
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
  safeHref,
  textColor,
  type PMNode,
  blockAlign,
  blockIndent,
  blockRuns,
  cardTitle,
  paragraphVariant,
  type ExportAlign,
  type ExportDecoration,
  footnoteNumber,
  footnotesOf,
  type ExportFootnote,
} from './prosemirror';
import { sectionsOf, type TableData, type Tables } from './table';
import { PRINT } from '@/features/theme/contentColors';

// Couleurs sans « # » (format attendu par docx).
/** Couleur Word : `#rrggbb` → `RRGGBB`. */
const word = (hex: string) => hex.slice(1).toUpperCase();
const ACCENT = word(PRINT.accent);
const TEXT = word(PRINT.text);
const MUTED = word(PRINT.muted);
const BORDER = word(PRINT.border);
const HEADER_FILL = word(PRINT.headerFill);
const HEADER_TEXT = word(PRINT.headerText);
const CODE_FILL = word(PRINT.codeFill);
const HIGHLIGHT_FILL = word(PRINT.highlight);

const BODY_FONT = 'Calibri';
const MONO_FONT = 'Consolas';
const SYMBOL_FONT = 'Segoe UI Symbol';
/** Tailles en demi-points. */
const SIZE = { body: 22, small: 18, table: 19, code: 19, title: 52, h1: 40, h2: 32, h3: 26 };

/** A4 et marges de 18 mm, en twips (1/20 pt). */
const PAGE = { width: 11906, height: 16838, margin: 1020 };
/** Retrait d'un niveau de liste. */
const LIST_INDENT = 360;

const BULLETS = ['•', '◦', '▪'];
const ORDERED_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];

type Block = Paragraph | Table;

interface Context {
  depth: number;
  quote: boolean;
  /** Décoration Focus ou Bloc de l'ensemble en cours (#317). */
  decoration?: ExportDecoration;
}

/** Collecte des définitions de numérotation (une par liste numérotée pour relancer la numérotation). */
class Numbering {
  private ordered: { reference: string; levels: ILevelsOptions[] }[] = [];

  orderedReference(start: number): string {
    const reference = `ordered-${this.ordered.length + 1}`;
    const levels = Array.from({ length: 9 }, (_, level) => ({
      level,
      format: ORDERED_FORMATS[level % 3],
      text: `%${level + 1}.`,
      alignment: AlignmentType.START,
      start,
      style: { paragraph: { indent: { left: LIST_INDENT * (level + 1), hanging: LIST_INDENT } } },
    }));
    this.ordered.push({ reference, levels });
    return reference;
  }

  config() {
    const bullets = {
      reference: 'bullets',
      levels: Array.from({ length: 9 }, (_, level) => ({
        level,
        format: LevelFormat.BULLET,
        text: BULLETS[level % 3],
        alignment: AlignmentType.START,
        style: {
          paragraph: { indent: { left: LIST_INDENT * (level + 1), hanging: LIST_INDENT } },
          run: { color: ACCENT },
        },
      })),
    };
    return [bullets, ...this.ordered];
  }
}

function runOptions(node: PMNode): IRunOptions {
  const code = hasMark(node, 'code') || hasMark(node, 'math');
  const color = solidHex(textColor(node))?.slice(1);
  const highlight = solidHex(highlightColor(node))?.slice(1) ?? HIGHLIGHT_FILL;
  return {
    text: node.text ?? '',
    bold: hasMark(node, 'bold') || undefined,
    italics: hasMark(node, 'italic') || undefined,
    strike: hasMark(node, 'strike') || undefined,
    underline: hasMark(node, 'underline') ? {} : undefined,
    superScript: scriptOf(node) === 'superscript' || undefined,
    subScript: scriptOf(node) === 'subscript' || undefined,
    font: code ? MONO_FONT : undefined,
    size: code ? SIZE.code : undefined,
    color,
    shading: hasMark(node, 'highlight')
      ? { type: ShadingType.CLEAR, color: 'auto', fill: highlight }
      : code
        ? { type: ShadingType.CLEAR, color: 'auto', fill: CODE_FILL }
        : undefined,
  };
}

function inlineRuns(nodes: PMNode[], extra: IRunOptions = {}): ParagraphChild[] {
  const runs: ParagraphChild[] = [];
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      runs.push(new TextRun({ break: 1 }));
    } else if (node.type === 'footnote') {
      // Vraie note de Word (L1.1) : Word la place en bas de page et la renumérote seul.
      runs.push(new FootnoteReferenceRun(footnoteNumber(node)));
    } else if (node.type === 'text') {
      const href = linkHref(node);
      const safe = href && safeHref(href);
      if (safe) {
        const run = new TextRun({ ...runOptions(node), ...extra, color: ACCENT, underline: {} });
        runs.push(new ExternalHyperlink({ link: safe, children: [run] }));
      } else {
        runs.push(new TextRun({ ...runOptions(node), ...extra }));
      }
    } else {
      runs.push(...inlineRuns(children(node), extra));
    }
  }
  return runs;
}

const quoteStyle = (ctx: Context) => (ctx.quote ? 'Quote' : undefined);

const ALIGNMENTS: Record<ExportAlign, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
};

/** Alignement, retrait (#317) et décoration d'un paragraphe ou d'un titre. */
function formatOptions(node: PMNode, ctx: Context) {
  const indent = blockIndent(node);
  const decoration = ctx.decoration;
  return {
    alignment: ALIGNMENTS[blockAlign(node)],
    ...(indent ? { indent: { left: indent * LIST_INDENT } } : {}),
    ...(decoration === 'focus'
      ? {
          border: {
            left: { style: BorderStyle.SINGLE, size: 18, color: word(PRINT.focusBar), space: 10 },
          },
        }
      : decoration === 'block'
        ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: word(PRINT.blockFill) } }
        : {}),
  };
}

/** Blocs avec leurs décorations et les cartes de pages (une ligne encadrée par carte). */
function blocksToDocx(nodes: PMNode[], ctx: Context, numbering: Numbering): Block[] {
  return blockRuns(nodes).flatMap((run) => {
    if (run.kind === 'block') return blockToDocx(run.node, ctx, numbering);
    if (run.kind === 'decoration')
      return blocksToDocx(run.nodes, { ...ctx, decoration: run.decoration }, numbering);
    const border = { style: BorderStyle.SINGLE, size: 6, color: word(PRINT.cardBorder), space: 6 };
    return run.nodes.map(
      (n) =>
        new Paragraph({
          border: { top: border, bottom: border, left: border, right: border },
          spacing: { after: 120 },
          children: [new TextRun({ text: cardTitle(n), bold: true })],
        }),
    );
  });
}

/** `trailing` : le dernier paragraphe de la liste prend l'espacement normal d'un paragraphe. */
function listBlocks(list: PMNode, ctx: Context, numbering: Numbering, trailing = true): Block[] {
  const blocks: Block[] = [];
  const reference =
    list.type === 'orderedList' ? numbering.orderedReference(orderedStart(list)) : 'bullets';
  // Bullet journal (#113) : comme une tâche, le signe de l'entrée à la place de la case.
  const bujo = list.type === 'bulletLog';
  const task = list.type === 'taskList' || bujo;
  const left = LIST_INDENT * (ctx.depth + 1);
  const items = children(list);
  items.forEach((item, n) => {
    const bullet = bujo ? readBullet(item.attrs) : null;
    const done = bullet ? bullet.state === 'cancelled' : task && isChecked(item);
    const parts = children(item);
    parts.forEach((child, i) => {
      const last = trailing && n === items.length - 1 && i === parts.length - 1;
      const spacing = { after: last ? 140 : 60 };
      if (child.type.endsWith('List')) {
        blocks.push(...listBlocks(child, { ...ctx, depth: ctx.depth + 1 }, numbering, last));
      } else if (child.type !== 'paragraph' && !isInlineContainer(child)) {
        blocks.push(...blockToDocx(child, ctx, numbering));
      } else if (i === 0 && !task) {
        blocks.push(
          new Paragraph({
            style: quoteStyle(ctx),
            numbering: { reference, level: Math.min(ctx.depth, 8) },
            spacing,
            children: inlineRuns(children(child)),
          }),
        );
      } else {
        // Tâche : case ☐ / ☑ suivie d'une tabulation ; paragraphe suivant d'un élément : simple retrait.
        const box = task && i === 0;
        // U+FE0E : présentation texte (sinon ☑ s'affiche en emoji coloré).
        const symbol = new TextRun({
          text: bullet ? bulletPrefix(bullet).trim() : done ? '☑\uFE0E' : '☐\uFE0E',
          font: SYMBOL_FONT,
          color: ACCENT,
        });
        const prefix = box ? [symbol, new TextRun({ children: [new Tab()] })] : [];
        blocks.push(
          new Paragraph({
            style: quoteStyle(ctx),
            indent: { left, hanging: box ? LIST_INDENT : 0 },
            tabStops: [{ type: 'left', position: left }],
            spacing,
            children: [
              ...prefix,
              ...inlineRuns(children(child), done ? { color: MUTED, strike: true } : {}),
            ],
          }),
        );
      }
    });
  });
  return blocks;
}

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];

function blockToDocx(node: PMNode, ctx: Context, numbering: Numbering): Block[] {
  switch (node.type) {
    case 'paragraph': {
      const variant = paragraphVariant(node);
      const extra =
        variant === 'strong'
          ? { bold: true }
          : variant === 'caption'
            ? { size: SIZE.small, color: MUTED }
            : {};
      return [
        new Paragraph({
          style: quoteStyle(ctx),
          ...formatOptions(node, ctx),
          children: inlineRuns(children(node), extra),
        }),
      ];
    }
    case 'heading':
      return [
        new Paragraph({
          heading: HEADINGS[headingLevel(node) - 1],
          ...formatOptions(node, ctx),
          children: inlineRuns(children(node)),
        }),
      ];
    case 'pageCard':
      return blocksToDocx([node], ctx, numbering);
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return listBlocks(node, ctx, numbering);
    case 'bulletLog':
      return listBlocks(node, ctx, numbering);
    case 'listItem':
    case 'taskItem':
    case 'bulletEntry':
      return listBlocks({ type: 'bulletList', content: [node] }, ctx, numbering);
    case 'blockquote':
      return children(node).flatMap((child) =>
        blockToDocx(child, { ...ctx, quote: true }, numbering),
      );
    case 'codeBlock': {
      const lines = children(node)
        .map((c) => c.text ?? '')
        .join('')
        .split('\n');
      // Titre (nom de fichier) au-dessus, légende au-dessous (#291).
      const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      return [
        ...(title
          ? [
              new Paragraph({
                spacing: { after: 40 },
                children: [new TextRun({ text: title, bold: true, color: MUTED, size: SIZE.code })],
              }),
            ]
          : []),
        new Paragraph({
          style: 'Code',
          children: lines.map(
            (line, i) => new TextRun({ text: line, break: i > 0 ? 1 : undefined }),
          ),
        }),
        ...(caption
          ? [
              new Paragraph({
                spacing: { after: 200 },
                children: [
                  new TextRun({ text: caption, italics: true, color: MUTED, size: SIZE.code }),
                ],
              }),
            ]
          : []),
      ];
    }
    case 'pageBreak':
      return [new Paragraph({ children: [new PageBreak()] })];
    case 'horizontalRule': {
      // Style du séparateur (#316) : trait de bas de paragraphe, plus ou moins marqué.
      const variant = node.attrs?.variant;
      const border =
        variant === 'thick'
          ? { style: BorderStyle.SINGLE, size: 18, color: ACCENT }
          : variant === 'dashed'
            ? { style: BorderStyle.DASHED, size: 8, color: ACCENT }
            : variant === 'dots' || variant === 'pattern'
              ? { style: BorderStyle.DOTTED, size: 12, color: ACCENT }
              : variant === 'line' || variant === 'hand'
                ? { style: BorderStyle.SINGLE, size: 10, color: ACCENT }
                : { style: BorderStyle.SINGLE, size: 6, color: BORDER };
      return [
        new Paragraph({
          border: { bottom: { ...border, space: 1 } },
          spacing: { before: 120, after: 240 },
          children: [],
        }),
      ];
    }
    case 'jiraIssue':
    case 'githubIssue':
    case 'linkPreview': {
      const parts = linkPreviewParts(node);
      if (!parts) return [];
      return [
        new Paragraph({
          style: quoteStyle(ctx),
          spacing: { before: 120 },
          children: inlineRuns(parts.title),
        }),
        ...(parts.description.length
          ? [
              new Paragraph({
                style: quoteStyle(ctx),
                children: inlineRuns(parts.description, { color: MUTED }),
              }),
            ]
          : []),
        new Paragraph({
          style: quoteStyle(ctx),
          spacing: { after: 160 },
          children: [new TextRun({ text: parts.site, size: SIZE.code, color: MUTED })],
        }),
      ];
    }
    case 'calc': {
      const { expr, result } = calcParts(node);
      if (!expr) return [];
      return [
        new Paragraph({
          style: quoteStyle(ctx),
          children: [
            new TextRun({
              text: expr,
              font: MONO_FONT,
              size: SIZE.code,
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: CODE_FILL },
            }),
            new TextRun({ text: ' = ' }),
            new TextRun({ text: result, bold: true, color: ACCENT }),
          ],
        }),
      ];
    }
    case 'dataTable':
      return tableBlocks(node.attrs?.table as TableData, PAGE.width - 2 * PAGE.margin);
    case 'image':
      return imageBlocks(node);
    case 'text':
    case 'hardBreak':
      return [new Paragraph({ style: quoteStyle(ctx), children: inlineRuns([node]) })];
    default:
      if (isInlineContainer(node)) {
        return [new Paragraph({ style: quoteStyle(ctx), children: inlineRuns(children(node)) })];
      }
      return children(node).flatMap((child) => blockToDocx(child, ctx, numbering));
  }
}

/** Largeur utile de la page, en pixels (1 px = 15 twips). */
const CONTENT_PX = (PAGE.width - 2 * PAGE.margin) / 15;

/**
 * Image intégrée (PNG, JPEG) à sa largeur relative, légende dessous ; lien pour une image
 * distante, texte de remplacement pour une pièce jointe absente.
 */
function imageBlocks(node: PMNode): Block[] {
  const image = imageParts(node);
  if (!image) return [];
  const caption = image.caption
    ? [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 200 },
          children: [
            new TextRun({ text: image.caption, italics: true, color: MUTED, size: SIZE.code }),
          ],
        }),
      ]
    : [];
  if (image.src === null) {
    return [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: imageLabel(image), color: MUTED })],
      }),
      ...caption,
    ];
  }
  if (!isEmbeddableImage(image.src)) {
    const href = safeHref(image.src);
    const label = new TextRun({ text: imageLabel(image), color: ACCENT });
    return [
      new Paragraph({
        children: [href ? new ExternalHyperlink({ link: href, children: [label] }) : label],
      }),
      ...caption,
    ];
  }
  const [header, base64] = image.src.split(',');
  const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const width = Math.round((CONTENT_PX * image.width) / 100);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: caption.length ? 60 : 200 },
      children: [
        new ImageRun({
          type: /png/i.test(header) ? 'png' : 'jpg',
          data,
          transformation: { width, height: Math.round(width * (image.ratio ?? 0.6)) },
          altText: {
            name: image.alt || t('exporting.image'),
            description: image.caption || image.alt,
            title: image.alt,
          },
        }),
      ],
    }),
    ...caption,
  ];
}

const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: BORDER };
const CELL_BORDERS = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder };

/** Au-delà de 6 colonnes, la page passe en paysage. */
export const isWideTable = (table: TableData) => table.headers.length > 6;

function tableBlocks(table: TableData, contentWidth: number): Block[] {
  const width = Math.max(table.headers.length, ...table.rows.map((r) => r.length));
  if (width === 0) {
    return [
      new Paragraph({
        children: [new TextRun({ text: t('exporting.emptyTable'), color: MUTED, italics: true })],
      }),
    ];
  }
  const colWidth = Math.floor(contentWidth / width);
  const cell = (
    text: string,
    opts: { header?: boolean; bold?: boolean; align?: string; fill?: string; ink?: string },
  ) =>
    new TableCell({
      borders: CELL_BORDERS,
      shading: opts.header
        ? { type: ShadingType.CLEAR, color: 'auto', fill: HEADER_FILL }
        : opts.fill
          ? { type: ShadingType.CLEAR, color: 'auto', fill: word(opts.fill) }
          : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      width: { size: colWidth, type: WidthType.DXA },
      children: text.split(/\r?\n/).map(
        (line) =>
          new Paragraph({
            spacing: { after: 0, line: 252 },
            alignment:
              opts.align === 'right'
                ? AlignmentType.RIGHT
                : opts.align === 'center'
                  ? AlignmentType.CENTER
                  : undefined,
            children: [
              new TextRun({
                text: line,
                size: SIZE.table,
                bold: opts.header || opts.bold || undefined,
                color: opts.header ? HEADER_TEXT : opts.ink ? word(opts.ink) : undefined,
              }),
            ],
          }),
      ),
    });
  const header = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: Array.from({ length: width }, (_, i) =>
      cell(table.headers[i] ?? '', { header: true, align: table.align?.[0]?.[i] }),
    ),
  });
  const rows = table.rows.map(
    (row, r) =>
      new TableRow({
        cantSplit: true,
        children: Array.from({ length: width }, (_, c) =>
          cell(row[c] ?? '', {
            bold: table.bold?.[r]?.[c],
            align: table.align?.[r]?.[c],
            fill: table.fill?.[r]?.[c],
            ink: table.ink?.[r]?.[c],
          }),
        ),
      }),
  );
  return [
    new Table({
      rows: [header, ...rows],
      width: { size: colWidth * width, type: WidthType.DXA },
      columnWidths: Array.from({ length: width }, () => colWidth),
      layout: TableLayoutType.FIXED,
    }),
  ];
}

function buildDocument(
  heading: string,
  body: Block[],
  numbering: Numbering,
  landscape = false,
  footnotes: ExportFootnote[] = [],
): Document {
  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            children: [PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES],
            size: SIZE.small,
            color: MUTED,
          }),
        ],
      }),
    ],
  });
  return new Document({
    title: heading,
    creator: 'Inkoi',
    styles: {
      default: {
        document: {
          run: { font: BODY_FONT, size: SIZE.body, color: TEXT },
          paragraph: { spacing: { after: 140, line: 288 } },
        },
        title: {
          run: { font: BODY_FONT, size: SIZE.title, bold: true, color: word(PRINT.title) },
          paragraph: {
            spacing: { after: 320 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: ACCENT, space: 6 } },
          },
        },
        heading1: {
          run: { font: BODY_FONT, size: SIZE.h1, bold: true, color: word(PRINT.title) },
          paragraph: { spacing: { before: 360, after: 140 }, keepNext: true },
        },
        heading2: {
          run: { font: BODY_FONT, size: SIZE.h2, bold: true, color: word(PRINT.title) },
          paragraph: { spacing: { before: 300, after: 120 }, keepNext: true },
        },
        heading3: {
          run: { font: BODY_FONT, size: SIZE.h3, bold: true, color: HEADER_TEXT },
          paragraph: { spacing: { before: 240, after: 100 }, keepNext: true },
        },
        hyperlink: { run: { color: ACCENT, underline: {} } },
      },
      paragraphStyles: [
        {
          id: 'Code',
          name: 'Code',
          basedOn: 'Normal',
          run: { font: MONO_FONT, size: SIZE.code },
          paragraph: {
            spacing: { before: 60, after: 200, line: 264 },
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: CODE_FILL },
            border: {
              top: { style: BorderStyle.SINGLE, size: 4, color: word(PRINT.rule), space: 6 },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: word(PRINT.rule), space: 6 },
              left: { style: BorderStyle.SINGLE, size: 4, color: word(PRINT.rule), space: 6 },
              right: { style: BorderStyle.SINGLE, size: 4, color: word(PRINT.rule), space: 6 },
            },
            indent: { left: 120, right: 120 },
          },
        },
        {
          id: 'Quote',
          name: 'Quote',
          basedOn: 'Normal',
          run: { italics: true, color: word(PRINT.quoteText) },
          paragraph: {
            indent: { left: 360 },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: ACCENT, space: 10 } },
          },
        },
      ],
    },
    numbering: { config: numbering.config() },
    footnotes: Object.fromEntries(
      footnotes.map(({ n, content }) => [
        n,
        { children: [new Paragraph({ children: inlineRuns(content) })] },
      ]),
    ),
    sections: [
      {
        properties: {
          page: {
            size: landscape
              ? { width: PAGE.width, height: PAGE.height, orientation: PageOrientation.LANDSCAPE }
              : { width: PAGE.width, height: PAGE.height },
            margin: {
              top: PAGE.margin,
              bottom: PAGE.margin,
              left: PAGE.margin,
              right: PAGE.margin,
            },
          },
        },
        footers: { default: footer },
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(heading)] }),
          ...body,
        ],
      },
    ],
  });
}

export function docToDocx(heading: string, content: unknown): Document {
  const numbering = new Numbering();
  const blocks = docBlocks(content);
  const body = blocksToDocx(blocks, { depth: 0, quote: false }, numbering);
  return buildDocument(heading, body, numbering, false, footnotesOf(blocks));
}

/** Document fait d'un tableau, ou de plusieurs feuilles (un titre par feuille). */
export function tableToDocx(heading: string, tables: Tables): Document {
  const sections = sectionsOf(tables);
  const landscape = sections.some((s) => isWideTable(s.table));
  const contentWidth = (landscape ? PAGE.height : PAGE.width) - 2 * PAGE.margin;
  const blocks = sections.flatMap((s) => [
    ...(s.name
      ? [new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(s.name)] })]
      : []),
    ...tableBlocks(s.table, contentWidth),
  ]);
  return buildDocument(heading, blocks, new Numbering(), landscape);
}

export async function docxBlob(document: Document): Promise<Blob> {
  return Packer.toBlob(document);
}
