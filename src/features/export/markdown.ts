import { sectionsOf, type TableData, type Tables } from './table';
import { bulletPrefix, readBullet } from '@/features/journal/bullets';
import { imageLabel, imageParts } from './images';
import {
  calcText,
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
  textColor,
  type PMNode,
  cardTitle,
  footnoteNumber,
  footnotesOf,
  gradientOf,
} from './prosemirror';

/** Échappe les caractères qui seraient interprétés comme de la syntaxe Markdown. */
/** Titre ou légende d'un bloc de code (#291), rogné ; vide si absent. */
const codeText = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>~|]/g, '\\$&');
}

/** Évite qu'un début de ligne soit lu comme titre, citation ou liste. */
function escapeLineStart(text: string): string {
  return text.replace(/^(\s*)([#>+-]|\d+[.)])(?=\s|$)/gm, (_, space: string, mark: string) =>
    /\d/.test(mark) ? `${space}${mark.slice(0, -1)}\\${mark.slice(-1)}` : `${space}\\${mark}`,
  );
}

/** Code en ligne : la clôture est plus longue que la plus longue suite de « ` » du contenu. */
function inlineCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Entoure le texte de marqueurs en laissant les espaces de bord à l'extérieur (`** gras**` est invalide). */
function wrap(text: string, before: string, after = before): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!match || !match[2]) return text;
  return `${match[1]}${before}${match[2]}${after}${match[3]}`;
}

/** Balises du texte en couleur, de l'intérieur vers l'extérieur. */
const HTML_MARKS = [
  ['bold', 'strong'],
  ['italic', 'em'],
  ['strike', 's'],
  ['underline', 'u'],
] as const;

/**
 * Texte en couleur ou en dégradé : pas de Markdown pour cela, donc du HTML en ligne, compris par
 * Obsidian, GitHub, Typora… Tout ce qu'il contient est aussi en HTML, et sa ponctuation en entités :
 * Inkoi relit le contenu d'une balise comme du HTML, et `**gras**` y perdrait son gras.
 */
function coloredToMarkdown(node: PMNode): string {
  let out = (node.text ?? '').replace(/[\\`*_[\]<>~|&=$"]/g, (c) => `&#${c.charCodeAt(0)};`);
  for (const [mark, name] of HTML_MARKS)
    if (hasMark(node, mark)) out = wrap(out, `<${name}>`, `</${name}>`);
  const script = scriptOf(node);
  if (script === 'superscript') out = wrap(out, '<sup>', '</sup>');
  if (script === 'subscript') out = wrap(out, '<sub>', '</sub>');
  const tag = (name: string, gradient: string | null, style: string) =>
    `<${name} ${gradient ? `data-gradient="${gradient}" ` : ''}style="${style}">`;
  const color = textColor(node);
  if (color)
    out = wrap(out, tag('span', gradientOf(node, 'textStyle'), `color: ${color}`), '</span>');
  const tint = highlightColor(node);
  if (tint) {
    const mark = tag('mark', gradientOf(node, 'highlight'), `background-color: ${tint}`);
    out = wrap(out, mark, '</mark>');
  } else if (hasMark(node, 'highlight')) out = wrap(out, '<mark>', '</mark>');
  return out;
}

function textToMarkdown(node: PMNode): string {
  const raw = node.text ?? '';
  if (hasMark(node, 'math')) return `$${raw}$`;
  // Code : sans marque d'apparence (elles ne s'y posent pas), mais avec son lien.
  if (hasMark(node, 'code')) return withLink(inlineCode(raw), node);
  if (textColor(node) || gradientOf(node, 'highlight'))
    return withLink(coloredToMarkdown(node), node);
  let out = escapeMarkdown(raw);
  if (hasMark(node, 'bold')) out = wrap(out, '**');
  if (hasMark(node, 'italic')) out = wrap(out, '*');
  if (hasMark(node, 'strike')) out = wrap(out, '~~');
  if (hasMark(node, 'underline')) out = wrap(out, '<u>', '</u>');
  // Pas d'exposant ni d'indice en Markdown standard : du HTML en ligne, relu à l'import.
  const script = scriptOf(node);
  if (script === 'superscript') out = wrap(out, '<sup>', '</sup>');
  if (script === 'subscript') out = wrap(out, '<sub>', '</sub>');
  if (hasMark(node, 'highlight')) out = wrap(out, '==');
  return withLink(out, node);
}

function withLink(text: string, node: PMNode): string {
  const href = linkHref(node);
  return href ? `[${text}](${href.replace(/[()\s]/g, encodeURIComponent)})` : text;
}

export function inlineToMarkdown(nodes: PMNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return textToMarkdown(node);
      if (node.type === 'hardBreak') return '\\\n';
      // Note de bas de page (L1.1) : appel `[^1]`, texte en fin de document.
      if (node.type === 'footnote') return `[^${footnoteNumber(node)}]`;
      return inlineToMarkdown(children(node));
    })
    .join('');
}

/** Carte de lien d'un élément de liste dont la première ligne est vide : son lien, sur la ligne. */
function cardLine(node: PMNode | undefined): { line: string; rest: string } | null {
  if (!node || !['linkPreview', 'jiraIssue', 'githubIssue'].includes(node.type)) return null;
  const parts = linkPreviewParts(node);
  if (!parts) return null;
  return {
    line: inlineToMarkdown(parts.title),
    rest: parts.description.length ? inlineToMarkdown(parts.description) : '',
  };
}

/**
 * Élément de liste : sa première ligne après le marqueur, ses autres blocs en retrait dessous.
 *
 * - Le retrait est celui du marqueur de liste (`- ` : deux espaces ; `12. ` : quatre), pas celui de
 *   la case (`- [ ] `) : à six espaces, un paragraphe ou un encadré sous une tâche était relu comme
 *   du code, et une sous-tâche comme la suite du texte.
 * - Première ligne vide au-dessus d'une carte (un lien affiché en aperçu dans une tâche) : le lien
 *   de la carte prend la ligne, sa description suit en retrait. Vide au-dessus d'un autre bloc :
 *   ce bloc prend la ligne, pour que l'élément ne commence pas par une ligne blanche.
 * - Sauf derrière une case, quand ce bloc commence par un marqueur (`BLOCK_START` : sous-liste,
 *   citation, encadré, qui s'écrit en citation « > 💡 … », code, titre, trait) : « - [ ] - [ ] Sous »
 *   se relit comme une tâche dont le texte est « - [ ] Sous ». La case reste alors seule sur sa
 *   ligne et le bloc suit en retrait, sans ligne blanche (le cœur et l'éditeur le relisent tous
 *   deux dans la tâche).
 * - Un bloc écrit en HTML (saut de page : `<div style="break-after: page">`) n'a pas de marqueur :
 *   il reste sur la ligne de la case, et n'est relu ni là ni en retrait.
 */
function listItemToMarkdown(item: PMNode, marker: string): string {
  let parts = children(item);
  let body = '';
  let emptyHead = false;
  const head = parts[0];
  if (head?.type === 'paragraph' && !children(head).length && parts.length > 1) {
    const card = cardLine(parts[1]);
    if (card) {
      body = card.line + (card.rest ? `\n\n${card.rest}` : '');
      parts = [head, ...parts.slice(2)];
    } else {
      parts = parts.slice(1);
      emptyHead = true;
    }
  }
  parts.forEach((child, i) => {
    if (i === 0 && body) return;
    const rendered = blockToMarkdown(child);
    if (i === 0) body = rendered;
    else body += (LISTS.has(child.type) ? '\n' : '\n\n') + rendered;
  });
  if (emptyHead && marker.endsWith('] ') && BLOCK_START.test(body.split('\n', 1)[0]))
    body = `\n${body}`;
  const pad = ' '.repeat(/^\d/.test(marker) ? marker.length : 2);
  const [first = '', ...rest] = body.split('\n');
  return [marker + first, ...rest.map((line) => (line ? pad + line : line))].join('\n');
}

/** Début de ligne que Markdown lit comme un bloc : liste, citation, clôture de code, titre, tableau, trait. */
const BLOCK_START = /^(?:[-*+] |\d+[.)] |>|#{1,6} |```|~~~|\||(?:-{3,}|\*{3,}|_{3,})\s*$)/;

const LISTS = new Set(['bulletList', 'orderedList', 'taskList', 'bulletLog']);

function fence(code: string): string {
  const longest = Math.max(2, ...(code.match(/`{3,}/g) ?? []).map((run) => run.length));
  return '`'.repeat(longest + 1);
}

export function blockToMarkdown(node: PMNode): string {
  switch (node.type) {
    case 'paragraph':
      return escapeLineStart(inlineToMarkdown(children(node)));
    case 'pageCard':
      // Carte de page (#317) : Markdown n'a ni grille ni carte, la page reste un lien en gras.
      return blockToMarkdown({
        type: 'paragraph',
        content: [{ type: 'text', text: cardTitle(node), marks: [{ type: 'bold' }] }],
      });
    case 'heading':
      // Le titre de la page occupe le niveau 1 : les titres du document descendent d'un cran.
      return `${'#'.repeat(headingLevel(node) + 1)} ${inlineToMarkdown(children(node)).replace(/\\\n/g, ' ')}`;
    case 'bulletList':
      return children(node)
        .map((item) => listItemToMarkdown(item, '- '))
        .join('\n');
    case 'orderedList': {
      const start = orderedStart(node);
      return children(node)
        .map((item, i) => listItemToMarkdown(item, `${start + i}. `))
        .join('\n');
    }
    case 'taskList':
      return children(node)
        .map((item) => listItemToMarkdown(item, isChecked(item) ? '- [x] ' : '- [ ] '))
        .join('\n');
    // Bullet journal (#113) : le signe après le tiret ; une entrée abandonnée, signe barré.
    case 'bulletLog':
      return children(node)
        .map((item) => {
          const bullet = readBullet(item.attrs);
          const prefix = bulletPrefix(bullet).trim();
          return listItemToMarkdown(
            item,
            bullet.state === 'cancelled' ? `- ~~${prefix}~~ ` : `- ${prefix} `,
          );
        })
        .join('\n');
    case 'listItem':
    case 'taskItem':
    case 'bulletEntry':
      return listItemToMarkdown(node, '- ');
    case 'blockquote':
      return children(node)
        .map(blockToMarkdown)
        .join('\n\n')
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'codeBlock': {
      const code = children(node)
        .map((c) => c.text ?? '')
        .join('');
      if (node.attrs?.math) return `$$\n${code}\n$$`;
      const marks = fence(code);
      const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
      // Titre (nom de fichier) en gras au-dessus, légende en italique au-dessous (#291).
      const title = codeText(node.attrs?.title);
      const caption = codeText(node.attrs?.caption);
      return [
        title && `**${escapeMarkdown(title)}**`,
        `${marks}${language}\n${code}\n${marks}`,
        caption && `*${escapeMarkdown(caption)}*`,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    case 'horizontalRule':
      return '---';
    case 'pageBreak':
      // Saut de page (#316) : du HTML, compris par les convertisseurs vers PDF et Word.
      return '<div style="break-after: page"></div>';
    case 'calc': {
      const text = calcText(node);
      return text ? inlineCode(text) : '';
    }
    case 'jiraIssue':
    case 'githubIssue':
    case 'linkPreview': {
      const parts = linkPreviewParts(node);
      if (!parts) return '';
      // Ligne et lecteur : le lien seul, sur son paragraphe ; les cartes en citation.
      if (parts.layout === 'row' || parts.layout === 'player') return inlineToMarkdown(parts.title);
      const lines = [
        inlineToMarkdown(parts.title),
        ...(parts.description.length ? [inlineToMarkdown(parts.description)] : []),
      ];
      return lines.map((line) => `> ${line}`).join('  \n');
    }
    case 'dataTable':
      return tableToMarkdown(node.attrs?.table as TableData);
    case 'image': {
      const image = imageParts(node);
      if (!image) return '';
      const caption = image.caption ? `\n*${escapeMarkdown(image.caption)}*` : '';
      // Pièce jointe absente ou illisible : son texte de remplacement, la légende gardée.
      if (image.src === null) return `${escapeMarkdown(imageLabel(image))}${caption}`;
      const alt = image.alt.replace(/[[\]]/g, '');
      return `![${alt}](${image.src.replace(/[()\s]/g, encodeURIComponent)})${caption}`;
    }
    case 'text':
    case 'hardBreak':
      return inlineToMarkdown([node]);
    default:
      // Nœud inconnu : on rend son contenu au mieux.
      if (isInlineContainer(node)) return escapeLineStart(inlineToMarkdown(children(node)));
      return blocksToMarkdown(children(node));
  }
}

export function blocksToMarkdown(nodes: PMNode[]): string {
  return nodes
    .map(blockToMarkdown)
    .filter((block) => block !== '')
    .join('\n\n');
}

/** Document complet : titre H1 puis le contenu. */
export function docToMarkdown(heading: string, content: unknown): string {
  const blocks = docBlocks(content);
  const body = blocksToMarkdown(blocks) + footnotesToMarkdown(blocks);
  return `# ${escapeMarkdown(heading)}\n${body ? `\n${body}\n` : ''}`;
}

/**
 * Définitions des notes (`[^1]: texte`), après le contenu. Un saut de ligne dans une note
 * devient une ligne de suite indentée, comprise par GitHub, Obsidian et Pandoc.
 */
export function footnotesToMarkdown(blocks: PMNode[]): string {
  const notes = footnotesOf(blocks);
  if (!notes.length) return '';
  const lines = notes.map(
    ({ n, content }) => `[^${n}]: ${inlineToMarkdown(content).replace(/\\\n/g, '\\\n    ')}`,
  );
  return `\n\n${lines.join('\n')}`;
}

const tableCell = (text: string) => escapeMarkdown(text).replace(/\r?\n/g, '<br>');

/** Tableau GFM. */
export function tableToMarkdown(table: TableData): string {
  const width = Math.max(table.headers.length, ...table.rows.map((r) => r.length));
  if (width === 0) return '';
  const pad = (row: string[]) => Array.from({ length: width }, (_, i) => row[i] ?? '');
  const line = (row: string[]) => `| ${pad(row).map(tableCell).join(' | ')} |`;
  const separator = `| ${pad([])
    .map((_, i) => (table.align?.[0]?.[i] === 'right' ? '---:' : '---'))
    .join(' | ')} |`;
  return [line(table.headers), separator, ...table.rows.map(line)].join('\n');
}

/** Page faite d'un tableau, ou de plusieurs feuilles (un titre par feuille). */
export function tablePageToMarkdown(heading: string, tables: Tables): string {
  const parts = sectionsOf(tables).map((s) => {
    const body = tableToMarkdown(s.table);
    return `${s.name ? `\n## ${escapeMarkdown(s.name)}\n` : ''}${body ? `\n${body}\n` : ''}`;
  });
  return `# ${escapeMarkdown(heading)}\n${parts.join('')}`;
}
