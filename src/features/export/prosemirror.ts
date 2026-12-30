import { t } from '@/i18n';
import { formatSize } from '@/lib/attachments';
import { translucent } from '@/features/theme/contentColors';
import { readGradient, solidOfGradient } from '@/features/theme/gradients';
import { safeColor } from '@/lib/color';
import { evaluateExpression, formatValue, isError, normalizeInline } from '@/lib/formula';
import { formatAbsoluteDate } from '@/lib/naturalDate';
import { toEmbed } from '@/lib/embed';
import { linkLayoutOf, shownTexts, type LinkLayout } from '@/lib/linkLayout';
import { formatTimestamp } from '@/lib/transcribe';
import { drawingNodeSvg } from '@/features/ink/drawingTools';
import { diagramNodeSvg, svgDataUrl } from '@/features/diagram/svg';
import { calloutIcon, DEFAULT_CALLOUT_EMOJI } from '@/features/editor/callouts';
import { readFootnote } from '@/features/editor/footnoteModel';
import { readTaskDetails } from '@/features/editor/taskDetails';
import { CODE_COMPATIBLE } from '@/features/editor/markRules';
import { readTracker, trackerTable } from '@/features/journal/trackers';
import { ingredientLine, readIngredients } from '@/features/recipes/ingredients';
import { readSteps } from '@/features/recipes/steps';
import { currentLocale } from '@/i18n';
import type { ResolvedChart } from './sheetCharts';
import type { FrameIssue } from './whiteboardFrame';
import type { TableData } from './table';

/** Nœud ProseMirror / TipTap tel que sérialisé en JSON. */
export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  marks?: PMMark[];
  text?: string;
}

export interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/** Blocs de premier niveau d'un document (tolère `null` et les formes inattendues). */
export function docBlocks(content: unknown): PMNode[] {
  const doc = content as PMNode | null;
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.content)) return [];
  const blocks = numberFootnotes(
    doc.content
      .filter((node): node is PMNode => !!node && typeof node.type === 'string')
      .flatMap((node) => keepDecoration(node, simplify(node))),
  );
  // Table des matières : la liste des titres du document.
  const headings = blocks.filter((b) => b.type === 'heading' && plainText(b).trim());
  return blocks.flatMap((b) =>
    b.type !== 'tableOfContents'
      ? [b]
      : headings.length
        ? [
            {
              type: 'bulletList',
              content: headings.map((h) => ({
                type: 'listItem',
                content: [
                  {
                    type: 'paragraph',
                    content: [
                      textNode(
                        `${'\u2003'.repeat(Math.max(0, Number(h.attrs?.level ?? 1) - 1))}${plainText(h)}`,
                      ),
                    ],
                  },
                ],
              })),
            },
          ]
        : [],
  );
}

/** Note de bas de page d'un export (L1.1) : son numéro et son texte, déjà simplifié. */
export interface ExportFootnote {
  n: number;
  content: PMNode[];
}

const hasFootnote = (nodes: PMNode[]): boolean =>
  nodes.some((node) => node.type === 'footnote' || hasFootnote(children(node)));

/**
 * Numérote les notes dans l'ordre du document (le numéro n'est jamais enregistré) : chaque
 * nœud `footnote` reçoit `attrs.n` et son texte simplifié (mentions, formules) dans
 * `attrs.content`. Les blocs sans note sont rendus tels quels.
 */
function numberFootnotes(blocks: PMNode[]): PMNode[] {
  if (!hasFootnote(blocks)) return blocks;
  let n = 0;
  const visit = (node: PMNode): PMNode => {
    if (node.type === 'footnote') {
      n += 1;
      const content = (readFootnote(node.attrs) as PMNode[]).flatMap(simplify);
      return { type: 'footnote', attrs: { n, content } };
    }
    return node.content ? { ...node, content: node.content.map(visit) } : node;
  };
  return blocks.map(visit);
}

/** Notes d'un document exporté (blocs de `docBlocks`), dans l'ordre de leurs numéros. */
export function footnotesOf(blocks: PMNode[]): ExportFootnote[] {
  const notes: ExportFootnote[] = [];
  const visit = (node: PMNode) => {
    if (node.type === 'footnote')
      notes.push({ n: footnoteNumber(node), content: footnoteBody(node) });
    else children(node).forEach(visit);
  };
  blocks.forEach(visit);
  return notes;
}

/** Numéro d'une note numérotée par `docBlocks`. */
export const footnoteNumber = (node: PMNode): number => Number(node.attrs?.n) || 0;

/** Texte d'une note numérotée par `docBlocks`. */
export const footnoteBody = (node: PMNode): PMNode[] =>
  Array.isArray(node.attrs?.content) ? (node.attrs.content as PMNode[]) : [];

/** Texte brut d'un nœud et de ses descendants (paragraphes séparés par un saut de ligne). */
export function plainText(node: PMNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'pageMention') return String(node.attrs?.title || t('exporting.page'));
  const parts = children(node).map(plainText);
  return isInlineContainer(node) || !children(node).length
    ? parts.join('')
    : parts.filter(Boolean).join('\n');
}

/** Tableau d'un document, au format neutre des exports (la ligne d'en-tête devient `headers`). */
export function docTable(node: PMNode): TableData {
  const rows = children(node).map((row) => children(row));
  const hasHeader = rows[0]?.length > 0 && rows[0].every((cell) => cell.type === 'tableHeader');
  const text = (cells: PMNode[]) => cells.map((cell) => plainText(withDues(cell)));
  return hasHeader
    ? { headers: text(rows[0]), rows: rows.slice(1).map(text) }
    : { headers: [], rows: rows.map(text) };
}

const textNode = (text: string, marks?: PMMark[]): PMNode => ({
  type: 'text',
  text,
  ...(marks?.length && { marks }),
});

interface ExportedIssue {
  key: string;
  summary: string;
  url: string;
  status?: { name: string } | null;
  assignee?: { name: string } | null;
  priority?: { name: string } | null;
  dueDate?: string | null;
}

/**
 * Liste ou tableau Jira : son titre en gras, puis la dernière version connue des tickets en
 * tableau (colonne du tableau, clé, résumé, statut, personne, priorité, échéance).
 */
function jiraCollection(node: PMNode): PMNode[] {
  const attrs = node.attrs ?? {};
  const rows: { column?: string; issue: ExportedIssue }[] = [];
  let title: string;
  if (node.type === 'jiraBoard') {
    const board = (
      attrs.result as {
        board?: { name: string; columns: { name: string; issues: ExportedIssue[] }[] };
      } | null
    )?.board;
    title = board?.name ?? String(attrs.boardName ?? t('exporting.jira.board'));
    for (const column of board?.columns ?? [])
      for (const issue of column.issues) rows.push({ column: column.name, issue });
  } else {
    const source = attrs.source as { kind: string; name?: string; jql?: string } | null;
    title =
      source?.kind === 'mine'
        ? t('exporting.jira.mine')
        : source?.kind === 'filter'
          ? (source.name ?? t('exporting.jira.filter'))
          : t('exporting.jira.query', { jql: source?.jql ?? '' });
    for (const issue of (attrs.result as { issues?: ExportedIssue[] } | null)?.issues ?? [])
      rows.push({ issue });
  }
  const head: PMNode = { type: 'paragraph', content: [textNode(title, [{ type: 'bold' }])] };
  if (!rows.length) return [head];
  const board = node.type === 'jiraBoard';
  const table = {
    headers: [
      ...(board ? [t('exporting.jira.columns.column')] : []),
      t('exporting.jira.columns.key'),
      t('exporting.jira.columns.summary'),
      t('exporting.jira.columns.status'),
      t('exporting.jira.columns.assignee'),
      t('exporting.jira.columns.priority'),
      t('exporting.jira.columns.due'),
    ],
    rows: rows.map(({ column, issue }) => [
      ...(board ? [column ?? ''] : []),
      issue.key,
      issue.summary,
      issue.status?.name ?? '',
      issue.assignee?.name ?? '',
      issue.priority?.name ?? '',
      issue.dueDate ?? '',
    ]),
  };
  return [head, { type: 'dataTable', attrs: { table } }];
}

/**
 * Bloc « Pull requests GitHub » (C3.8) : titre de la liste, puis un tableau des PR enregistrées
 * dans le bloc (dépôt et numéro, titre, auteur, état).
 */
function githubPullsCollection(node: PMNode): PMNode[] {
  const list = ['review', 'authored', 'assigned', 'watched'].includes(String(node.attrs?.list))
    ? String(node.attrs?.list)
    : 'review';
  const items =
    (
      node.attrs?.result as {
        items?: {
          repo: string;
          number: number;
          title: string;
          author: string;
          state: string;
          draft: boolean;
          checks?: string | null;
          review?: string | null;
          conflicts?: boolean | null;
        }[];
      } | null
    )?.items ?? [];
  const head: PMNode = {
    type: 'paragraph',
    content: [
      textNode(`GitHub · ${t(`github.pulls.lists.${list}` as 'github.pulls.lists.review')}`, [
        { type: 'bold' },
      ]),
    ],
  };
  if (!items.length) return [head];
  const status = (pr: (typeof items)[number]) =>
    [
      pr.draft ? t('github.pulls.draft') : null,
      pr.checks === 'success'
        ? t('github.pulls.checks.success')
        : pr.checks === 'failure'
          ? t('github.pulls.checks.failure')
          : pr.checks === 'pending'
            ? t('github.pulls.checks.pending')
            : null,
      pr.review === 'approved'
        ? t('github.pulls.review.approved')
        : pr.review === 'changes-requested'
          ? t('github.pulls.review.changes')
          : pr.review === 'review-required'
            ? t('github.pulls.review.required')
            : null,
      pr.conflicts ? t('github.pulls.conflicts') : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const table = {
    headers: [
      t('exporting.github.pull'),
      t('exporting.github.title'),
      t('exporting.github.author'),
      t('exporting.github.status'),
    ],
    rows: items.map((pr) => [`${pr.repo}#${pr.number}`, pr.title, `@${pr.author}`, status(pr)]),
  };
  return [head, { type: 'dataTable', attrs: { table } }];
}

interface ExportedPage {
  title: string;
  url: string;
  siteName?: string;
  space?: { name: string | null; key: string } | null;
  author?: string | null;
  modified?: string | null;
}

const pageSpace = (page: ExportedPage) => page.space?.name || page.space?.key || '';

/** Liste de pages Confluence : son titre en gras, puis la dernière version connue en tableau. */
function confluenceCollection(node: PMNode): PMNode[] {
  const pages = (node.attrs?.result as { pages?: ExportedPage[] } | null)?.pages ?? [];
  const head: PMNode = {
    type: 'paragraph',
    content: [
      textNode(
        node.attrs?.kind === 'watched'
          ? t('exporting.confluence.watched')
          : t('exporting.confluence.favorites'),
        [{ type: 'bold' }],
      ),
    ],
  };
  if (!pages.length) return [head];
  const table = {
    headers: [
      t('exporting.confluence.columns.title'),
      t('exporting.confluence.columns.space'),
      t('exporting.confluence.columns.modifiedBy'),
      t('exporting.confluence.columns.modifiedOn'),
    ],
    rows: pages.map((page) => [
      page.title,
      pageSpace(page),
      page.author ?? '',
      page.modified?.slice(0, 10) ?? '',
    ]),
  };
  return [head, { type: 'dataTable', attrs: { table } }];
}

/** Carte d'une page Confluence : rendue comme un aperçu de lien (titre lié, puis détails). */
function confluenceCard(node: PMNode): PMNode[] {
  const page = node.attrs?.page as ExportedPage | null | undefined;
  const reference = typeof node.attrs?.reference === 'string' ? node.attrs.reference : '';
  if (!page) return reference ? [{ type: 'linkPreview', attrs: { url: reference } }] : [];
  const details = [
    pageSpace(page),
    page.author && t('exporting.confluence.modifiedBy', { name: page.author }),
    page.modified && t('exporting.confluence.modifiedOn', { date: page.modified.slice(0, 10) }),
  ].filter(Boolean);
  return [
    {
      type: 'linkPreview',
      attrs: {
        url: page.url,
        title: page.title,
        description: details.join(' · '),
        siteName: `Confluence · ${page.siteName ?? ''}`.replace(/ · $/, ''),
      },
    },
  ];
}

/**
 * Ramène les blocs propres à l'éditeur à ceux que tous les formats savent rendre : un encadré
 * devient une citation, un bloc dépliant son titre suivi du contenu, des colonnes leur contenu
 * à la suite… Seuls les tableaux (`dataTable`) et les images (`images.ts`) ont un rendu dédié
 * par format.
 */
function simplify(node: PMNode): PMNode[] {
  const inner = () => children(node).flatMap(simplify);
  switch (node.type) {
    case 'callout': {
      const [first, ...rest] = inner();
      // Icône de l'encadré (`calloutIcon`) : un emoji (ou un court texte) passe en tête du texte ;
      // sans icône, ou avec
      // une icône image, une citation simple (une adresse ne s'écrit jamais en texte) ; une valeur
      // inconnue, l'icône par défaut, comme à l'écran.
      const icon = calloutIcon(node.attrs?.emoji ?? DEFAULT_CALLOUT_EMOJI);
      if (icon.kind === 'none' || icon.kind === 'image')
        return [{ type: 'blockquote', content: inner() }];
      const emoji = textNode(`${icon.kind === 'text' ? icon.text : DEFAULT_CALLOUT_EMOJI} `);
      const lead =
        first?.type === 'paragraph'
          ? { ...first, content: [emoji, ...children(first)] }
          : { type: 'paragraph', content: [emoji] };
      return [
        {
          type: 'blockquote',
          content: [
            lead,
            ...(first?.type === 'paragraph' ? rest : first ? [first, ...rest] : rest),
          ],
        },
      ];
    }
    case 'details': {
      const summary = children(node).find((c) => c.type === 'detailsSummary');
      const body = children(node).find((c) => c.type === 'detailsContent');
      const level = Number(node.attrs?.heading) || 0;
      const title = (summary ? children(summary) : []).flatMap(simplify);
      const head: PMNode = level
        ? { type: 'heading', attrs: { level }, content: title }
        : {
            type: 'paragraph',
            content: title.map((t) =>
              t.type === 'text' ? { ...t, marks: [...(t.marks ?? []), { type: 'bold' }] } : t,
            ),
          };
      return [head, ...(body ? children(body).flatMap(simplify) : [])];
    }
    case 'columns':
    case 'column':
    case 'detailsContent':
      return inner();
    case 'table':
      return [{ type: 'dataTable', attrs: { table: docTable(node) } }];
    case 'sheetChart':
    case 'databaseChart': {
      // Graphique de tableur (#20) ou de base (#21) : son titre, puis ses données en tableau (lues
      // par `withSheetCharts` et `withDatabaseCharts` au moment de l'export).
      const resolved = node.attrs?.resolved as ResolvedChart | null | undefined;
      if (!resolved) return [];
      const { labels, series } = resolved.data;
      const table: TableData = {
        headers: ['', ...series.map((s) => s.name)],
        rows: labels.map((label, i) => [
          label,
          ...series.map((s) => (s.values[i] === null ? '' : formatValue(s.values[i]))),
        ]),
        align: labels.map(() => ['left', ...series.map(() => 'right' as const)]),
      };
      return [
        {
          type: 'paragraph',
          content: [
            textNode(
              t(
                node.type === 'sheetChart'
                  ? 'spreadsheet.embed.exported'
                  : 'dashboard.embed.exported',
                { title: resolved.title },
              ),
              [{ type: 'italic' }],
            ),
          ],
        },
        { type: 'dataTable', attrs: { table } },
      ];
    }
    case 'jiraList':
    case 'jiraBoard':
      return jiraCollection(node);
    case 'confluenceList':
      return confluenceCollection(node);
    case 'githubPullRequests':
      return githubPullsCollection(node);
    case 'actionButton':
      // Un bouton n'agit que dans l'application.
      return [];
    case 'confluencePage':
      return confluenceCard(node);
    case 'pageLink':
      // Carte de page (#317) : gardée telle quelle, les exports la dessinent en grille.
      if (node.attrs?.display === 'card')
        return [
          {
            type: 'pageCard',
            attrs: {
              title: String(node.attrs?.title || t('exporting.page')),
              columns: Math.max(1, Math.min(3, Number(node.attrs?.columns) || 1)),
            },
          },
        ];
      return [
        {
          type: 'paragraph',
          content: [
            textNode(`📄 ${String(node.attrs?.title || t('exporting.page'))}`, [{ type: 'bold' }]),
          ],
        },
      ];
    case 'pageMention':
      return [textNode(String(node.attrs?.title || t('exporting.page')), node.marks)];
    case 'fileBox': {
      // Encart de fichiers (#295) : son titre en gras, puis la liste des fichiers.
      const title = String(node.attrs?.title ?? '').trim();
      const head: PMNode[] = title
        ? [{ type: 'paragraph', content: [textNode(title, [{ type: 'bold' }])] }]
        : [];
      return [...head, ...inner()];
    }
    case 'transcript': {
      // Transcription (#322) : une phrase par paragraphe, précédée de son horodatage.
      const segments = Array.isArray(node.attrs?.segments)
        ? (node.attrs.segments as { start?: number; text?: string }[])
        : [];
      return segments
        .filter((s) => String(s.text ?? '').trim())
        .map((s) => ({
          type: 'paragraph',
          content: [
            textNode(`[${formatTimestamp(Number(s.start) || 0)}] `, [{ type: 'bold' }]),
            textNode(String(s.text).trim()),
          ],
        }));
    }
    case 'attachment': {
      const name = String(node.attrs?.name || t('exporting.file'));
      const size = Number(node.attrs?.size) || 0;
      return [
        {
          type: 'paragraph',
          content: [textNode(`📎 ${name}${size ? ` (${formatSize(size)})` : ''}`)],
        },
      ];
    }
    case 'dateMention': {
      const date = String(node.attrs?.date ?? '');
      if (!date) return [];
      const text = formatAbsoluteDate({ date, time: (node.attrs?.time as string | null) ?? null });
      const bell = node.attrs?.reminder && node.attrs.reminder !== 'none' ? '🔔 ' : '';
      return [textNode(`${bell}${text}`, node.marks)];
    }
    case 'personMention':
      return [textNode(`@${String(node.attrs?.name ?? '')}`, node.marks)];
    case 'mathInline':
      return [textNode(String(node.attrs?.latex ?? ''), [...(node.marks ?? []), { type: 'math' }])];
    case 'mathBlock':
      return [
        {
          type: 'codeBlock',
          attrs: { language: 'latex', math: true },
          content: [textNode(String(node.attrs?.latex ?? ''))],
        },
      ];
    case 'mermaid':
      return [
        {
          type: 'codeBlock',
          attrs: { language: 'mermaid' },
          content: [textNode(String(node.attrs?.code ?? ''))],
        },
      ];
    case 'embed': {
      const url = String(node.attrs?.url ?? '');
      if (!url) return [];
      const provider = toEmbed(url)?.provider ?? t('exporting.embed');
      return [
        {
          type: 'paragraph',
          content: [
            textNode(t('exporting.embedLine', { provider })),
            textNode(url, [{ type: 'link', attrs: { href: url } }]),
          ],
        },
      ];
    }
    case 'databaseView':
      return [
        {
          type: 'paragraph',
          content: [textNode(t('exporting.databaseView'), [{ type: 'italic' }])],
        },
      ];
    case 'whiteboardView': {
      // Bloc tableau blanc (ADR 0023, lot W1.7) : l'export l'a déjà remplacé par son image
      // (`withWhiteboardViews`), ou a écrit pourquoi il n'en a pas (`issue`). Sans l'un ni l'autre,
      // personne n'a lu le tableau (extrait d'une page, texte donné à l'assistant) : un simple
      // repère, jamais une panne annoncée à tort.
      if (typeof node.attrs?.pageId !== 'string') return [];
      const issue = node.attrs.issue as FrameIssue | undefined;
      const text = issue
        ? t('exporting.whiteboardView.unavailable', {
            reason: t(`editor.whiteboardBlock.issues.${issue}`),
          })
        : t('exporting.whiteboardView.placeholder');
      return [{ type: 'paragraph', content: [textNode(text, [{ type: 'italic' }])] }];
    }
    case 'portfolioView':
      return [
        {
          type: 'paragraph',
          content: [textNode(`▦ ${t('portfolio.exportPlaceholder')}`, [{ type: 'italic' }])],
        },
      ];
    case 'ingredients': {
      // Ingrédients (D7.5) : le nombre de personnes, puis une puce par ingrédient (quantités
      // d'origine) ; un intertitre en gras.
      const { servings, items } = readIngredients(node.attrs);
      const paragraph = (text: string, marks: PMNode['marks'] = undefined): PMNode => ({
        type: 'paragraph',
        content: text ? [textNode(text, marks)] : [],
      });
      const out: PMNode[] = [];
      if (servings)
        out.push(
          paragraph(t('editor.recipe.forPeople', { count: servings }), [{ type: 'italic' }]),
        );
      if (items.length)
        out.push({
          type: 'bulletList',
          content: items.map((item) => ({
            type: 'listItem',
            content: [
              item.section
                ? paragraph(item.text, [{ type: 'bold' }])
                : paragraph(ingredientLine(item, 1, currentLocale())),
            ],
          })),
        });
      return out;
    }
    case 'steps': {
      // Étapes (D7.5) : une liste numérotée.
      const steps = readSteps(node.attrs);
      if (!steps.length) return [];
      return [
        {
          type: 'orderedList',
          attrs: { start: 1 },
          content: steps.map((s) => ({
            type: 'listItem',
            content: [{ type: 'paragraph', content: [textNode(s.text)] }],
          })),
        },
      ];
    }
    case 'tracker': {
      // Grille de suivi (#115) : son titre et son mois, puis un tableau des jours.
      const tracker = readTracker(node.attrs);
      const kind = tracker.kind;
      const month = new Date(`${tracker.month}-01T12:00:00`).toLocaleDateString(currentLocale(), {
        month: 'long',
        year: 'numeric',
      });
      const title = tracker.title || t(`editor.tracker.titlePlaceholder.${kind}`);
      return [
        { type: 'paragraph', content: [textNode(`${title} · ${month}`, [{ type: 'bold' }])] },
        {
          type: 'dataTable',
          attrs: {
            table: trackerTable(tracker, {
              row:
                kind === 'mood'
                  ? t('journal.mood.label')
                  : t(`editor.tracker.titlePlaceholder.${kind}`),
              total: kind === 'mood' ? t('editor.tracker.average') : t('editor.tracker.total'),
              untitled: t(`editor.tracker.rowPlaceholder.${kind}`),
            }),
          },
        },
      ];
    }
    case 'diagram': {
      // Bloc diagramme (#123) : en image SVG aux couleurs d'impression ; PNG pour Word.
      const out = diagramNodeSvg(node.attrs);
      if (!out) return [];
      const raster = typeof node.attrs?.raster === 'string' ? node.attrs.raster : '';
      return [
        {
          type: 'image',
          attrs: {
            src: raster.startsWith('data:image/png;base64,') ? raster : svgDataUrl(out.svg),
            alt: t('exporting.diagram'),
            // Un petit diagramme garde sa taille ; un grand prend la largeur de la page.
            width: Math.min(100, Math.max(30, Math.round(out.width / 7))),
            ratio: out.height / out.width,
          },
        },
      ];
    }
    case 'drawing': {
      let svg: string | null;
      try {
        svg = drawingNodeSvg(node.attrs);
      } catch {
        // Tracé abîmé : une phrase, plutôt qu'un export ou une partie de livre illisible en entier.
        const text = textNode(t('pages.book.export.drawingUnavailable'), [{ type: 'italic' }]);
        return [{ type: 'paragraph', content: [text] }];
      }
      if (!svg) return [];
      const height = Number(node.attrs?.height) || 360;
      // DOCX : rendu en PNG avant l'export (`rasterizeDrawings`), Word ne lit pas le SVG seul.
      const raster = typeof node.attrs?.raster === 'string' ? node.attrs.raster : '';
      // Le SVG produit n'est fait que de caractères ASCII : btoa suffit.
      const src = raster.startsWith('data:image/png;base64,')
        ? raster
        : `data:image/svg+xml;base64,${btoa(svg)}`;
      return [
        {
          type: 'image',
          attrs: { src, alt: t('exporting.drawing'), width: 100, ratio: height / 1000 },
        },
      ];
    }
    case 'text':
      return [shownMarks(node)];
    case 'taskItem':
      return [{ ...node, content: withDue(node, inner()) }];
    default:
      return node.content ? [{ ...node, content: inner() }] : [node];
  }
}

/** Un jour du calendrier : `Date` ferait du 30 février un 2 mars. */
function isRealDay(day: string): boolean {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).getDate() === date;
}

/** Contenu d'une cellule, lu tel quel par `docTable` : ses tâches y prennent leur échéance ici. */
function withDues(node: PMNode): PMNode {
  if (!node.content) return node;
  const content = node.content.map(withDues);
  return { ...node, content: node.type === 'taskItem' ? withDue(node, content) : content };
}

/**
 * Tâche avec son échéance, écrite après son texte comme l'éditeur la montre (#729) : « Appeler le
 * port (jeudi 12 mars 2026) ». Le rappel, la répétition, la priorité et l'indicateur ne servent que
 * dans l'application. Même règle dans un livre (`task_due`, `crates/inkoi-book/src/cards.rs`).
 */
function withDue(task: PMNode, content: PMNode[]): PMNode[] {
  const { due: date, time } = readTaskDetails(task.attrs);
  if (!date || !isRealDay(date)) return content;
  const due = `(${formatAbsoluteDate({ date, time })})`;
  const [first, ...rest] = content;
  // La case devant une image ou un titre : l'échéance prend sa ligne, à côté de la case.
  if (first?.type !== 'paragraph')
    return [{ type: 'paragraph', content: [textNode(due)] }, ...content];
  const last = children(first).at(-1);
  const apart = last && last.type !== 'hardBreak' && !/\s$/.test(last.text ?? '');
  return [{ ...first, content: [...children(first), textNode(apart ? ` ${due}` : due)] }, ...rest];
}

/**
 * Texte avec les marques que l'éditeur montre : le code exclut les marques d'apparence, garde le
 * lien et le terme d'index (`markRules.ts`). Deux appareils peuvent les avoir posées chacun de son
 * côté (gras ici, code là) ; l'éditeur garde alors le code (`compatibleMarks`,
 * `src/features/editor/sharedContent.ts`) et l'export fait de même.
 */
function shownMarks(node: PMNode): PMNode {
  const marks = node.marks ?? [];
  if (marks.length < 2 || !marks.some((m) => m.type === 'code')) return node;
  const kept = new Set<string>(['code', ...CODE_COMPATIBLE]);
  return { ...node, marks: marks.filter((m) => kept.has(m.type)) };
}

export const children = (node: PMNode): PMNode[] => node.content ?? [];

/** Vrai si le nœud contient du texte en ligne (paragraphe-like) plutôt que des blocs. */
export function isInlineContainer(node: PMNode): boolean {
  return children(node).some((c) => c.type === 'text' || c.type === 'hardBreak');
}

export function headingLevel(node: PMNode): 1 | 2 | 3 {
  const level = Number(node.attrs?.level);
  return level === 2 || level === 3 ? level : 1;
}

export function hasMark(node: PMNode, type: string): boolean {
  return !!node.marks?.some((m) => m.type === type);
}

/**
 * Exposant ou indice d'un texte. Les deux à la fois (deux appareils ont posé l'un et l'autre, voir
 * `editor/textMarks.ts`) : l'exposant seul, pour que chaque export écrive une seule position.
 */
export function scriptOf(node: PMNode): 'superscript' | 'subscript' | null {
  if (hasMark(node, 'superscript')) return 'superscript';
  return hasMark(node, 'subscript') ? 'subscript' : null;
}

/** Couleur du texte (marque `textStyle`), normalisée ; `null` si absente. */
export function textColor(node: PMNode): string | null {
  const gradient = readGradient(gradientOf(node, 'textStyle'));
  return (
    safeColor(node.marks?.find((m) => m.type === 'textStyle')?.attrs?.color) ??
    (gradient && solidOfGradient(gradient))
  );
}

/** Couleur de surlignage choisie ; `null` pour le surlignage par défaut ou en l'absence de marque. */
export function highlightColor(node: PMNode): string | null {
  const gradient = readGradient(gradientOf(node, 'highlight'));
  return (
    safeColor(node.marks?.find((m) => m.type === 'highlight')?.attrs?.color) ??
    (gradient && translucent(solidOfGradient(gradient)))
  );
}

/**
 * Dégradé du texte ou du surlignage, tel qu'enregistré ; `null` s'il n'y en a pas ou s'il est invalide.
 * Seul le HTML l'affiche : ailleurs, `textColor` et `highlightColor` rendent sa première couleur.
 */
export function gradientOf(node: PMNode, mark: 'textStyle' | 'highlight'): string | null {
  const value = node.marks?.find((m) => m.type === mark)?.attrs?.gradient;
  return readGradient(value) ? (value as string) : null;
}

export function linkHref(node: PMNode): string | null {
  const href = node.marks?.find((m) => m.type === 'link')?.attrs?.href;
  return typeof href === 'string' && href ? href : null;
}

/** Lien sûr : on écarte `javascript:`, `data:`… (seuls web, mail, téléphone et ancres passent). */
export function safeHref(href: string): string | null {
  const value = href.trim();
  if (/^(https?:|mailto:|tel:|#|\/|\.)/i.test(value)) return value;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return null;
}

/** Ticket Jira : « KEY — titre » lié, puis statut, type, personne assignée et priorité. */
function jiraParts(node: PMNode): { title: PMNode[]; description: PMNode[]; site: string } | null {
  const issue = node.attrs?.issue as
    | {
        key: string;
        summary: string;
        url: string;
        siteName: string;
        status?: { name: string } | null;
        issueType?: { name: string } | null;
        assignee?: { name: string } | null;
        priority?: { name: string } | null;
      }
    | null
    | undefined;
  const reference = typeof node.attrs?.reference === 'string' ? node.attrs.reference : '';
  if (!issue) {
    if (!reference) return null;
    const href = /^https?:\/\//.test(reference) ? reference : null;
    return {
      title: [
        {
          type: 'text',
          text: reference,
          marks: href ? [{ type: 'link', attrs: { href } }, { type: 'bold' }] : [{ type: 'bold' }],
        },
      ],
      description: [],
      site: 'Jira',
    };
  }
  const details = [
    issue.status?.name,
    issue.issueType?.name,
    issue.assignee
      ? t('exporting.jira.assignedTo', { name: issue.assignee.name })
      : t('exporting.jira.unassigned'),
    issue.priority
      ? t('exporting.jira.priority', { name: issue.priority.name.toLowerCase() })
      : null,
  ].filter(Boolean);
  return {
    title: [
      {
        type: 'text',
        text: `${issue.key} — ${issue.summary}`,
        marks: [{ type: 'link', attrs: { href: issue.url } }, { type: 'bold' }],
      },
    ],
    description: [{ type: 'text', text: details.join(' · ') }],
    site: `Jira · ${issue.siteName}`,
  };
}

/**
 * Bloc `githubIssue` : `owner/repo#n — titre` lié à l'issue, puis état, étiquettes et personnes,
 * tirés de la dernière version enregistrée dans le bloc (lisible hors ligne).
 */
function githubParts(
  node: PMNode,
): { title: PMNode[]; description: PMNode[]; site: string } | null {
  const issue = node.attrs?.issue as
    | {
        title: string;
        url: string;
        state: 'open' | 'closed';
        stateReason?: string | null;
        labels?: { name: string }[];
        assignees?: { login: string }[];
      }
    | null
    | undefined;
  const reference = typeof node.attrs?.reference === 'string' ? node.attrs.reference : '';
  if (!reference) return null;
  if (!issue)
    return {
      title: [{ type: 'text', text: reference, marks: [{ type: 'bold' }] }],
      description: [],
      site: 'GitHub',
    };
  const state =
    issue.state === 'open'
      ? t('github.issues.state.open')
      : issue.stateReason === 'not-planned'
        ? t('github.issues.state.notPlanned')
        : t('github.issues.state.closed');
  const details = [
    state,
    ...(issue.labels ?? []).map((l) => l.name),
    ...(issue.assignees ?? []).map((a) => `@${a.login}`),
  ];
  const href = /^https?:\/\//.test(issue.url) ? issue.url : null;
  return {
    title: [
      {
        type: 'text',
        text: `${reference} — ${issue.title}`,
        marks: href ? [{ type: 'link', attrs: { href } }, { type: 'bold' }] : [{ type: 'bold' }],
      },
    ],
    description: [{ type: 'text', text: details.join(' · ') }],
    site: 'GitHub',
  };
}

/** Bloc `calc` : `expr = résultat`. */
export function calcParts(node: PMNode): { expr: string; result: string } {
  const expr = String(node.attrs?.expr ?? '').trim();
  if (!expr) return { expr: '', result: '' };
  const value = evaluateExpression(normalizeInline(expr));
  return { expr, result: isError(value) ? value.code : formatValue(value) };
}

export function calcText(node: PMNode): string {
  const { expr, result } = calcParts(node);
  return expr ? `${expr} = ${result}` : '';
}

export function orderedStart(node: PMNode): number {
  const start = Number(node.attrs?.start);
  return Number.isFinite(start) && start > 0 ? Math.floor(start) : 1;
}

export const isChecked = (node: PMNode): boolean => node.attrs?.checked === true;

/**
 * Bloc `linkPreview` sous forme de nœuds en ligne (titre gras et lié, puis description),
 * pour réutiliser l'échappement et le filtrage des liens de chaque format.
 */
export function linkPreviewParts(node: PMNode): {
  title: PMNode[];
  description: PMNode[];
  site: string;
  /** Disposition de l'aperçu (`@/lib/linkLayout`) ; `small` pour une carte Jira ou GitHub. */
  layout: LinkLayout;
} | null {
  const issue =
    node.type === 'jiraIssue'
      ? jiraParts(node)
      : node.type === 'githubIssue'
        ? githubParts(node)
        : undefined;
  if (issue !== undefined) return issue && { ...issue, layout: 'small' };
  const url = typeof node.attrs?.url === 'string' ? node.attrs.url.trim() : '';
  if (!url) return null;
  const text = (key: string) =>
    typeof node.attrs?.[key] === 'string' ? (node.attrs[key] as string).trim() : '';
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // adresse non standard : affichée telle quelle
  }
  // Textes saisis, ou ceux du site ; ni description en ligne ni pour le lecteur. L'adresse reste
  // toujours, sur le titre.
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  const shown = shownTexts(attrs);
  const description = shown.description?.trim() ?? '';
  return {
    layout: linkLayoutOf(attrs),
    title: [
      {
        type: 'text',
        text: shown.title?.trim() || url,
        marks: [{ type: 'link', attrs: { href: url } }, { type: 'bold' }],
      },
    ],
    description: description ? [{ type: 'text', text: description }] : [],
    site: text('siteName') || host,
  };
}

// --- Format des blocs (#317) --------------------------------------------------------------------

export type ExportAlign = 'left' | 'center' | 'right' | 'justify';
export type ExportDecoration = 'focus' | 'block';

/** Alignement d'un paragraphe ou d'un titre (`left` par défaut). */
export function blockAlign(node: PMNode): ExportAlign {
  const align = node.attrs?.align;
  return align === 'center' || align === 'right' || align === 'justify' ? align : 'left';
}

/** Retrait d'un paragraphe ou d'un titre, en crans de 0 à 4. */
export const blockIndent = (node: PMNode): number =>
  Math.max(0, Math.min(4, Math.round(Number(node.attrs?.indent) || 0)));

/** Style d'un paragraphe : « Fort », « Légende » ou corps (`null`). */
export function paragraphVariant(node: PMNode): 'strong' | 'caption' | null {
  const variant = node.attrs?.variant;
  return variant === 'strong' || variant === 'caption' ? variant : null;
}

/** Police propre d'un bloc (identifiant de `FONT_STACKS`), ou `null`. */
export const blockFont = (node: PMNode): string | null =>
  typeof node.attrs?.font === 'string' ? node.attrs.font : null;

export function decorationOf(node: PMNode): ExportDecoration | null {
  const decoration = node.attrs?.decoration;
  return decoration === 'focus' || decoration === 'block' ? decoration : null;
}

/** Un bloc simplifié en plusieurs (encadré, dépliant…) garde la décoration de l'original. */
function keepDecoration(source: PMNode, blocks: PMNode[]): PMNode[] {
  const decoration = decorationOf(source);
  if (!decoration) return blocks;
  return blocks.map((b) => (decorationOf(b) ? b : { ...b, attrs: { ...b.attrs, decoration } }));
}

/** Suite de blocs voisins rendus ensemble : décorés pareil, ou cartes de pages en grille. */
export type BlockRun =
  | { kind: 'block'; node: PMNode }
  | { kind: 'decoration'; decoration: ExportDecoration; nodes: PMNode[] }
  | { kind: 'cards'; columns: number; nodes: PMNode[] };

/**
 * Regroupe les blocs : des voisins de même décoration forment un ensemble (une barre, un fond),
 * des cartes de pages voisines une grille (colonnes de la première).
 */
export function blockRuns(nodes: PMNode[]): BlockRun[] {
  const runs: BlockRun[] = [];
  for (const node of nodes) {
    const last = runs[runs.length - 1];
    const decoration = decorationOf(node);
    if (decoration) {
      // Sans sa décoration à l'intérieur de l'ensemble, qui la dessine une seule fois.
      const bare = { ...node, attrs: { ...node.attrs, decoration: null } };
      if (last?.kind === 'decoration' && last.decoration === decoration) last.nodes.push(bare);
      else runs.push({ kind: 'decoration', decoration, nodes: [bare] });
    } else if (node.type === 'pageCard') {
      if (last?.kind === 'cards') last.nodes.push(node);
      else runs.push({ kind: 'cards', columns: Number(node.attrs?.columns) || 1, nodes: [node] });
    } else runs.push({ kind: 'block', node });
  }
  return runs;
}

/** Titre d'une carte de page exportée. */
export const cardTitle = (node: PMNode) => `📄 ${String(node.attrs?.title ?? '')}`;
