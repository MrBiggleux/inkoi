import katex from 'katex';
import { t } from '@/i18n';
import { highlightHtml } from '@/lib/highlight';
import type { PageSize } from '@/features/ink/pageSize';
import { PAGE_WIDTH } from '@/features/ink/strokes';
import type { Page } from '@/lib/types';
import { bulletPrefix, readBullet } from '@/features/journal/bullets';
import { escapeHtml } from './escape';
import { pageHeading } from './filename';
import { imageLabel, imageParts } from './images';
import {
  blockAlign,
  blockFont,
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
  footnoteNumber,
  footnotesOf,
  gradientOf,
  type PMNode,
} from './prosemirror';
import { isDividerVariant } from '@/features/editor/pageLayout';
import { dividerCss, lookCss, type PrintLook } from './printLook';
import { DECOR_STYLES, decorationsHtml, type DecorImages } from './decorations';
import { notebookSheets, type ImageData } from './svg';
import { databaseDocument, pageTables, sectionsOf, type TableData, type Tables } from './table';
import { PRINT, translucent } from '@/features/theme/contentColors';
import { EMOJI, gradientCss, readGradient } from '@/features/theme/gradients';
import { FONT_STACKS, type FontStack } from '@/features/theme/tokens';

export const ACCENT = PRINT.accent;

function mathMl(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, { displayMode, output: 'mathml', throwOnError: false });
  } catch {
    return `<code>${escapeHtml(latex)}</code>`;
  }
}

/** Texte en dégradé ; un lecteur qui ne sait pas le peindre garde la couleur unie. */
function gradientToHtml(html: string, value: string, color: string | null): string {
  const css = gradientCss(readGradient(value)!);
  const clip = '-webkit-background-clip: text; background-clip: text';
  const fill = '-webkit-text-fill-color';
  const text = html.replace(EMOJI, (emoji) => `<span style="${fill}: initial">${emoji}</span>`);
  return `<span style="${color ? `color: ${color}; ` : ''}background-image: ${css}; ${clip}; ${fill}: transparent">${text}</span>`;
}

function textToHtml(node: PMNode): string {
  // Équation : MathML, lu nativement par les navigateurs.
  let out = hasMark(node, 'math') ? mathMl(node.text ?? '', false) : escapeHtml(node.text ?? '');
  if (hasMark(node, 'code')) out = `<code>${out}</code>`;
  if (hasMark(node, 'bold')) out = `<strong>${out}</strong>`;
  if (hasMark(node, 'italic')) out = `<em>${out}</em>`;
  if (hasMark(node, 'underline')) out = `<u>${out}</u>`;
  if (hasMark(node, 'strike')) out = `<s>${out}</s>`;
  const script = scriptOf(node);
  if (script === 'superscript') out = `<sup>${out}</sup>`;
  if (script === 'subscript') out = `<sub>${out}</sub>`;
  // Dégradé : sous le surlignage, dont le fond couvrirait ses lettres.
  const gradient = gradientOf(node, 'textStyle');
  if (gradient) out = gradientToHtml(out, gradient, textColor(node));
  if (hasMark(node, 'highlight')) {
    const tint = readGradient(gradientOf(node, 'highlight'));
    const background = tint ? gradientCss(tint, (c) => translucent(c)) : highlightColor(node);
    out = background
      ? `<mark style="background${tint ? '' : '-color'}: ${background}">${out}</mark>`
      : `<mark>${out}</mark>`;
  }
  const color = textColor(node);
  if (color && !gradient) out = `<span style="color: ${color}">${out}</span>`;
  const href = linkHref(node);
  const safe = href && safeHref(href);
  if (safe) out = `<a href="${escapeHtml(safe)}">${out}</a>`;
  return out;
}

export function inlineToHtml(nodes: PMNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return textToHtml(node);
      if (node.type === 'hardBreak') return '<br>';
      if (node.type === 'footnote') {
        const n = footnoteNumber(node);
        return `<sup class="fn-ref" id="fnref-${n}"><a href="#fn-${n}">${n}</a></sup>`;
      }
      return inlineToHtml(children(node));
    })
    .join('');
}

/** Contenu d'un élément de liste : un seul paragraphe est rendu sans balise `<p>` (liste compacte). */
function itemBody(item: PMNode): string {
  const parts = children(item);
  if (parts.length === 1 && parts[0].type === 'paragraph') return inlineToHtml(children(parts[0]));
  return blocksToHtml(parts);
}

export function blockToHtml(node: PMNode): string {
  switch (node.type) {
    case 'paragraph': {
      const inner = inlineToHtml(children(node));
      const variant = paragraphVariant(node);
      const classes = [inner ? '' : 'empty', variant ?? ''].filter(Boolean).join(' ');
      return `<p${classes ? ` class="${classes}"` : ''}${formatStyle(node)}>${inner}</p>`;
    }
    case 'heading': {
      // Le titre de la page est le seul <h1> : les titres du document descendent d'un niveau.
      const tag = `h${headingLevel(node) + 1}`;
      return `<${tag}${formatStyle(node)}>${inlineToHtml(children(node))}</${tag}>`;
    }
    case 'bulletList':
      return `<ul>${children(node)
        .map((li) => `<li>${itemBody(li)}</li>`)
        .join('')}</ul>`;
    case 'orderedList': {
      const start = orderedStart(node);
      const attr = start === 1 ? '' : ` start="${start}"`;
      return `<ol${attr}>${children(node)
        .map((li) => `<li>${itemBody(li)}</li>`)
        .join('')}</ol>`;
    }
    case 'taskList':
      return `<ul class="tasks">${children(node)
        .map((li) => {
          const done = isChecked(li);
          return (
            `<li class="task${done ? ' done' : ''}"><span class="box" aria-hidden="true">${done ? '☑' : '☐'}</span>` +
            `<div>${itemBody(li)}</div></li>`
          );
        })
        .join('')}</ul>`;
    // Bullet journal (#113) : le signe de l'entrée à la place de la case.
    case 'bulletLog':
      return `<ul class="tasks bujo">${children(node)
        .map((li) => {
          const bullet = readBullet(li.attrs);
          const struck = bullet.state === 'cancelled' ? ' done' : '';
          return (
            `<li class="task${struck}"><span class="box" aria-hidden="true">${escapeHtml(bulletPrefix(bullet).trim())}</span>` +
            `<div>${itemBody(li)}</div></li>`
          );
        })
        .join('')}</ul>`;
    case 'listItem':
    case 'taskItem':
    case 'bulletEntry':
      return `<ul><li>${itemBody(node)}</li></ul>`;
    case 'blockquote':
      return `<blockquote>${blocksToHtml(children(node))}</blockquote>`;
    case 'codeBlock': {
      const code = children(node)
        .map((c) => c.text ?? '')
        .join('');
      if (node.attrs?.math) return `<div class="math">${mathMl(code, true)}</div>`;
      const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
      const attr = language
        ? ` class="language-${escapeHtml(language)}" data-language="${escapeHtml(language)}"`
        : '';
      // Couleurs de highlight.js (palette claire, comme à l'impression).
      const pre = `<pre><code${attr}>${highlightHtml(code, language)}</code></pre>`;
      // Titre (nom de fichier) et légende du bloc (#291).
      const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : '';
      if (!title && !caption) return pre;
      return `<figure class="code">${title ? `<div class="code-title">${escapeHtml(title)}</div>` : ''}${pre}${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}</figure>`;
    }
    case 'horizontalRule': {
      const variant = node.attrs?.variant;
      return isDividerVariant(variant) ? `<hr class="divider-${variant}">` : '<hr>';
    }
    case 'pageBreak':
      return '<div class="page-break"></div>';
    case 'pageCard':
      return blocksToHtml([node]);
    case 'calc': {
      const { expr, result } = calcParts(node);
      if (!expr) return '';
      return `<p class="calc"><code>${escapeHtml(expr)}</code> = <strong>${escapeHtml(result)}</strong></p>`;
    }
    case 'jiraIssue':
    case 'githubIssue':
    case 'linkPreview': {
      const parts = linkPreviewParts(node);
      if (!parts) return '';
      const description = parts.description.length
        ? `<span class="description">${inlineToHtml(parts.description)}</span>`
        : '';
      return `<div class="link-preview layout-${parts.layout}"><span>${inlineToHtml(parts.title)}</span>${description}<span class="site">${escapeHtml(parts.site)}</span></div>`;
    }
    case 'dataTable':
      return tableToHtml(node.attrs?.table as TableData);
    case 'image': {
      const image = imageParts(node);
      if (!image) return '';
      const caption = image.caption ? `<figcaption>${escapeHtml(image.caption)}</figcaption>` : '';
      // Pièce jointe absente ou illisible : son texte de remplacement, la légende gardée.
      if (image.src === null)
        return `<figure style="width: ${image.width}%"><div class="missing-image">${escapeHtml(imageLabel(image))}</div>${caption}</figure>`;
      // Seules les images intégrées ou en https sont reprises (pas de `javascript:`…).
      if (!/^(data:image\/|https:\/\/)/i.test(image.src)) return '';
      return `<figure style="width: ${image.width}%"><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt)}">${caption}</figure>`;
    }
    case 'text':
    case 'hardBreak':
      return `<p>${inlineToHtml([node])}</p>`;
    default:
      if (isInlineContainer(node)) return `<p>${inlineToHtml(children(node))}</p>`;
      return blocksToHtml(children(node));
  }
}

/** Alignement, retrait et police d'un paragraphe ou d'un titre (#317), en style en ligne. */
function formatStyle(node: PMNode): string {
  const rules: string[] = [];
  const align = blockAlign(node);
  if (align !== 'left') rules.push(`text-align:${align}`);
  const indent = blockIndent(node);
  if (indent) rules.push(`margin-left:${indent * 1.5}em`);
  const font = blockFont(node);
  if (font && font in FONT_STACKS) rules.push(`font-family:${FONT_STACKS[font as FontStack]}`);
  return rules.length ? ` style="${escapeHtml(rules.join(';'))}"` : '';
}

/** Blocs, avec les décorations Focus et Bloc et les grilles de cartes de pages (#317). */
export function blocksToHtml(nodes: PMNode[]): string {
  return blockRuns(nodes)
    .map((run) => {
      if (run.kind === 'block') return blockToHtml(run.node);
      if (run.kind === 'decoration')
        return `<div class="deco-${run.decoration}">\n${blocksToHtml(run.nodes)}\n</div>`;
      const cards = run.nodes
        .map((n) => `<div class="page-card">${escapeHtml(cardTitle(n))}</div>`)
        .join('');
      return `<div class="page-cards" style="grid-template-columns:repeat(${run.columns},1fr)">${cards}</div>`;
    })
    .join('\n');
}

export function tableToHtml(table: TableData): string {
  if (table.headers.length === 0 && table.rows.length === 0)
    return `<p class="muted">${escapeHtml(t('exporting.emptyTable'))}</p>`;
  const width = Math.max(table.headers.length, ...table.rows.map((r) => r.length));
  const cell = (
    tag: 'th' | 'td',
    text: string,
    bold?: boolean,
    align?: string,
    fill?: string,
    ink?: string,
  ) => {
    // Couleurs de contenu du tableur, déjà ramenées à `#rrggbb` par `sheetTable`.
    const rules = [
      align && align !== 'left' ? `text-align:${align}` : '',
      fill ? `background:${fill}` : '',
      ink ? `color:${ink}` : '',
    ].filter(Boolean);
    const style = rules.length ? ` style="${rules.join(';')}"` : '';
    const content = escapeHtml(text).replace(/\r?\n/g, '<br>');
    return `<${tag}${style}>${bold ? `<strong>${content}</strong>` : content}</${tag}>`;
  };
  const head = Array.from({ length: width }, (_, i) =>
    cell('th', table.headers[i] ?? '', false, table.align?.[0]?.[i]),
  ).join('');
  const body = table.rows
    .map(
      (row, r) =>
        `<tr>${Array.from({ length: width }, (_, c) =>
          cell(
            'td',
            row[c] ?? '',
            table.bold?.[r]?.[c],
            table.align?.[r]?.[c],
            table.fill?.[r]?.[c],
            table.ink?.[r]?.[c],
          ),
        ).join('')}</tr>`,
    )
    .join('\n');
  return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

const STYLES = `
.fn-ref { line-height: 0; }
.fn-ref a, .fn-back { text-decoration: none; }
.footnotes { margin-top: 2.5em; font-size: 0.9em; }
.footnotes h2 { font-size: 1.1em; }
:root { color-scheme: light; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0 auto; padding: 40px 24px 64px; max-width: 760px; background: #fff; color: #1f2328;
  font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, "Helvetica Neue", Arial, sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
h1, h2, h3, h4 { line-height: 1.25; font-weight: 650; margin: 1.6em 0 0.5em; color: #14161a; }
h1 { font-size: 2em; margin-top: 0; padding-bottom: 0.3em; border-bottom: 2px solid ${ACCENT}; }
h2 { font-size: 1.5em; }
h3 { font-size: 1.25em; }
h4 { font-size: 1.05em; }
p { margin: 0 0 0.75em; }
p.empty { min-height: 1em; }
a { color: ${ACCENT}; text-decoration: underline; text-underline-offset: 2px; }
mark { background: #fff3a3; color: inherit; padding: 0 2px; border-radius: 2px; }
code, pre {
  font-family: ui-monospace, "Cascadia Code", "Source Code Pro", Menlo, Consolas, "DejaVu Sans Mono", monospace;
}
code { font-size: 0.875em; background: #f2f1f8; padding: 0.15em 0.35em; border-radius: 4px; }
pre { background: #f6f6f9; border: 1px solid #e4e3ee; border-radius: 6px; padding: 12px 14px; overflow-x: auto;
  white-space: pre-wrap; word-break: break-word; margin: 0 0 1em; line-height: 1.45; }
pre code { background: none; padding: 0; font-size: 0.85em; }
.hljs-keyword, .hljs-selector-tag, .hljs-section { color: #cf222e; }
.hljs-string, .hljs-regexp, .hljs-addition { color: #0a3069; }
.hljs-number, .hljs-literal, .hljs-built_in, .hljs-variable, .hljs-symbol, .hljs-meta { color: #0550ae; }
.hljs-comment, .hljs-quote { color: #6a737d; font-style: italic; }
.hljs-type, .hljs-title.class_ { color: #953800; }
.hljs-title, .hljs-title.function_ { color: #8250df; }
.hljs-attr, .hljs-attribute, .hljs-property, .hljs-name, .hljs-tag { color: #116329; }
.hljs-deletion { color: #82071e; }
.math { margin: 0 0 1em; text-align: center; font-size: 1.15em; }
blockquote { margin: 0 0 1em; padding: 0.25em 1em; border-left: 3px solid ${ACCENT}; color: #4b5060; font-style: italic; }
blockquote p:last-child { margin-bottom: 0; }
ul, ol { margin: 0 0 0.75em; padding-left: 1.6em; }
li { margin: 0.2em 0; }
li > ul, li > ol { margin-bottom: 0; }
li > p, li > div > p { margin: 0 0 0.2em; }
ul.tasks { list-style: none; padding-left: 0.2em; }
ul.tasks li { display: flex; gap: 0.5em; align-items: baseline; }
ul.tasks .box { flex: none; color: ${ACCENT}; }
ul.tasks li.done > div { color: #8a8f99; text-decoration: line-through; }
hr { border: 0; border-top: 1px solid #dcdbe6; margin: 1.5em 0; }
p.strong { font-weight: 650; }
p.caption { color: ${PRINT.muted}; font-size: 0.85em; }
.deco-focus { margin: 0 0 1em; padding: 0.1em 0 0.1em 14px; border-left: 3px solid ${PRINT.focusBar}; }
.deco-block { margin: 0 0 1em; padding: 10px 14px; border-radius: 10px; background: ${PRINT.blockFill}; }
.deco-focus > :last-child, .deco-block > :last-child { margin-bottom: 0; }
.page-cards { display: grid; gap: 10px; margin: 0 0 1em; }
.page-card { padding: 10px 14px; border: 1px solid ${PRINT.cardBorder}; border-radius: 8px; font-weight: 600; }
.page-break { height: 0; margin: 2em 0; border-top: 1px dashed #c9c6d6; }
.calc code { font-size: 0.95em; }
figure { margin: 1.2em auto; max-width: 100%; }
figure img { display: block; width: 100%; height: auto; border-radius: 8px; }
.missing-image { padding: 1.4em 1em; border: 1px dashed #c9c6d6; border-radius: 8px; color: #6b7080; text-align: center; }
figure.code { margin: 1em 0; }
figure.code figcaption { text-align: left; }
.code-title { margin-bottom: 4px; color: #6b7080; font-size: 0.85em; font-weight: 600; }
figcaption { margin-top: 6px; color: #6b7080; font-size: 0.9em; text-align: center; }
.link-preview { display: flex; flex-direction: column; gap: 2px; margin: 0.8em 0; padding: 10px 14px; border: 1px solid #d9dce5; border-radius: 8px; }
.link-preview .description { color: #555b6e; font-size: 0.92em; }
.link-preview .site { color: #8a90a2; font-size: 0.82em; }
.muted { color: #8a8f99; }
table { border-collapse: collapse; width: 100%; margin: 0 0 1em; font-size: 0.9em; }
th, td { border: 1px solid #d9d8e3; padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: #efedfb; color: #2d2670; font-weight: 600; }
tbody tr:nth-child(even) td { background: #fafaff; }
@page { size: A4; margin: 18mm; }
@media print {
  body { padding: 0; max-width: none; font-size: 11pt; }
  h1, h2, h3, h4 { break-after: avoid; }
  pre, blockquote, tr, img, li { break-inside: avoid; }
  thead { display: table-header-group; }
  .page-break { margin: 0; border: 0; break-after: page; }
  a { color: inherit; }
}
`;

/** Styles des séparateurs (#316), à la couleur de l'accent (`--accent`, celui de la page). */
const DIVIDER_STYLES = `:root { --accent: ${ACCENT}; }\n${dividerCss((v) => `hr.divider-${v}`)}`;

/**
 * Carnet : une page par feuille. À l'impression, un dessin en portrait fait 296,5 mm de haut, pas
 * les 297 mm de la feuille : dans le WebKit de macOS, il la dépassait d'un arrondi, et le saut de
 * page laissait une feuille blanche après chaque page (#675). Le dessin s'ajuste à son `viewBox` :
 * la page y perd 0,2 % de sa taille. Ni une marge basse négative (feuilles blanches) ni `100vh`
 * sur toutes les pages (feuilles en trop dans Chromium, avec une page en paysage) ne conviennent.
 */
const NOTEBOOK_STYLES = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
svg { display: block; width: 100%; height: auto; }
svg + svg { margin-top: 8px; }
@page { size: A4; margin: 0; }
@media print { svg { width: 210mm; height: 296.5mm; break-after: page; } svg + svg { margin-top: 0; } }
`;

/**
 * Pages plus larges que hautes (ADR 0022 §5) : une feuille A4 en paysage, par une page nommée de
 * CSS. Ajoutées au seul carnet qui en a une.
 *
 * Là où les pages nommées ne changent pas l'orientation de la feuille (WebKit, essayé dans la
 * WebView de macOS 27, alors que `CSS.supports('page', 'landscape')` y répond oui), `max-width`
 * garde la page dans la largeur d'une feuille en portrait : elle s'y ajuste, comme le prévoit
 * l'ADR à défaut de pages nommées. Sans cela, ses 297 mm débordaient, et WebKit réduisait tout
 * le document pour les faire tenir, pages A4 comprises.
 */
const LANDSCAPE_STYLES = `@page landscape { size: A4 landscape; margin: 0; }
@media print { svg.landscape { page: landscape; width: 297mm; height: 210mm; max-width: 100%; } }
`;

/** Une page plus large que haute s'imprime sur une feuille en paysage. */
const isLandscape = (size: PageSize) => size.width > size.height;

function htmlDocument(title: string, body: string, styles = STYLES): string {
  return (
    `<!DOCTYPE html>\n<html lang="${escapeHtml(t('exporting.htmlLang'))}">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta name="generator" content="Inkoi">\n<title>${escapeHtml(title)}</title>\n` +
    `<style>${styles}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`
  );
}

/** Notes en fin de document (L1.1), chacune avec son lien de retour vers l'appel. */
export function footnotesToHtml(blocks: PMNode[]): string {
  const notes = footnotesOf(blocks);
  if (!notes.length) return '';
  const items = notes
    .map(
      ({ n, content }) =>
        `<li id="fn-${n}">${inlineToHtml(content)} <a href="#fnref-${n}" class="fn-back" aria-label="${escapeHtml(t('exporting.footnoteBack', { n }))}">↩</a></li>`,
    )
    .join('\n');
  return `\n<section class="footnotes">\n<h2>${escapeHtml(t('exporting.footnotes'))}</h2>\n<ol>\n${items}\n</ol>\n</section>`;
}

/**
 * Document en HTML autonome. `decor` : images de ses décorations (#664, `decorImageData`) ; donné,
 * même vide, les décorations sont posées sur la colonne de texte comme à l'écran (export HTML).
 * Sans lui (impression, aperçus), elles ne sont pas reprises : une feuille imprimée a sa propre
 * mise en page, et la fenêtre d'export le dit.
 */
export function docToHtml(
  heading: string,
  content: unknown,
  look?: PrintLook,
  decor?: DecorImages,
): string {
  const blocks = docBlocks(content);
  const decorations = decor
    ? decorationsHtml(
        (content as { attrs?: { decorations?: unknown } } | null)?.attrs?.decorations,
        {
          images: decor,
        },
      )
    : '';
  // Le calque couvre les blocs, pas le titre ni les notes : à l'écran, il couvre l'éditeur.
  const body = decorations
    ? `<div class="doc-body">\n${blocksToHtml(blocks)}\n${decorations}\n</div>`
    : blocksToHtml(blocks);
  return htmlDocument(
    heading,
    `<h1>${escapeHtml(heading)}</h1>\n${body}${footnotesToHtml(blocks)}`,
    STYLES + DIVIDER_STYLES + lookCss(look) + (decorations ? DECOR_STYLES : ''),
  );
}

/** Page faite d'un tableau, ou de plusieurs feuilles (un titre par feuille). */
export function tablePageToHtml(heading: string, tables: Tables): string {
  const sections = sectionsOf(tables);
  const body = sections
    .map((s) => `${s.name ? `<h2>${escapeHtml(s.name)}</h2>\n` : ''}${tableToHtml(s.table)}`)
    .join('\n');
  return htmlDocument(heading, `<h1>${escapeHtml(heading)}</h1>\n${body}`);
}

/**
 * Carnet : une page par feuille, sans titre, comme à l'écran (ADR 0022 §5). Chaque dessin a le
 * `viewBox` de sa page : à l'écran, il prend la largeur de la fenêtre et la hauteur de la page ;
 * à l'impression, il occupe sa feuille A4 entière et s'y ajuste, centré, sans être coupé. Une page
 * plus large que haute prend une feuille en paysage (`LANDSCAPE_STYLES`). Sans page à taille
 * propre, la sortie est celle d'avant le lot 3, à la hauteur imprimée près (#675).
 */
export function notebookToHtml(
  heading: string,
  content: unknown,
  images?: ImageData,
  /** Images des décorations (#664), lues par `decorImageData`. */
  decor?: DecorImages,
): string {
  const sheets = notebookSheets(content, images, { decor, oneFile: true });
  const svg = sheets
    .map(
      ({ body, size }, i) =>
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${size.height}"` +
        `${isLandscape(size) ? ' class="landscape"' : ''} role="img" ` +
        `aria-label="${escapeHtml(sheets.length > 1 ? `${heading} (${i + 1}/${sheets.length})` : heading)}">${body}</svg>`,
    )
    .join('\n');
  const landscape = sheets.some(({ size }) => isLandscape(size));
  return htmlDocument(
    heading,
    svg,
    landscape ? NOTEBOOK_STYLES + LANDSCAPE_STYLES : NOTEBOOK_STYLES,
  );
}

/** HTML autonome de n'importe quelle page exportable. */
/**
 * `images` : données des images d'un carnet (#107), lues par `notebookImageData`. `decor` : images
 * des décorations d'un carnet (#664), lues par `decorImageData`.
 */
export function pageToHtml(page: Page, images?: ImageData, decor?: DecorImages): string {
  const heading = pageHeading(page);
  switch (page.kind) {
    case 'document':
      return docToHtml(heading, page.content);
    case 'notebook':
      return notebookToHtml(heading, page.content, images, decor);
    case 'database': {
      // Fiches avec un contenu (#163) : le tableau puis chaque fiche.
      const document = databaseDocument(page);
      return document ? docToHtml(heading, document) : tablePageToHtml(heading, pageTables(page));
    }
    case 'spreadsheet':
      return tablePageToHtml(heading, pageTables(page));
    // Diagramme (#124) : imprimé comme un document qui ne contient que lui (bloc diagramme).
    case 'diagram':
      return docToHtml(heading, {
        type: 'doc',
        content: [{ type: 'diagram', attrs: { diagram: page.content } }],
      });
    default:
      throw new Error(t('exporting.notExportable'));
  }
}
