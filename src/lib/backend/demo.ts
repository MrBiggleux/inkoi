import type { AiConfig, AiRequest, AiText } from '../ai/types';
import { buildArchive, readArchive, withoutSecrets, type ImportReport } from '../archive';
import { imageTypeOfId, newAttachmentId } from '../attachmentId';
import type { ConfluenceConfig, ConfluencePage, ConfluenceSite } from '../confluence';
import type { ConnectorInfo } from '../connectors';
import type { GitHubConfig } from '../github';
import type { GoogleCalendarConfig } from '../googleCalendar';
import type { JiraConfig, JiraIssue } from '../jira';
import {
  readNotionExport,
  zipMarkdown,
  type ConvertedExport,
  type NotionReport,
  type Reimport,
} from '../notionImport';
import {
  DEFAULT_TRASH_RETENTION_DAYS,
  TRASH_RETENTION_KEY,
  type Page,
  type PageCover,
  type PageKind,
  type JournalStatus,
  type PageMeta,
  type PageSummary,
  type Space,
  type TrashEntry,
  type BookContent,
  type WidgetResult,
  type PageVersion,
  type VersionSummary,
  type VersionOrigin,
  type VersionPolicy,
  type StorageUsage,
} from '../types';
import { DEMO_NOTION_ITEMS, demoNotionPages } from './demoNotion';
import { DEMO_MANUSCRIPT, DEMO_PARAGRAPHS } from './demoManuscript';
import { DEMO_ONENOTE_NODES, DEMO_ONENOTE_PAGES, demoOneNoteId } from './demoOneNote';
import { createDemoGoogleCalendar } from './demoGoogleCalendar';
import { createDemoGoodnotes } from './demoGoodnotes';
import type { Reply } from '@bestiaire/ai';
import type { ToolLogEntry, ToolOutcome } from '../ai/tools';
import { demoToolCatalog, demoToolReply } from './demoAiTools';
import { createDemoMcp, MCP_CONNECTOR } from './demoMcp';
import { createDemoGitHub, GITHUB_DEMO_ACTIONS } from './demoGitHub';
import { emptySchema, isKnownKind, isWritableByCore } from '../pageKinds';
import { lightNotebook, mergeNotebookPages, readNotebook } from '../notebook';
import { citingPages, linkedIssues, linkSources } from '../pageLinks';
import { bookContentError, bookOutline, countWords } from '../book';
import { localDay, recordWriting, writingStats, type WritingRecord } from '../writing';
import { pageTasks } from '../tasks';
import { lightRows, notesToDoc, rowPreview } from '../rowContent';
import {
  applyPageImageMove,
  applyRowImageMove,
  contentRefs,
  converts,
  coverRef,
  lightenGesture,
  showsAsCover,
} from './demoRowImage';
import { MARK_END, MARK_START, rowTitleMatches, searchBlocks, titleWords } from '../searchText';
import { findFolded, findFoldedWord, foldText, foldWords } from '../fold';
import {
  COMMAND_SETTINGS_KEY,
  type CommandSettings,
  type ShellChunk,
  type ShellResult,
} from '../shell';
import { RECIPES_WEB_IMPORT_KEY, type WebRecipe } from '../recipes';
import type { Recording } from '../recordings';
import type { TranscribeLanguage, Transcript } from '../transcribe';
import {
  attach,
  demoDocJson,
  editDemoDoc,
  HEAVY_PAGE_BYTES,
  heavyDemoDocument,
  lacksDependency,
  lightenDemoContent,
  lightenDemoDoc,
  openDemoDoc,
} from './demoLighten';
import {
  attachmentInventory,
  purgeDue,
  setAside,
  type DemoAttachmentSources,
} from './demoAttachments';
import { demoPageSizeError, DemoPages } from './demoSchema';
import {
  filledWhiteboard,
  lightOutsidePlane,
  lightWhiteboard,
  mergeWhiteboard,
  whiteboardContentError,
  whiteboardRegions,
  writeWhiteboard,
} from './demoWhiteboard';
import { createDemoSync, DEMO_SYNC_STARTS } from './demoSync';
import { applyLibraryChange } from './demoDecorLibrary';
import { BackendError } from './errors';
import type { DatabaseContent } from '@/features/database/model';
import type { DocNode } from '@/features/editor/blockRefs';
import type { Backend, BookFigure } from './index';

/*
 * Moteur de démonstration (ADR 0002), comme celui de Gitsune : tout est en mémoire et se perd au
 * rechargement. Il sert à `npm run dev` (interface sans Rust, rechargement instantané) et aux
 * captures Playwright. Les pages d'exemple viennent du premier lancement (`seedWorkspace`, avec
 * des exemples en plus en démo) ; l'IA, Jira, Confluence, Google Agenda et la synchronisation sont simulés.
 *
 * Comme `tauri.ts`, ce module est chargé par `await import` depuis `index.ts` : il n'importe que
 * des types et `errors.ts` (vérifié par `scripts/check-bundle.mjs`).
 */

const AI_PROVIDER_KEY = 'ai.provider';
/** Espace « Personnel » de la migration (E1.3) ; recopié de `types.ts` pour n'importer que des types. */
const PERSONAL_SPACE = 'personal';

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  gemini: 'Gemini',
};

/** Recette rendue par `recipesFetch` en démo (D7.7). */
const DEMO_WEB_RECIPE: WebRecipe = {
  url: '',
  title: 'Tarte fine aux pommes',
  description: 'Une tarte croustillante et peu sucrée, prête en une heure.',
  image: null,
  servings: 6,
  yieldText: null,
  prepMinutes: 20,
  cookMinutes: 35,
  totalMinutes: 55,
  category: 'Dessert',
  ingredients: [
    '1 pâte feuilletée',
    '4 pommes',
    '30 g de beurre',
    '2 cuillères à soupe de sucre',
    'cannelle',
  ],
  steps: [
    'Préchauffer le four à 200 °C.',
    'Étaler la pâte et la piquer à la fourchette.',
    'Disposer les pommes en fines tranches, parsemer de beurre, de sucre et de cannelle.',
    'Cuire 35 min, jusqu’à ce que la pâte soit dorée.',
  ],
  missing: ['photo'],
};
const unavailable = (): Promise<never> => Promise.reject(new BackendError('unavailableInBrowser'));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Choix d'un fichier dans le navigateur (`null` si l'utilisateur annule). */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/* ── IA simulée ──────────────────────────────────────────────────────────── */

/** Texte choisi par l'utilisateur : ce qui suit le séparateur `---` de la consigne. */
const selectedText = (prompt: string) => prompt.split('\n---\n').pop()?.trim() ?? prompt;

const sentences = (text: string) =>
  text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Fautes connues de la démo (« Relire et corriger ») : extrait → correction et raison. */
const DEMO_FIXES: [RegExp, string, string][] = [
  [/\bfote\b/, 'faute', 'orthographe'],
  [/\bfrase\b/, 'phrase', 'orthographe'],
  [/\binconnnu\b/, 'inconnu', 'orthographe'],
  [/\bteh\b/, 'the', 'spelling'],
  [/\brecieve\b/, 'receive', 'spelling'],
  [/ {2,}/, ' ', 'espace en trop'],
  [/ ,/, ',', 'ponctuation'],
];

/**
 * Relecture simulée (#103) : propositions JSON pour les fautes connues de la démo et une
 * majuscule manquante en début de bloc.
 */
function simulateReview(prompt: string): string {
  let blocks: { i: number; text: string }[] = [];
  try {
    blocks = JSON.parse(selectedText(prompt)) as typeof blocks;
  } catch {
    return '[]';
  }
  const out: { i: number; find: string; replace: string; reason: string }[] = [];
  for (const { i, text } of blocks) {
    for (const [pattern, replace, reason] of DEMO_FIXES) {
      const found = pattern.exec(text);
      if (found) out.push({ i, find: found[0], replace, reason });
    }
    const first = /^\p{Ll}[\p{L}’']*/u.exec(text);
    if (first) out.push({ i, find: first[0], replace: capitalize(first[0]), reason: 'majuscule' });
  }
  return JSON.stringify(out);
}

/** Début de ligne Markdown (titre, puce, case, numéro, citation) gardé par les simulations. */
const LINE = /^(\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,3}[.)]\s+|>\s?)?)(.*\S.*)$/;

/** Traduction simulée (#104) : structure gardée, chaque ligne marquée de la langue demandée. */
function simulateTranslation(prompt: string, text: string): string {
  const language = /^Traduis en (.+?) le texte/.exec(prompt)?.[1] ?? '?';
  return text
    .split('\n')
    .map((line) =>
      line.replace(LINE, (_, start: string, rest: string) => `${start}${rest} [${language}]`),
    )
    .join('\n');
}

/**
 * Mise en forme simulée (#104) : le premier paragraphe devient un titre, un paragraphe de
 * plusieurs phrases une liste, et le mot avant « : » passe en gras.
 */
function simulateFormat(text: string): string {
  const blocks = text.split(/\n{2,}/);
  return blocks
    .map((block, i) => {
      if (LINE.exec(block)?.[1]?.trim()) return block;
      const bold = block.replace(/^([^:\n*]{2,40}) :/, '**$1** :');
      if (i === 0 && blocks.length > 1 && block.length < 80)
        return `## ${block.replace(/[.:]$/, '')}`;
      const parts = sentences(bold);
      return parts.length > 1 ? parts.map((s) => `- ${s}`).join('\n') : bold;
    })
    .join('\n\n');
}

/**
 * Discussion simulée (#7) : avec la page jointe, ses titres et ses premières lignes ; sans page,
 * une réponse qui le rappelle. La question reste la dernière ligne envoyée.
 */
function simulateChat(request: AiRequest): string {
  const question = selectedText(request.prompt);
  const page = /a partagé la page « (.+?) »[^\n]*:\n\n([\s\S]*)$/.exec(request.system ?? '');
  if (!page)
    return `Je n'ai pas la page sous les yeux ; cochez « Joindre la page » pour que je la lise.\n\nVotre question : ${question}`;
  const lines = page[2]
    .split('\n')
    .map((l) => l.replace(/^#+\s*|^[-*]\s+(\[[ x]\]\s+)?/, '').trim())
    .filter(Boolean)
    .slice(1, 4);
  return `## D'après « ${page[1]} »\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\nVotre question : ${question}`;
}

/** Réponse plausible selon l'action demandée : la démo ne contacte aucun service. */
const DEMO_MODELS = [
  { id: 'tiny' as const, file: 'ggml-tiny.bin', size: 77_691_713 },
  { id: 'base' as const, file: 'ggml-base.bin', size: 147_951_465 },
  { id: 'small' as const, file: 'ggml-small.bin', size: 487_601_967 },
];

/** Transcription simulée : des phrases d'exemple réparties sur la durée du son (ms). */
export function simulateTranscript(durationMs: number, language: TranscribeLanguage): Transcript {
  const sentences = [
    'Bonjour, voici une note vocale enregistrée dans la démo.',
    'Il faut préparer la réunion de lundi et envoyer le devis à Camille.',
    'Penser aussi à relire le compte rendu avant vendredi.',
  ];
  const step = Math.max(durationMs, 3000) / sentences.length;
  return {
    language: language === 'auto' ? 'fr' : language,
    segments: sentences.map((text, i) => ({
      start: Math.round(i * step),
      end: Math.round((i + 1) * step),
      text,
    })),
  };
}

/**
 * Sortie simulée d'une commande (moteur démo) : quelques lignes colorées comme celles d'un outil
 * de build, avec leur délai, pour voir le flux, les couleurs ANSI et le bouton « Arrêter ».
 */
export function simulateShell(command: string): (ShellChunk & { delay: number })[] {
  const esc = '\u001b';
  const lines: (ShellChunk & { delay: number })[] = [
    { stream: 'out', text: `$ ${command.trim()}\n`, delay: 150 },
  ];
  if (/build/.test(command))
    lines.push(
      {
        stream: 'out',
        text: `${esc}[36mvite v7.1.0${esc}[0m building for production...\n`,
        delay: 400,
      },
      { stream: 'out', text: `${esc}[32m✓${esc}[0m 1342 modules transformed.\n`, delay: 900 },
      {
        stream: 'err',
        text: `${esc}[33m(!) Some chunks are larger than 500 kB${esc}[0m\n`,
        delay: 300,
      },
      { stream: 'out', text: `dist/index.html   ${esc}[2m0.62 kB${esc}[0m\n`, delay: 200 },
      { stream: 'out', text: `${esc}[32m✓ built in 2.41s${esc}[0m\n`, delay: 250 },
    );
  else
    lines.push(
      { stream: 'out', text: 'README.md\npackage.json\nsrc\n', delay: 300 },
      { stream: 'out', text: `${esc}[32mdone${esc}[0m\n`, delay: 200 },
    );
  return lines;
}

/**
 * Mise en forme simulée d'une transcription (#322) : titre et résumé au premier morceau, puis
 * les phrases en section et les « il faut… » en tâches, une date en mention.
 */
export function simulateTranscriptFormat(prompt: string): string {
  const today = /aujourd'hui : (\d{4}-\d{2}-\d{2})/.exec(prompt)?.[1] ?? '2026-11-20';
  const lines = (prompt.split('\n---\n')[1] ?? '')
    .split('\n')
    .map((l) => l.replace(/^\[[\d:]+\]\s*/, '').trim())
    .filter(Boolean);
  const tasks = lines.filter((l) => /il faut|penser à|envoyer|préparer/i.test(l));
  const notes = lines.filter((l) => !tasks.includes(l));
  const first = !/partie [2-9]/.test(prompt);
  return [
    ...(first ? ['# Note vocale', '', '## Résumé', '', lines.slice(0, 2).join(' '), ''] : []),
    ...(notes.length ? ['## Notes', '', ...notes.map((l) => `- ${l}`), ''] : []),
    ...(tasks.length
      ? ['## À faire', '', ...tasks.map((l, i) => `- [ ] ${l}${i === 0 ? ` (@${today})` : ''}`)]
      : []),
  ].join('\n');
}

/** Intitulé court (quelques mots) tiré d'une phrase, pour un diagramme simulé. */
function shortLabel(sentence: string, words = 5): string {
  const parts = sentence
    .replace(/^[-*+]\s+|^\d+[.)]\s+|^#+\s+|[.!?…:;]+$/g, '')
    .split(/\s+/)
    .filter(Boolean);
  return capitalize(parts.slice(0, words).join(' ') + (parts.length > words ? '…' : ''));
}

/**
 * Diagrammes simulés (#125) : carte mentale en liste Markdown imbriquée, logigramme en
 * Mermaid, complétion qui ajoute quelques branches ou étapes, comme le ferait un modèle.
 */
function simulateDiagram(prompt: string): string | null {
  const source = prompt.split(/\nTexte :\n/)[1] ?? '';
  const lines = source
    .split(/\n+|(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2);
  if (/^Construis une carte mentale/.test(prompt)) {
    const [first, ...rest] = lines.length ? lines : ['Sujet'];
    const center = shortLabel(first, 4);
    const branches = (rest.length ? rest : [first]).slice(0, 6).map((line) => {
      const words = line.replace(/[.!?…]+$/, '').split(/\s+/);
      const ideas = [words.slice(3, 7), words.slice(7, 11)]
        .filter((w) => w.length >= 2)
        .map((w) => `    - ${capitalize(w.join(' '))}`);
      return [`  - ${shortLabel(line, 3)}`, ...ideas].join('\n');
    });
    return [`- ${center}`, ...branches].join('\n');
  }
  if (/^Construis un logigramme/.test(prompt)) {
    const steps = (lines.length ? lines : ['Traiter la demande']).slice(0, 7);
    const out = ['```mermaid', 'flowchart TB', '  start([Début])'];
    // Lien vers l'étape suivante : « -->|oui| » après une décision.
    let link = 'start -->';
    steps.forEach((line, i) => {
      const id = `s${i + 1}`;
      const question = /\?|\bsi\b/i.test(line);
      out.push(
        question
          ? `  ${id}{"${shortLabel(line.replace(/^si\s+/i, ''), 4).replace(/…$/, '')} ?"}`
          : `  ${id}["${shortLabel(line)}"]`,
        `  ${link} ${id}`,
      );
      if (question && i > 0) out.push(`  ${id} -->|non| s${i}`);
      link = question ? `${id} -->|oui|` : `${id} -->`;
    });
    out.push('  stop([Fin])', `  ${link} stop`, '```');
    return out.join('\n');
  }
  if (/^Complète la carte mentale/.test(prompt)) {
    const map = (prompt.split(/\nCarte :\n/)[1] ?? '').trimEnd();
    return `${map}\n  - Questions ouvertes\n    - Qui décide ?\n    - Quel budget ?\n  - Prochaines étapes\n    - Fixer une date\n    - Prévenir l’équipe`;
  }
  if (/^Complète le logigramme/.test(prompt)) {
    const code = /```mermaid\n([\s\S]*?)```/.exec(prompt)?.[1]?.trimEnd() ?? '';
    const ids = [...code.matchAll(/\bn(\d+)\b/g)].map((m) => Number(m[1]));
    if (!ids.length) return null;
    const max = Math.max(...ids);
    // Dernière forme sans lien sortant : la suite du parcours s'y rattache.
    const sources = new Set([...code.matchAll(/\b(n\d+)\s+-/g)].map((m) => m[1]));
    const last = [...new Set(ids)]
      .map((n) => `n${n}`)
      .filter((id) => !sources.has(id))
      .pop();
    const from = last ?? `n${max}`;
    return [
      '```mermaid',
      code,
      `  ${from} --> n${max + 1}["Vérifier le résultat"]`,
      `  n${max + 1} --> n${max + 2}{"Conforme ?"}`,
      `  n${max + 2} -->|oui| n${max + 3}["Archiver"]`,
      `  n${max + 2} -.->|non| ${from}`,
      '```',
    ].join('\n');
  }
  return null;
}

/** Définition simulée (bulle « Définir ») : le format JSON demandé, à partir de l'expression. */
function simulateDefinition(prompt: string): string {
  const term = /« (.+?) »/.exec(prompt)?.[1] ?? 'mot';
  return JSON.stringify({
    lemma: term.toLowerCase(),
    partOfSpeech: 'nom masculin',
    senses: [
      `Dans cette phrase, « ${term} » désigne la chose dont parle l’auteur (définition simulée par le mode démo).`,
      'Sens plus général, donné ici pour l’exemple.',
    ],
    register: '',
    synonyms: ['équivalent', 'synonyme'],
  });
}

export function simulateAnswer(request: AiRequest): string {
  const prompt = request.prompt;
  if (request.system?.includes('assistant de discussion')) return simulateChat(request);
  if (/"find"/.test(prompt)) return simulateReview(prompt);
  const text = selectedText(prompt);
  const parts = sentences(text);
  if (/^Traduis en /.test(prompt)) return simulateTranslation(prompt, text);
  if (/^Donne la définition/.test(prompt)) return simulateDefinition(prompt);
  if (/^Propose de \d+ à \d+ widgets/.test(prompt)) return simulateDashboard(prompt);
  const diagram = simulateDiagram(prompt);
  if (diagram !== null) return diagram;
  if (/^Mets en forme/.test(prompt)) return simulateFormat(text);
  if (request.system?.includes('transcription horodatée')) return simulateTranscriptFormat(prompt);
  if (/résume/i.test(prompt))
    return parts
      .slice(0, 3)
      .map((s) => `- ${capitalize(s.replace(/[.!?]$/, ''))}`)
      .join('\n');
  if (/actions à faire|tâches/i.test(prompt))
    return (parts.length ? parts : [text])
      .map((s) => `- [ ] ${capitalize(s.replace(/^[-*+]\s+|[.!?]$/g, ''))}`)
      .join('\n');
  if (/poursuis|continuer/i.test(prompt))
    return 'Pour la suite, nous fixerons les prochaines étapes et nous ferons un point la semaine prochaine.';
  // Améliorer, reformuler, consigne libre : phrases nettoyées, majuscule et point final.
  return parts.map((s) => capitalize(/[.!?…]$/.test(s) ? s : `${s}.`)).join(' ');
}

/**
 * Tableau de bord proposé (C6.4) : des widgets tirés des propriétés envoyées (la ligne JSON qui
 * suit « Propriétés »), comme le ferait un modèle.
 */
function simulateDashboard(prompt: string): string {
  const line = prompt.split('\n').find((l) => l.startsWith('[{'));
  const props = (line ? JSON.parse(line) : []) as {
    id: string;
    name: string;
    type: string;
    computed?: boolean;
  }[];
  const usable = props.filter((p) => !p.computed);
  const number = usable.find((p) => p.type === 'number');
  const select = usable.find((p) => p.type === 'select' || p.type === 'multiSelect');
  const date = usable.find((p) => p.type === 'date');
  const widgets: unknown[] = [
    { type: 'count', title: 'Lignes', reason: 'Le volume de la base, d’un coup d’œil.' },
  ];
  if (number)
    widgets.push({
      type: 'metric',
      title: `Total ${number.name.toLowerCase()}`,
      reason: `La somme de « ${number.name} » résume l’ensemble.`,
      aggregate: { op: 'sum', property: number.id },
    });
  if (select)
    widgets.push({
      type: 'chart',
      title: `Par ${select.name.toLowerCase()}`,
      reason: `La répartition par « ${select.name} » montre où en sont les lignes.`,
      aggregate: { op: 'count' },
      groupBy: { property: select.id },
      chart: 'donut',
    });
  if (date)
    widgets.push({
      type: 'timeline',
      title: 'À venir',
      reason: `Les dates de « ${date.name} » sur une frise, avec aujourd’hui.`,
      date: date.id,
    });
  widgets.push({
    type: 'list',
    title: number ? `Plus grands ${number.name.toLowerCase()}` : 'Dernières lignes',
    reason: 'Les lignes qui comptent le plus.',
    rows: { limit: 5, properties: [number?.id, select?.id].filter(Boolean) },
    ...(number ? { sort: { property: number.id, direction: 'desc' } } : {}),
  });
  return JSON.stringify({ widgets });
}

/* ── Jira simulé ─────────────────────────────────────────────────────────── */

const DEMO_SITE = {
  id: 'demo',
  name: 'Acme (démo)',
  baseUrl: 'https://acme.atlassian.net',
  deployment: 'cloud' as const,
  auth: { type: 'basic' as const, username: 'camille@acme.example', token: '', hasToken: true },
  defaultProject: 'ACME',
};

type Category = 'new' | 'indeterminate' | 'done';

function issue(
  n: number,
  summary: string,
  status: [string, Category],
  assignee: string | null,
  priority: string,
  type = 'Tâche',
): JiraIssue {
  const key = `ACME-${n}`;
  return {
    key,
    siteId: DEMO_SITE.id,
    siteName: DEMO_SITE.name,
    url: `${DEMO_SITE.baseUrl}/browse/${key}`,
    summary,
    status: { name: status[0], category: status[1] },
    issueType: { name: type, iconUrl: null },
    priority: { name: priority, iconUrl: null },
    assignee: assignee ? { name: assignee, avatarUrl: null } : null,
    reporter: { name: 'Camille Martin', avatarUrl: null },
    project: 'ACME',
    created: '2026-10-12T09:00:00Z',
    updated: '2026-10-28T16:30:00Z',
    dueDate: n % 3 === 0 ? '2026-11-07' : null,
    resolution: status[1] === 'done' ? 'Terminé' : null,
    labels: n % 2 ? ['interface'] : ['cœur'],
    description: null,
  };
}

const TODO: [string, Category] = ['À faire', 'new'];
const DOING: [string, Category] = ['En cours', 'indeterminate'];
const REVIEW: [string, Category] = ['En revue', 'indeterminate'];
const DONE: [string, Category] = ['Terminé', 'done'];

/** Tickets fictifs du site de démonstration ; « Camille Martin » est l'utilisateur. */
export const DEMO_ISSUES: JiraIssue[] = [
  issue(101, 'Fenêtre des réglages redimensionnable', DONE, 'Camille Martin', 'Moyenne'),
  issue(102, 'Recherche plein texte avec extraits', DOING, 'Camille Martin', 'Haute', 'Story'),
  issue(103, 'Logos des connecteurs dans les réglages', REVIEW, 'Noah Bernard', 'Basse'),
  issue(104, 'Export PDF des tableaux de bord', TODO, null, 'Moyenne', 'Story'),
  issue(105, 'Plantage au collage d’une image très large', DOING, 'Léa Dubois', 'Haute', 'Bogue'),
  issue(106, 'Mentions dans les commentaires des cartes', TODO, 'Camille Martin', 'Moyenne'),
  issue(107, 'Thème Lanterne : contraste des liens', DONE, 'Noah Bernard', 'Basse', 'Bogue'),
  issue(108, 'Rappels des tâches au démarrage', REVIEW, 'Camille Martin', 'Haute'),
];

const byKey = (key: string) => DEMO_ISSUES.find((i) => i.key === key.toUpperCase());

function jiraAction(action: string, input: Record<string, unknown>): unknown {
  switch (action) {
    case 'resolve': {
      const reference = String(input.reference ?? '');
      const key = reference.split('/').pop() ?? reference;
      const found = byKey(key);
      // Mêmes codes que `bestiaire-connectors` (kit du Bestiaire).
      if (!found) throw new BackendError('connectorIssueNotFound', key.toUpperCase());
      return found;
    }
    case 'get_issues':
      return ((input.keys as string[]) ?? []).map(byKey).filter(Boolean);
    case 'search': {
      const query = String(input.query ?? '').toLowerCase();
      return DEMO_ISSUES.filter(
        (i) => i.key.toLowerCase().includes(query) || i.summary.toLowerCase().includes(query),
      ).slice(0, Number(input.limit ?? 8));
    }
    case 'test':
      return {
        serverTitle: 'Acme',
        version: 'Cloud',
        deploymentType: 'Cloud',
        user: 'Camille Martin',
      };
    case 'my_issues':
      return {
        issues: DEMO_ISSUES.filter(
          (i) => i.assignee?.name === 'Camille Martin' && i.status?.category !== 'done',
        ),
        truncated: false,
      };
    case 'query': {
      const jql = String(input.jql ?? '');
      const mine = /currentUser\(\)/.test(jql) || input.filterId === 'mes-tickets';
      const issues = DEMO_ISSUES.filter(
        (i) => !mine || (i.assignee?.name === 'Camille Martin' && i.status?.category !== 'done'),
      );
      return { issues, truncated: false };
    }
    case 'filters':
      return [
        {
          id: 'mes-tickets',
          name: 'Mes tickets en cours',
          jql: null,
          favourite: true,
          owner: 'Camille Martin',
        },
        {
          id: 'sprint',
          name: 'Sprint en cours',
          jql: null,
          favourite: true,
          owner: 'Noah Bernard',
        },
      ];
    case 'boards':
      return [{ id: 1, name: 'Tableau ACME', kind: 'kanban', project: 'ACME' }];
    case 'board':
      return {
        id: 1,
        name: 'Tableau ACME',
        kind: 'kanban',
        sprint: null,
        truncated: false,
        columns: [TODO, DOING, REVIEW, DONE].map(([name]) => ({
          name,
          issues: DEMO_ISSUES.filter((i) => i.status?.name === name),
        })),
      };
    case 'mentions':
      return DEMO_ISSUES.filter((i) => i.key === 'ACME-102' || i.key === 'ACME-105');
    default:
      throw new BackendError('connectorActionNotFound', action);
  }
}

/* ── Confluence simulé ───────────────────────────────────────────────────── */

const DEMO_CONFLUENCE_SITE: ConfluenceSite = {
  id: 'demo',
  name: 'Acme (démo)',
  baseUrl: 'https://acme.atlassian.net',
  deployment: 'cloud',
  auth: { type: 'basic', username: 'camille@acme.example', token: '', hasToken: true },
};

type DemoPage = ConfluencePage & { favourite: boolean; watched: boolean };

function confluencePage(
  id: number,
  title: string,
  space: [string, string],
  author: string,
  modified: string,
  flags: { favourite?: boolean; watched?: boolean },
  kind: 'page' | 'blogpost' = 'page',
): DemoPage {
  const path = kind === 'blogpost' ? `blog/2026/10/20/${id}` : `pages/${id}`;
  return {
    id: String(id),
    siteId: DEMO_CONFLUENCE_SITE.id,
    siteName: DEMO_CONFLUENCE_SITE.name,
    url: `${DEMO_CONFLUENCE_SITE.baseUrl}/wiki/spaces/${space[0]}/${path}`,
    title,
    kind,
    space: { key: space[0], name: space[1] },
    author,
    modified,
    version: (id % 7) + 2,
    favourite: !!flags.favourite,
    watched: !!flags.watched,
  };
}

const DOC: [string, string] = ['DOC', 'Documentation produit'];
const ENG: [string, string] = ['ENG', 'Équipe technique'];
const TEAM: [string, string] = ['ACME', 'Vie de l’équipe'];

/** Pages fictives du site de démonstration : favorites (étoile), suivies, ou les deux. */
export const DEMO_PAGES: DemoPage[] = [
  confluencePage(101, 'Guide de démarrage', DOC, 'Camille Martin', '2026-10-29T09:15:00Z', {
    favourite: true,
    watched: true,
  }),
  confluencePage(
    102,
    'Architecture du moteur de synchronisation',
    ENG,
    'Noah Bernard',
    '2026-10-28T16:40:00Z',
    {
      favourite: true,
      watched: true,
    },
  ),
  confluencePage(103, 'Charte graphique et palettes', DOC, 'Léa Dubois', '2026-10-21T11:00:00Z', {
    favourite: true,
  }),
  confluencePage(
    104,
    'Procédure de mise en production',
    ENG,
    'Noah Bernard',
    '2026-10-27T08:05:00Z',
    {
      watched: true,
    },
  ),
  confluencePage(
    105,
    'Compte rendu de la rétrospective du sprint 42',
    TEAM,
    'Léa Dubois',
    '2026-10-24T15:30:00Z',
    {
      watched: true,
    },
  ),
  confluencePage(
    106,
    'Nouveautés d’octobre',
    TEAM,
    'Camille Martin',
    '2026-10-20T10:00:00Z',
    { favourite: true },
    'blogpost',
  ),
];

const publicPage = ({ favourite: _f, watched: _w, ...page }: DemoPage): ConfluencePage => page;

/** État de Confluence simulé, propre à chaque moteur : pages (versions, suivi) et interrogations. */
interface ConfluenceDemo {
  pages: DemoPage[];
  checks: number;
}

/** L'utilisateur de la démo : ses propres modifications ne sont pas notifiées. */
const DEMO_ME = 'Camille Martin';

/**
 * Modification simulée : à partir de la deuxième interrogation du suivi, Léa modifie
 * « Architecture du moteur de synchronisation » (notifiée) et Camille, l'utilisatrice, le
 * « Guide de démarrage » (ignorée).
 */
function simulateEdits(state: ConfluenceDemo) {
  state.checks += 1;
  if (state.checks !== 2) return;
  const now = new Date().toISOString();
  for (const [id, author] of [
    ['102', 'Léa Dubois'],
    ['101', DEMO_ME],
  ]) {
    const page = state.pages.find((p) => p.id === id);
    if (page) Object.assign(page, { version: (page.version ?? 0) + 1, author, modified: now });
  }
}

function confluenceAction(
  action: string,
  input: Record<string, unknown>,
  state: ConfluenceDemo,
): unknown {
  const { pages } = state;
  switch (action) {
    case 'changes': {
      simulateEdits(state);
      const ids = (input.ids as string[]) ?? [];
      return pages
        .filter((p) => ids.includes(p.id))
        .map((p) => ({
          ...publicPage(p),
          byMe: p.author === DEMO_ME,
        }));
    }
    case 'watch':
    case 'unwatch': {
      const page = pages.find((p) => p.id === input.id);
      if (!page) throw new BackendError('connectorPageNotFound', String(input.id ?? ''));
      page.watched = action === 'watch';
      return { watching: page.watched };
    }
    case 'favourites':
    case 'watched': {
      const list = pages.filter((p) => (action === 'favourites' ? p.favourite : p.watched));
      return { pages: list.map(publicPage), truncated: false };
    }
    case 'get_pages': {
      const ids = (input.ids as string[]) ?? [];
      return pages.filter((p) => ids.includes(p.id)).map(publicPage);
    }
    case 'resolve': {
      const reference = String(input.reference ?? '');
      const id =
        /pageId=(\d+)/.exec(reference)?.[1] ?? /\/(\d+)(?:\/|$)/.exec(reference)?.[1] ?? reference;
      const found = pages.find((p) => p.id === id);
      if (!found) throw new BackendError('connectorPageNotFound', id);
      return publicPage(found);
    }
    case 'test':
      return { user: 'Camille Martin' };
    default:
      throw new BackendError('connectorActionNotFound', action);
  }
}

const CONNECTORS: ConnectorInfo[] = [
  {
    id: 'jira',
    name: 'Jira',
    version: '1.0.0',
    description: 'Tickets Jira dans vos pages : bloc, collage d’une adresse, commande « / ».',
    permissions: [{ kind: 'network', hosts: ['*.atlassian.net'] }],
    actions: [],
    enabled: true,
  },
  {
    id: 'confluence',
    name: 'Confluence',
    version: '1.0.0',
    description: 'Pages Confluence favorites et suivies, et cartes des pages collées.',
    permissions: [{ kind: 'network', hosts: ['*.atlassian.net'] }],
    actions: [],
    // Comme le manifeste Rust : un site peut reprendre le jeton d'un site Jira de même hôte.
    credentialsFrom: 'jira',
    enabled: true,
  },
  {
    id: 'github',
    name: 'GitHub',
    version: '1.0.0',
    description:
      'Issues, pull requests, revues, GitHub Actions, projets et alertes de sécurité de GitHub (ou GitHub Enterprise Server)',
    permissions: [{ kind: 'network', hosts: ['github.com', 'api.github.com', '*'] }],
    actions: GITHUB_DEMO_ACTIONS,
    // Comme le cœur : désactivé par défaut.
    enabled: false,
  },
  {
    id: 'google-calendar',
    name: 'Google Agenda',
    version: '1.0.0',
    description: 'Évènements de vos agendas Google et leurs rappels, en lecture seule',
    permissions: [
      {
        kind: 'network',
        hosts: ['www.googleapis.com', 'oauth2.googleapis.com', 'calendar.google.com'],
      },
    ],
    actions: [],
    enabled: true,
  },
  {
    id: 'notion',
    name: 'Notion',
    version: '1.0.0',
    description:
      'Importe les pages et les bases Notion partagées avec votre intégration (lecture seule).',
    permissions: [{ kind: 'network', hosts: ['api.notion.com'] }],
    actions: [],
    enabled: true,
  },
  {
    id: 'craft',
    name: 'Craft',
    version: '1.0.0',
    description: 'Importe les documents d’un espace Craft par l’API Craft Connect (lecture seule).',
    permissions: [{ kind: 'network', hosts: ['connect.craft.do'] }],
    actions: [],
    enabled: true,
  },
  {
    id: 'onenote',
    name: 'OneNote',
    version: '1.0.0',
    description: 'Importe des sections de vos carnets OneNote par Microsoft Graph (lecture seule)',
    permissions: [{ kind: 'network', hosts: ['login.microsoftonline.com', 'graph.microsoft.com'] }],
    actions: [],
    enabled: true,
  },
  MCP_CONNECTOR,
  {
    id: 'webhook',
    name: 'Webhook',
    version: '1.0.0',
    description: 'Envoie une requête HTTP POST à une adresse de votre choix (n8n, Zapier, Make…).',
    permissions: [{ kind: 'network', hosts: ['*'] }],
    actions: [],
    enabled: false,
  },
];

/* ── Moteur ──────────────────────────────────────────────────────────────── */

const stripPage = ({
  content: _content,
  cover: _cover,
  createdAt: _createdAt,
  ...summary
}: Page): Omit<PageSummary, 'spaceId'> => summary;

export interface DemoOptions {
  /** Choix d'un fichier ; remplacé dans les tests. */
  pickFile?: (accept: string) => Promise<Blob | null>;
  /**
   * Page qui attend son journal (#646), comme reçue d'un autre appareil : aucune en
   * démonstration, il n'y en a pas d'autre ; donnée par les tests.
   */
  awaiting?: (page: Page) => boolean;
}

export function createDemoBackend({
  pickFile: pick = pickFile,
  awaiting: awaitingOption = () => false,
}: DemoOptions = {}): Backend {
  /*
   * Tableaux blancs importés d'une archive (ADR 0023 § 4, #653) : ce moteur ne tient aucun état
   * Yjs, donc aucun de ceux qu'une archive porte (#656). Comme dans le cœur devant une archive
   * sans états, le tableau importé n'a pas été créé ici : il attend ses journaux, se lit sans
   * s'écrire, et l'on en sort par « Faire une copie modifiable ». C'est ce qui montre l'avis de
   * lecture seule dans `npm run dev`.
   */
  const importedBoards = new Set<string>();
  const awaiting = (page: Page) => awaitingOption(page) || importedBoards.has(page.id);
  // Le schéma d'une page suit son contenu à chaque écriture, comme dans le cœur (ADR 0020 §7).
  const pages: Map<string, Page> = new DemoPages();
  // Espaces (E1.3), même règle que le cœur : une sous-page a l'espace de son parent. Seul
  // l'espace des pages racines est gardé ; celui des autres se lit en remontant à la racine.
  const now0 = new Date().toISOString();
  const spaces = new Map<string, Space>([
    [
      PERSONAL_SPACE,
      {
        id: PERSONAL_SPACE,
        name: '',
        icon: null,
        color: null,
        position: 1,
        pages: 0,
        createdAt: now0,
        updatedAt: now0,
      },
    ],
  ]);
  const rootSpaces = new Map<string, string>();
  // Espace d'origine des branches à la corbeille.
  const trashSpaces = new Map<string, string>();
  const firstSpace = () =>
    [...spaces.values()].sort((a, b) => a.position - b.position)[0]?.id ?? PERSONAL_SPACE;
  const spaceOf = (id: string): string => {
    let page = pages.get(id);
    const seen = new Set<string>();
    while (page?.parentId && pages.has(page.parentId) && !seen.has(page.id)) {
      seen.add(page.id);
      page = pages.get(page.parentId);
    }
    const space = page ? rootSpaces.get(page.id) : undefined;
    return space && spaces.has(space) ? space : firstSpace();
  };
  /** Une page qui remonte à la racine garde l'espace qu'elle avait. */
  const keepSpaceAtRoot = (id: string) => rootSpaces.set(id, spaceOf(id));
  const toSummary = (page: Page): PageSummary => ({
    ...stripPage(page),
    spaceId: spaceOf(page.id),
  });
  const withCount = (space: Space): Space => ({
    ...structuredClone(space),
    pages: [...pages.keys()].filter((id) => spaceOf(id) === space.id).length,
  });
  // Mots écrits par jour (L1.8), comme la table `writing_days` du cœur.
  const writing = new Map<string, WritingRecord>();
  // Métadonnées (`page_meta`) et corbeille simulées, mêmes règles que le cœur Rust.
  const metas = new Map<string, PageMeta>();
  const trash = new Map<string, { entry: TrashEntry; pages: Page[]; metas: PageMeta[] }>();
  const settings = new Map<string, unknown>();
  // Accueil de démonstration : des widgets de plusieurs tailles (redimensionnement de l'accueil).
  settings.set('ui.home', {
    startup: true,
    widgets: ['today', 'tasks', 'pinned', 'recents', 'quote', 'writing'],
    sizes: { tasks: { w: 1, h: 3 }, pinned: { w: 1, h: 1 }, recents: { w: 2, h: 2 } },
  });
  const shellDirs = new Map<string, string>();
  const recordings = new Map<string, { recording: Recording; chunks: Blob[] }>();
  const installedModels = new Set<string>();
  const transcribeRuns = new Map<string, { cancelled: boolean }>();
  const shellRuns = new Map<string, { cancelled: boolean }>();
  // Aperçus de livres annulés (L1.5).
  const cancelledBooks = new Set<string>();
  const quickNoteHandlers = new Set<(pageId: string) => void>();
  // `at` : date d'enregistrement (celle du fichier dans le cœur) ; à défaut, le lancement de la démo.
  const attachments = new Map<string, { name: string; data: Blob; url?: string; at?: string }>();
  const startedAt = new Date().toISOString();
  /** Mises de côté (M2.3) : identifiant → date, retrait reçu. */
  const attachmentsAside = new Map<string, { at: string; received: boolean }>();
  /** Ce que l'inventaire des pièces jointes lit (M2.2), sur les données simulées. */
  const attachmentSources = (): DemoAttachmentSources => ({
    files: [...attachments].map(([id, file]) => ({
      id,
      size: file.data.size,
      modified: file.at ?? startedAt,
    })),
    pages: [...pages.values()],
    metas,
    trash: [...trash.values()].map(({ entry, pages: branch, metas: branchMetas }) => ({
      pageId: entry.pageId,
      title: entry.title,
      kind: entry.kind,
      pages: branch,
      metas: branchMetas,
    })),
    versions: versions.map((v) => ({
      pageId: v.summary.pageId,
      title: v.summary.title,
      sealed: v.summary.sealed,
      page: v.page,
    })),
    settings,
    spaces: [...spaces.values()],
    sealed: (page, meta) => {
      const date = (meta?.appearance as { journal?: { date?: unknown } } | null)?.journal?.date;
      return journal.enabled && page.kind === 'document' && typeof date === 'string';
    },
    unlocked: journal.unlocked,
  });
  const DEMO_ILLUSTRATIONS = new Set([
    'potager.svg',
    'club-photo.svg',
    'phare.svg',
    'vagues.svg',
    'affiche.svg',
    'ancien-plan.svg',
    'esquisse.svg',
  ]);
  // Clés « enregistrées » dans le trousseau simulé : seule leur présence compte.
  const keys = new Set<string>();
  const connectors = CONNECTORS.map((c) => ({ ...c }));
  const jiraConfig: JiraConfig = { sites: [DEMO_SITE] };
  const confluenceConfig: ConfluenceConfig = { sites: [DEMO_CONFLUENCE_SITE] };
  const confluence: ConfluenceDemo = { pages: structuredClone(DEMO_PAGES), checks: 0 };
  // Jeton Notion « au trousseau » simulé : seule sa présence compte.
  const notion = { hasToken: false, runs: new Map<string, { cancelled: boolean }>() };
  // Craft Connect (#326) : adresse de l'API et jeton simulés (jamais rendus, comme le cœur).
  const craft = {
    hasLink: false,
    hasToken: false,
    runs: new Map<string, { cancelled: boolean }>(),
    /** Document Craft → page créée à l'import (le cœur tire l'identifiant de celui de Craft). */
    imported: new Map<string, string>(),
  };
  // Sauvegarde GoodNotes (#559) : jetons, imports en cours, carnets déjà importés.
  const goodnotes = createDemoGoodnotes((id) => pages.has(id));
  // OneNote (#299) : identifiant d'application et compte simulés.
  const onenote = {
    config: {
      clientId: '',
      account: null as { name: string | null; hasToken: boolean } | null,
      connected: false,
    },
    runs: new Map<string, { cancelled: boolean }>(),
  };
  // Google Agenda simulé : compte connecté, agendas et évènements autour d'aujourd'hui.
  const googleCalendar = createDemoGoogleCalendar();
  const github = createDemoGitHub(wait);
  const githubEnabled = () => {
    if (!connectors.find((c) => c.id === 'github')?.enabled)
      throw new BackendError('connectorDisabled', 'github');
  };
  const aiRuns = new Map<string, { cancelled: boolean }>();
  /** Client MCP simulé (C4b.2). */
  const mcp = createDemoMcp();
  /** Outils proposables : connecteurs activés, puis outils des serveurs MCP. */
  const toolCatalog = () =>
    demoToolCatalog(
      connectors,
      connectors.some((c) => c.id === 'mcp' && c.enabled)
        ? (mcp.catalog() as Parameters<typeof demoToolCatalog>[1])
        : [],
    );
  /** Journal des actions des outils de l'IA (C4b.1), comme le réglage `ai.toolLog` du cœur. */
  let toolLog: ToolLogEntry[] = [];
  /** Serveur MCP d'Inkoi (C4b.3) : réglages seulement, le serveur ne tourne que dans l'app. */
  let mcpServer = { enabled: false, spaces: [] as string[] };
  const mcpServerInfo = () => ({
    ...structuredClone(mcpServer),
    command: '/Applications/Inkoi.app/Contents/MacOS/inkoi',
    args: ['--mcp', '--data', '~/Library/Application Support/io.github.mrbiggleux.notylus'],
    tools: ['list_spaces', 'search_pages', 'list_pages', 'read_page', 'list_tasks'],
  });
  // `?future` : des pages écrites par une version plus récente (#94), pour voir leur affichage.
  // Un type inconnu (rien ne s'en affiche), puis un document et une base d'un schéma plus récent,
  // qui se lisent sans se modifier (ADR 0020 §7).
  if (demoParam('future')) {
    const now = new Date().toISOString();
    const future = (
      page: Pick<Page, 'id' | 'title' | 'icon' | 'kind' | 'content' | 'schema'>,
      position: number,
    ) =>
      pages.set(page.id, {
        ...page,
        parentId: null,
        cover: null,
        position,
        createdAt: now,
        updatedAt: now,
      });
    future(
      {
        id: 'demo-future',
        title: 'Diaporama 2027',
        icon: null,
        kind: 'slides' as PageKind,
        content: { slides: [{ id: 's1', layout: 'title', title: 'Lancement' }] },
        schema: 1,
      },
      0.5,
    );
    const text = (value: string) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: value }],
    });
    future(
      {
        id: 'demo-future-document',
        title: 'Compte rendu du 12 mars',
        icon: '📝',
        kind: 'document',
        content: {
          type: 'doc',
          content: [
            {
              type: 'heading',
              attrs: { level: 2 },
              content: [{ type: 'text', text: 'Décisions' }],
            },
            text('La maquette du carnet de voyage est validée, avec ses pages à onglets.'),
            {
              type: 'bulletList',
              content: [
                'Commander le papier pointillé',
                'Réserver l’atelier de reliure',
                'Envoyer les épreuves',
              ].map((item) => ({ type: 'listItem', content: [text(item)] })),
            },
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'À suivre' }] },
            text('Prochain point dans quinze jours, après le retour de l’imprimeur.'),
          ],
        },
        schema: emptySchema('document') + 2,
      },
      0.6,
    );
    future(
      {
        id: 'demo-future-database',
        title: 'Inventaire de l’atelier',
        icon: '📦',
        kind: 'database',
        content: {
          properties: [
            { id: 'title', name: 'Article', type: 'title' },
            { id: 'stock', name: 'En stock', type: 'number' },
            { id: 'place', name: 'Rangement', type: 'text' },
          ],
          rows: [
            ['Papier pointillé A5', 240, 'Étagère haute'],
            ['Fil de lin ciré', 12, 'Tiroir de l’établi'],
            ['Carton gris 2 mm', 35, 'Sous la presse'],
            ['Toile de reliure', 8, 'Armoire'],
          ].map(([title, stock, place], i) => ({
            id: `r${i + 1}`,
            cells: { title, stock, place },
            ...(i === 0 && {
              content: { type: 'doc', content: [text('Fournisseur : papeterie du port.')] },
            }),
          })),
          views: [{ id: 'v1', name: 'Tout', type: 'table' }],
        },
        schema: emptySchema('database') + 2,
      },
      0.7,
    );
  }
  // `?heavy` : un document de plus de 2 Mo, ses images restées dans son contenu (ADR 0020 §5),
  // pour voir l'avertissement de poids et « Alléger les pages ».
  if (demoParam('heavy')) {
    const now = new Date().toISOString();
    pages.set('demo-heavy', {
      id: 'demo-heavy',
      title: 'Carnet de la côte',
      icon: '🧳',
      kind: 'document',
      content: heavyDemoDocument(),
      schema: emptySchema('document'),
      parentId: null,
      cover: null,
      position: 0.4,
      createdAt: now,
      updatedAt: now,
    });
  }
  // `?journal` : quelques entrées du journal (#110), dont ce jour-là il y a un et deux ans.
  if (demoParam('journal')) {
    const today = new Date();
    const key = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const entries: [Date, string, string, number, string][] = [
      [
        new Date(today.getFullYear() - 1, today.getMonth(), today.getDate()),
        'Lisbonne',
        'Tram 28 jusqu’à l’Alfama, puis pastéis au bord du Tage.',
        5,
        '19 °C, soleil',
      ],
      [
        new Date(today.getFullYear() - 2, today.getMonth(), today.getDate()),
        'Déménagement',
        'Les cartons sont partis. Le nouvel appartement sent la peinture fraîche.',
        3,
        '8 °C, pluie',
      ],
      [
        new Date(today.getFullYear(), today.getMonth(), Math.max(1, today.getDate() - 2)),
        'Promenade',
        'Marche le long du canal, carnet pointillé sous le bras.',
        4,
        '12 °C, nuageux',
      ],
      [
        new Date(today.getFullYear(), today.getMonth(), Math.max(1, today.getDate() - 5)),
        'Lecture',
        'Fini le chapitre 4 du manuel ; il reste les kanji de la leçon.',
        4,
        '',
      ],
    ];
    entries.forEach(([date, title, text, mood, weather], i) => {
      const id = `demo-journal-${i}`;
      const stamp = date.toISOString();
      pages.set(id, {
        id,
        parentId: null,
        title,
        icon: '📔',
        kind: 'document',
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        },
        schema: 1,
        cover: null,
        position: 100 + i,
        createdAt: stamp,
        updatedAt: stamp,
      });
      metas.set(id, {
        pageId: id,
        pinned: false,
        tags: [],
        appearance: { journal: { date: key(date), mood, ...(weather ? { weather } : {}) } },
      });
    });
  }
  const copilot = { loggedIn: false, cancel: false };
  // Documents en Yjs (#101) : mises à jour reçues de l'éditeur, gardées telles quelles (le moteur
  // de démo n'embarque pas Yjs ; l'éditeur amorce lui-même un document sans état).
  const docUpdates = new Map<string, string[]>();
  // Images déjà sorties d'une page par « Alléger les pages » : la même image reprend son fichier.
  const lightened = new Map<string, string>();
  /**
   * Geste qui peut sortir une image intégrée (`data:`) en pièce jointe : `run` reçoit de quoi la
   * ranger (`null` : illisible) et dit lui-même s'il en a sorti une. Comme le cœur
   * (`remove_created`), un geste refusé ne laisse pas le fichier créé pour lui.
   */
  async function withEmbedded<T>(run: (attach: (src: string) => string | null) => Promise<T>) {
    const created: [src: string, id: string][] = [];
    const attachEmbedded = (src: string) => {
      const known = lightened.has(src);
      const id = attach(src, lightened, (data, extension) => {
        const file = newAttachmentId(`image.${extension}`);
        attachments.set(file, { name: `image.${extension}`, data, at: new Date().toISOString() });
        return file;
      });
      if (id && !known) created.push([src, id]);
      return id;
    };
    try {
      return await run(attachEmbedded);
    } catch (error) {
      for (const [src, id] of created) {
        attachments.delete(id);
        lightened.delete(src);
      }
      throw error;
    }
  }
  // Images que le dernier passage a laissées dans une page, faute de pouvoir les convertir : tant
  // qu'elle en porte autant, elle n'a plus rien à donner et n'est plus proposée (comme le cœur).
  const keptImages = new Map<string, number>();
  const embeddedCount = (content: unknown) =>
    (JSON.stringify(content ?? null).match(/"src":"data:/gi) ?? []).length;
  const onlyKept = (page: Page) => keptImages.get(page.id) === embeddedCount(page.content);
  // Budget des versions (ADR 0018 §3), comme le cœur : place prise et place permise, en octets.
  const versionsBytes = () => versions.reduce((sum, v) => sum + v.summary.bytes, 0);
  /*
   * Place sur le disque (M2.1), simulée. Ce qu'occupent les données : contenu des pages et
   * versions, plus les tables et index (une part fixe). Le fichier de la base, lui, garde la plus
   * grande taille atteinte depuis le dernier compactage, comme SQLite, qui ne rend jamais seul la
   * place libérée ; il part d'une base qui a déjà servi (40 % de place libre).
   */
  const DEMO_TABLES_BYTES = 480_000;
  const liveBytes = () => {
    let bytes = DEMO_TABLES_BYTES + versionsBytes();
    for (const page of pages.values())
      bytes += page.title.length + JSON.stringify(page.content ?? null).length;
    return bytes;
  };
  let databaseFile = 0;
  const databaseBytes = () => {
    const live = liveBytes();
    databaseFile = Math.max(databaseFile || Math.round(live * 1.4), live);
    return databaseFile;
  };
  const storageUsage = (): StorageUsage => {
    let bytes = 0;
    for (const file of attachments.values()) bytes += file.data.size;
    return {
      database: databaseBytes(),
      versions: versionsBytes(),
      attachments: bytes,
      attachmentFiles: attachments.size,
      // Pas de rattrapage d'index dans la démonstration : tout est calculé à la volée.
      pendingIndexes: [],
    };
  };
  const versionsBudget = () => {
    const saved = settings.get('versions.retention') as Partial<VersionPolicy> | undefined;
    return (saved?.budgetMb ?? 1024) * 1_000_000;
  };
  /**
   * Au-delà du budget, les versions « avant une conversion » non nommées partent, les plus
   * anciennes d'abord ; rend leur nombre. (L'entretien des autres versions n'est pas simulé.)
   */
  const evictBeforeConvert = () => {
    let evicted = 0;
    while (versionsBytes() > versionsBudget()) {
      const oldest = versions.findIndex(
        (v) => v.summary.origin === 'before-convert' && !v.summary.pinned,
      );
      if (oldest < 0) break;
      versions.splice(oldest, 1);
      evicted += 1;
    }
    return evicted;
  };

  // Bases (#163) : le contenu riche de chaque ligne reste avec la page, comme dans le cœur ;
  // l'interface n'en reçoit qu'un aperçu et le lit à l'ouverture de la fiche.
  const isRecord = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  /**
   * Contenu riche d'une ligne envoyé avec sa base, vérifié comme le fait le cœur
   * (`content::validate`) : un document (`doc`, `content` en liste). `null` l'efface ; une ligne
   * sans `content` garde le sien. Rend la raison d'un refus, `null` sinon.
   */
  const rowContentError = (base: unknown): string | null => {
    if (!isRecord(base) || !Array.isArray(base.rows)) return null;
    for (const row of base.rows as unknown[]) {
      if (!isRecord(row) || row.content === undefined || row.content === null) continue;
      const doc = row.content;
      const id = typeof row.id === 'string' ? row.id : '?';
      const reason = !isRecord(doc)
        ? 'objet attendu'
        : doc.type !== 'doc'
          ? typeof doc.type === 'string'
            ? `nœud racine « ${doc.type} » au lieu de « doc »`
            : 'nœud racine « doc » attendu'
          : doc.content !== undefined && !Array.isArray(doc.content)
            ? '« content » doit être une liste'
            : null;
      if (reason) return `ligne « ${id} » : ${reason}`;
    }
    return null;
  };
  const mergeRowContents = (previous: unknown, next: unknown): unknown => {
    if (!isRecord(next) || !Array.isArray(next.rows)) return next;
    const kept = new Map<unknown, unknown>(
      (isRecord(previous) && Array.isArray(previous.rows) ? previous.rows : [])
        .filter((r): r is Record<string, unknown> => isRecord(r) && 'content' in r)
        .map((r) => [r.id, r.content]),
    );
    return {
      ...next,
      rows: next.rows.map((row: unknown) => {
        if (!isRecord(row)) return row;
        const { preview: _preview, notes, content, ...rest } = row;
        if (content !== undefined) return content === null ? rest : { ...rest, content };
        if (typeof notes === 'string' && notes) return { ...rest, content: notesToDoc(notes) };
        return kept.has(rest.id) ? { ...rest, content: kept.get(rest.id) } : rest;
      }),
    };
  };
  /**
   * Tableau blanc tel qu'il est gardé, sans copie : `getPage` copie toute la page à chaque appel,
   * ce qui, pour un tableau de 20 000 tracés lu région par région, prendrait le fil de
   * l'interface des centaines de millisecondes par lecture (le cœur, lui, ne lit que des régions
   * rangées, hors de ce fil). Ses objets ne sont jamais modifiés sur place (`demoWhiteboard.ts`) ;
   * ce qui en sort est copié par l'appelant.
   */
  const storedBoard = (id: string): Page | null => {
    const page = pages.get(id);
    if (!page) throw new BackendError('pageNotFound', id);
    return page.kind === 'whiteboard' ? page : null;
  };
  const lightPage = (page: Page): Page =>
    page.kind === 'database'
      ? { ...page, content: lightRows(page.content) }
      : page.kind === 'notebook'
        ? { ...page, content: lightNotebook(page.content) }
        : page.kind === 'whiteboard'
          ? { ...page, content: lightWhiteboard(page.content) }
          : page;
  const findRow = (page: Page, rowId: string) => {
    const rows =
      isRecord(page.content) && Array.isArray(page.content.rows) ? page.content.rows : [];
    return (rows as unknown[]).find(
      (r): r is Record<string, unknown> => isRecord(r) && r.id === rowId,
    );
  };

  /**
   * Lignes de base qui ont un contenu, `<base>/<ligne>`, comme `rows_with_content` du cœur : un
   * export Notion plus récent n'en refait pas une page (lot R1.5).
   */
  const rowsWithContent = () =>
    [...pages.values()].flatMap((page) => {
      if (page.kind !== 'database' || !isRecord(page.content)) return [];
      const rows = Array.isArray(page.content.rows) ? (page.content.rows as unknown[]) : [];
      return rows
        .filter((r): r is Record<string, unknown> => isRecord(r) && typeof r.id === 'string')
        .filter((r) => r.content !== undefined && r.content !== null)
        .map((r) => `${page.id}/${String(r.id)}`);
    });

  /** Titre et icône d'une ligne (ADR 0021), comme `row_label` du cœur ; `null` si elle manque. */
  const rowLabel = (page: Page | undefined, rowId: string) => {
    if (page?.kind !== 'database') return null;
    const found = findRow(page, rowId);
    if (!found) return null;
    const properties =
      isRecord(page.content) && Array.isArray(page.content.properties)
        ? (page.content.properties as { id?: unknown; type?: unknown }[])
        : [];
    const titleId = (properties.find((p) => p.type === 'title') ?? properties[0])?.id;
    const title = isRecord(found.cells) && typeof titleId === 'string' ? found.cells[titleId] : '';
    return {
      title: typeof title === 'string' ? title : '',
      ...(typeof found.icon === 'string' && found.icon ? { icon: found.icon } : {}),
    };
  };

  const getPage = async (id: string): Promise<Page> => {
    let page = pages.get(id);
    if (!page) throw new BackendError('pageNotFound', id);
    // Carnet d'une page (exemples, import d'une version d'avant) : comme le cœur, il devient un
    // carnet de pages, au schéma 2 (#2).
    if (page.kind === 'notebook' && page.schema < 2) {
      page = {
        ...page,
        schema: 2,
        content: page.content === null ? null : readNotebook(page.content),
      };
      pages.set(id, page);
    }
    return structuredClone(page);
  };

  // Journal verrouillable (#111) simulé : mêmes règles visibles que le cœur (entrée fermée
  // illisible, titre vide, métadonnées réduites à la date), sans chiffrement.
  const journal = { enabled: false, unlocked: false, phrase: '', words: '' };
  const entryDate = (id: string): string | null => {
    const date = (metas.get(id)?.appearance as { journal?: { date?: unknown } } | null)?.journal
      ?.date;
    return typeof date === 'string' && pages.get(id)?.kind === 'document' ? date : null;
  };
  const closed = (id: string) => journal.enabled && !journal.unlocked && entryDate(id) !== null;
  // Versions des pages (V1.1) : `key` compare deux états pour ne pas en garder deux identiques.
  const versions: (PageVersion & { key: string })[] = [];
  /** Entrée du journal fermée : la version se liste sans son titre, comme dans le cœur. */
  const visibleVersion = (summary: VersionSummary): VersionSummary =>
    summary.sealed && closed(summary.pageId) ? { ...summary, title: '', icon: null } : summary;
  /** Morceaux d'une version, comme le manifeste du cœur : blocs, lignes ou pages. */
  const versionParts = (kind: PageKind, content: unknown): number => {
    const list = (key: string) => {
      const value = (content as Record<string, unknown> | null)?.[key];
      return Array.isArray(value) ? value.length : 0;
    };
    if (kind === 'document') return list('content');
    if (kind === 'database') return list('rows');
    if (kind === 'notebook') return list('pages');
    return 0;
  };
  /**
   * Démonstration (V1.3) : un document reçoit, à la première lecture de ses versions, un petit
   * historique déjà là (états plus courts de la page), pour voir le panneau sans attendre.
   */
  const seededHistories = new Set<string>();
  const seedHistory = (pageId: string) => {
    if (seededHistories.has(pageId)) return;
    seededHistories.add(pageId);
    const page = pages.get(pageId);
    const blocks = (page?.content as { content?: unknown[] } | null)?.content;
    if (!page || page.kind !== 'document' || entryDate(pageId) !== null) return;
    if (!Array.isArray(blocks) || blocks.length < 4) return;
    if (versions.some((v) => v.summary.pageId === pageId)) return;
    const hour = 3_600_000;
    const steps: [number, VersionOrigin, string | null, number][] = [
      [3 * 24 * hour, 'auto', null, 3],
      [26 * hour, 'manual', 'Première relecture', 2],
      [5 * hour, 'before-ai', null, 1],
      [hour / 2, 'auto', null, 0],
    ];
    steps.forEach(([ago, origin, label, drop], i) => {
      const content = {
        ...(page.content as object),
        content: blocks.slice(0, blocks.length - drop),
      };
      versions.push({
        key: `seed:${i}`,
        summary: {
          id: crypto.randomUUID(),
          pageId,
          createdAt: new Date(Date.now() - ago).toISOString(),
          origin,
          label,
          pinned: label !== null,
          kind: page.kind,
          title: page.title,
          icon: page.icon,
          bytes: JSON.stringify(content).length,
          sealed: false,
          parts: blocks.length - drop,
        },
        page: { ...structuredClone(page), parentId: null, cover: page.cover ?? null, content },
        meta: structuredClone(metas.get(pageId) ?? null),
        spaceId: spaceOf(pageId),
      });
    });
  };
  const journalStatus = (): JournalStatus => ({
    enabled: journal.enabled,
    unlocked: journal.enabled && journal.unlocked,
    sealed: journal.enabled ? [...pages.keys()].filter((id) => entryDate(id)).length : 0,
  });
  const visibleMeta = (meta: PageMeta): PageMeta =>
    closed(meta.pageId)
      ? {
          pageId: meta.pageId,
          pinned: meta.pinned,
          tags: [],
          appearance: { journal: { date: entryDate(meta.pageId), locked: true } },
        }
      : meta;

  const getPageMeta = async (id: string): Promise<PageMeta> => {
    await getPage(id);
    return visibleMeta(
      structuredClone(metas.get(id)) ?? { pageId: id, pinned: false, tags: [], appearance: null },
    );
  };

  const aiConfig = () => (settings.get(AI_PROVIDER_KEY) as AiConfig | null | undefined) ?? null;

  /**
   * Empreinte de ce qu'un import a écrit dans une page (titre et contenu), comme `page_imports`
   * dans le cœur : dit plus tard si la page a été modifiée dans Inkoi. Le cœur ignore en plus ce
   * que l'éditeur ajoute de lui-même (`inkoi_core::import::reimport`).
   */
  const importHashes = new Map<string, string>();
  const importHash = (title: string, content: unknown) => JSON.stringify([title, content]);

  /**
   * Écrit un export converti (Notion, Craft) sans rien écraser ; racines dans `folderTitle`.
   * `reimport` (export converti en entier, sans pages « déjà présentes ») : une page déjà là est
   * comparée à sa nouvelle conversion et mise à jour, version d'avant gardée, comme dans le cœur.
   */
  async function writeConverted(
    backend: Backend,
    converted: ConvertedExport,
    folderTitle: string,
    icon: string,
    reimport?: Reimport,
  ): Promise<NotionReport> {
    const report: NotionReport = { ...converted.report, pages: 0, folderId: null };
    if (reimport) Object.assign(report, { updated: 0, updatedIds: [], kept: 0, unchanged: 0 });
    const ids = new Set(converted.pages.map((p) => p.id));
    const now = new Date().toISOString();
    /** Pages écrites (créées ou mises à jour) : seules leurs pièces jointes sont gardées. */
    const written: ConvertedExport['pages'] = [];
    for (const page of converted.pages) {
      const current = pages.get(page.id);
      if (current && (!reimport || page.kind !== 'document' || current.kind !== 'document')) {
        if (!reimport) report.skipped++;
        continue;
      }
      if (current) {
        const [was, incoming] = [
          importHash(current.title, current.content),
          importHash(page.title, page.content),
        ];
        const recorded = importHashes.get(page.id);
        // Sans empreinte : intacte seulement si rien ne l'a réécrite depuis sa création.
        const untouched =
          recorded !== undefined ? recorded === was : current.updatedAt === current.createdAt;
        if (was === incoming) {
          report.unchanged = (report.unchanged ?? 0) + 1;
        } else if (untouched || reimport === 'replace') {
          await backend.createVersion(page.id, { origin: 'before-import' });
          pages.set(page.id, {
            ...current,
            title: page.title,
            content: page.content,
            updatedAt: now,
          });
          importHashes.set(page.id, incoming);
          report.updated = (report.updated ?? 0) + 1;
          report.updatedIds?.push(page.id);
          written.push(page);
        } else {
          report.kept = (report.kept ?? 0) + 1;
          report.issues.push({ page: current.title, code: 'keptModified', detail: '' });
        }
        continue;
      }
      let parentId =
        page.parentId && (ids.has(page.parentId) || pages.has(page.parentId))
          ? page.parentId
          : null;
      if (!parentId) {
        report.folderId ??= (
          await backend.createPage({ parentId: null, title: folderTitle, icon, kind: 'folder' })
        ).id;
        parentId = report.folderId;
      }
      pages.set(page.id, {
        schema: 1,
        ...page,
        parentId,
        cover: null,
        createdAt: now,
        updatedAt: now,
      });
      if (page.kind === 'document') importHashes.set(page.id, importHash(page.title, page.content));
      written.push(page);
      report.pages++;
    }
    // Réimport : les fichiers d'une page gardée ou inchangée ne sont pas copiés une seconde fois.
    const cited = reimport ? JSON.stringify(written.map((p) => p.content)) : null;
    for (const a of converted.attachments)
      if (!attachments.has(a.id) && (cited === null || cited.includes(a.id))) {
        attachments.set(a.id, {
          name: a.name,
          data: new Blob([a.data as Uint8Array<ArrayBuffer>]),
        });
        report.attachments++;
      }
    return report;
  }

  return {
    async listPages() {
      return [...pages.values()]
        .sort((a, b) => a.position - b.position)
        .map((page) => ({
          ...toSummary(page),
          ...(closed(page.id) ? { title: '', icon: null } : {}),
        }));
    },

    getPage: async (id) => {
      if (closed(id)) throw new BackendError('journalLocked', id);
      // Tableau blanc : seule sa page légère est copiée, pas tout le tableau (`storedBoard`).
      const board = pages.has(id) ? storedBoard(id) : null;
      if (board) return structuredClone({ ...board, content: lightWhiteboard(board.content) });
      return lightPage(await getPage(id));
    },

    async journalStatus() {
      return journalStatus();
    },
    async journalEnable(passphrase) {
      if (journal.enabled) throw new BackendError('journalAlreadyEnabled');
      if (!passphrase.trim()) throw new BackendError('journalWrongPassphrase');
      Object.assign(journal, {
        enabled: true,
        unlocked: true,
        phrase: passphrase,
        // Clé de secours de démonstration (vecteur de BIP39), jamais une vraie clé.
        words: `${'abandon '.repeat(23)}art`,
      });
      return journal.words;
    },
    async journalUnlock(passphrase) {
      if (!journal.enabled) throw new BackendError('journalNotEnabled');
      if (passphrase !== journal.phrase) throw new BackendError('journalWrongPassphrase');
      journal.unlocked = true;
      return journalStatus();
    },
    async journalUnlockRecovery(words) {
      if (!journal.enabled) throw new BackendError('journalNotEnabled');
      if (words.trim().toLowerCase().split(/\s+/).join(' ') !== journal.words)
        throw new BackendError('journalWrongRecovery');
      journal.unlocked = true;
      return journalStatus();
    },
    async journalLock() {
      journal.unlocked = false;
      return journalStatus();
    },
    async journalChangePassphrase(passphrase) {
      if (!journal.unlocked) throw new BackendError('journalLocked', '');
      if (!passphrase.trim()) throw new BackendError('journalWrongPassphrase');
      journal.phrase = passphrase;
    },
    async journalDisable() {
      if (!journal.enabled) throw new BackendError('journalNotEnabled');
      if (!journal.unlocked) throw new BackendError('journalLocked', '');
      Object.assign(journal, { enabled: false, unlocked: false, phrase: '', words: '' });
      return journalStatus();
    },

    async createPage(input, spaceId) {
      // Même règle que le cœur (#94) : on ne crée que ce que l'on sait éditer.
      if (!isKnownKind(input.kind)) throw new BackendError('unknownKind', input.kind);
      if (!input.parentId && spaceId && !spaces.has(spaceId))
        throw new BackendError('spaceNotFound', spaceId);
      const siblings = [...pages.values()].filter((p) => p.parentId === input.parentId);
      const now = new Date().toISOString();
      const page: Page = {
        id: crypto.randomUUID(),
        parentId: input.parentId,
        title: input.title,
        icon: input.icon ?? null,
        kind: input.kind,
        content: null,
        schema: emptySchema(input.kind),
        cover: null,
        position: Math.max(0, ...siblings.map((p) => p.position)) + 1,
        createdAt: now,
        updatedAt: now,
      };
      pages.set(page.id, page);
      if (!page.parentId) rootSpaces.set(page.id, spaceId ?? firstSpace());
      return { ...structuredClone(page), spaceId: spaceOf(page.id) };
    },

    async updatePage(id, patch) {
      if (patch.parentId) {
        // Approximation de la règle du cœur Rust (ADR 0006) : pas de page dans sa descendance.
        for (
          let current: string | null = patch.parentId;
          current;
          current = pages.get(current)?.parentId ?? null
        )
          if (current === id) throw new BackendError('invalidParent');
      }
      const current = await getPage(id);
      if (patch.parentId === null && current.parentId) keepSpaceAtRoot(id);
      // Contenu d'une version plus récente : jamais réécrit (#94), comme dans le cœur.
      if (patch.content !== undefined && !isWritableByCore(current))
        throw new BackendError('readOnlyContent', id);
      // Contenu d'une ligne envoyé avec la base (copie d'une ligne) : un document, comme le cœur
      // le vérifie (`content::validate`).
      if (patch.content !== undefined && current.kind === 'database') {
        const reason = rowContentError(patch.content);
        if (reason) throw new BackendError('invalidContent', id, reason);
      }
      // Mise en page d'un livre : mêmes bornes que le cœur (L1.2).
      if (patch.content !== undefined && current.kind === 'book') {
        const reason = bookContentError(patch.content);
        if (reason) throw new BackendError('invalidContent', id, reason);
      }
      // Tableau blanc : chaque objet a un identifiant, et une page légère n'écrit que l'enveloppe.
      if (patch.content !== undefined && current.kind === 'whiteboard') {
        // Comme le cœur : rien ne s'écrit dans un tableau qui attend son journal.
        if (awaiting(current)) throw new BackendError('awaitingJournal', id);
        const reason = whiteboardContentError(patch.content);
        if (reason) throw new BackendError('invalidContent', id, reason);
        const outside = lightOutsidePlane(current.content, patch.content);
        if (outside !== null) throw new BackendError('whiteboardOutOfBounds', `${id}/${outside}`);
      }
      // Taille d'une page de carnet : mêmes bornes que le cœur, même tolérance pour une taille
      // que la page portait déjà (ADR 0022 §1).
      if (patch.content !== undefined && current.kind === 'notebook') {
        const reason = demoPageSizeError(current.content, patch.content);
        if (reason) throw new BackendError('invalidContent', id, reason);
      }
      const content =
        patch.content === undefined
          ? undefined
          : current.kind === 'database'
            ? mergeRowContents(current.content, patch.content)
            : current.kind === 'notebook'
              ? mergeNotebookPages(current.content, patch.content)
              : current.kind === 'whiteboard'
                ? mergeWhiteboard(current.content, patch.content)
                : patch.content;
      const page = {
        ...current,
        ...patch,
        ...(content !== undefined && { content }),
        updatedAt: new Date().toISOString(),
      };
      pages.set(id, page);
      // Contenu écrit hors de l'éditeur (agenda, modèles…) : l'éditeur repartira de lui (#101).
      if (patch.content !== undefined) docUpdates.delete(id);
      // Relue : son schéma a pu monter avec ce contenu (`DemoPages`).
      return lightPage(structuredClone(pages.get(id) ?? page));
    },

    async updatePageFields(id, patch) {
      // Comme le cœur : le contenu ne s'écrit pas par ici.
      if ('content' in patch) throw new BackendError('invalidContent', id);
      return toSummary(await this.updatePage(id, patch));
    },

    async movePages(ids, parentId, beforeId) {
      // Comme `move_pages` (Rust) : l'une après l'autre, une page suit son ancêtre déplacé ; tout
      // ou rien (copie restaurée en cas d'erreur).
      const moved = new Set(ids);
      const carried = (id: string) => {
        for (let p = pages.get(id)?.parentId ?? null; p; p = pages.get(p)?.parentId ?? null)
          if (moved.has(p)) return true;
        return false;
      };
      const kept = ids.filter((id) => !carried(id));
      const backup = new Map(pages);
      const before = beforeId && moved.has(beforeId) ? null : beforeId;
      try {
        const out: PageSummary[] = [];
        for (const id of kept) out.push(await this.movePage(id, parentId, before));
        return out;
      } catch (e) {
        pages.clear();
        backup.forEach((page, id) => pages.set(id, page));
        throw e;
      }
    },
    async movePage(id, parentId, beforeId) {
      // Même règle que `move_page` (Rust) : moyenne des voisines, renumérotation si trop proches.
      if (beforeId === id) return toSummary(await getPage(id));
      const siblings = () =>
        [...pages.values()]
          .filter((p) => p.parentId === parentId && p.id !== id)
          .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      let position: number;
      if (beforeId === null) {
        const last = siblings().at(-1);
        position = last ? Math.floor(last.position) + 1 : 1;
      } else {
        const gap = () => {
          const list = siblings();
          const index = list.findIndex((p) => p.id === beforeId);
          if (index < 0) throw new BackendError('pageNotFound', beforeId);
          const next = list[index].position;
          return [index ? list[index - 1].position : next - 1, next];
        };
        let [previous, next] = gap();
        if (next - previous < 1e-6) {
          siblings().forEach((p, rank) => pages.set(p.id, { ...p, position: rank + 1 }));
          [previous, next] = gap();
        }
        position = (previous + next) / 2;
      }
      for (let current = parentId; current; current = pages.get(current)?.parentId ?? null)
        if (current === id) throw new BackendError('invalidParent');
      if (parentId === null) keepSpaceAtRoot(id);
      const page = {
        ...(await getPage(id)),
        parentId,
        position,
        updatedAt: new Date().toISOString(),
      };
      pages.set(id, page);
      return toSummary(page);
    },

    /* Espaces (E1.3) : mêmes règles que `spaces.rs`. */
    async movePageToSpace(id, spaceId) {
      if (!spaces.has(spaceId)) throw new BackendError('spaceNotFound', spaceId);
      const roots = [...pages.values()].filter((p) => !p.parentId && spaceOf(p.id) === spaceId);
      const page = {
        ...(await getPage(id)),
        parentId: null,
        position: Math.max(0, ...roots.map((p) => p.position)) + 1,
        updatedAt: new Date().toISOString(),
      };
      pages.set(id, page);
      rootSpaces.set(id, spaceId);
      return toSummary(page);
    },
    async listSpaces() {
      return [...spaces.values()].sort((a, b) => a.position - b.position).map(withCount);
    },
    async createSpace(input) {
      const now = new Date().toISOString();
      const space: Space = {
        id: crypto.randomUUID(),
        name: input.name.trim().slice(0, 80),
        icon: input.icon?.trim() || null,
        color: input.color?.trim() || null,
        position: Math.max(0, ...[...spaces.values()].map((s) => s.position)) + 1,
        pages: 0,
        createdAt: now,
        updatedAt: now,
      };
      spaces.set(space.id, space);
      return withCount(space);
    },
    async updateSpace(id, patch) {
      const space = spaces.get(id);
      if (!space) throw new BackendError('spaceNotFound', id);
      const next: Space = {
        ...space,
        ...(patch.name !== undefined && { name: patch.name.trim().slice(0, 80) }),
        ...(patch.icon !== undefined && { icon: patch.icon?.trim() || null }),
        ...(patch.color !== undefined && { color: patch.color?.trim() || null }),
        updatedAt: new Date().toISOString(),
      };
      spaces.set(id, next);
      return withCount(next);
    },
    async reorderSpaces(ids) {
      for (const id of ids) if (!spaces.has(id)) throw new BackendError('spaceNotFound', id);
      const rest = [...spaces.values()]
        .sort((a, b) => a.position - b.position)
        .map((s) => s.id)
        .filter((id) => !ids.includes(id));
      [...new Set([...ids, ...rest])].forEach((id, index) =>
        spaces.set(id, { ...spaces.get(id)!, position: index + 1 }),
      );
      return this.listSpaces();
    },
    async deleteSpace(id) {
      const space = spaces.get(id);
      if (!space) throw new BackendError('spaceNotFound', id);
      if (withCount(space).pages > 0) throw new BackendError('spaceNotEmpty', id);
      if (spaces.size <= 1) throw new BackendError('lastSpace');
      spaces.delete(id);
    },

    async getDocState(id) {
      const page = await getPage(id);
      if (page.kind !== 'document' || !isWritableByCore(page))
        throw new BackendError('readOnlyContent', id);
      return { updates: [...(docUpdates.get(id) ?? [])], awaiting: awaiting(page) };
    },

    // Pas d'autre appareil en démonstration : rien n'attend son journal, sauf une page mise en
    // attente par un essai (`awaiting`).
    async awaitsJournal(id) {
      return awaiting(storedBoard(id) ?? (await getPage(id)));
    },

    // Comme le cœur (#649) : page sœur neuve juste après l'original, qui continue d'attendre.
    async copyAwaitingPage(id, title?: string | null) {
      const original = await getPage(id);
      // Comme le cœur : le document, le diagramme, le carnet (#649) et le tableau blanc (#653).
      const copied =
        original.kind === 'document' ||
        original.kind === 'diagram' ||
        original.kind === 'notebook' ||
        original.kind === 'whiteboard';
      if (!awaiting(original) || !copied) throw new BackendError('notAwaitingJournal', id);
      const created = await this.createPage(
        {
          parentId: original.parentId,
          title: title ?? original.title,
          icon: original.icon,
          kind: original.kind,
        },
        spaceOf(id),
      );
      const after = [...pages.values()]
        .filter((p) => p.parentId === original.parentId && p.id !== created.id)
        .map((p) => p.position)
        .filter((position) => position > original.position);
      const position = after.length
        ? (original.position + Math.min(...after)) / 2
        : original.position + 1;
      // Tableau blanc : le cœur reprend ses objets par le rangement en régions de
      // `whiteboards_write`. La démo n'a ni régions ni états : son `updatePage` donne le même
      // tableau, rendu en page légère comme `pages_get_light`.
      const page = await this.updatePage(created.id, {
        content: original.content,
        cover: original.cover,
        position,
      });
      const { tags, appearance, description } = await getPageMeta(id);
      await this.updatePageMeta(page.id, { tags, appearance, description });
      return { page, missingPages: 0 };
    },

    async saveDoc(id, update, content) {
      const page = await getPage(id);
      if (page.kind !== 'document' || !isWritableByCore(page))
        throw new BackendError('readOnlyContent', id);
      // Comme le cœur (#635) : une mise à jour dont il manque une dépendance n'est pas gardée.
      if (lacksDependency(docUpdates.get(id) ?? [], update))
        throw new BackendError('docUpdateIncomplete', id);
      docUpdates.set(id, [...(docUpdates.get(id) ?? []), update]);
      const saved = { ...page, content, updatedAt: new Date().toISOString() };
      // Mots écrits du jour (L1.8), comme le cœur : avant et après l'écriture.
      const words = (content: unknown) =>
        searchBlocks('document', content).reduce((sum, b) => sum + countWords(b.text), 0);
      recordWriting(writing, id, localDay(), words(page.content), words(content));
      pages.set(id, saved);
      return toSummary(saved);
    },

    async getRowContent(pageId, rowId) {
      const row = findRow(await getPage(pageId), rowId);
      return row?.content ?? null;
    },

    async setRowContent(pageId, rowId, content) {
      const page = await getPage(pageId);
      // Base d'une version plus récente : aucune de ses fiches n'est réécrite, comme dans le cœur.
      if (!isWritableByCore(page)) throw new BackendError('readOnlyContent', pageId);
      const row = findRow(page, rowId);
      if (!row) throw new BackendError('pageNotFound', `${pageId}/${rowId}`);
      if (content === null) delete row.content;
      else row.content = content;
      pages.set(pageId, { ...page, updatedAt: new Date().toISOString() });
      return content === null ? null : rowPreview(content);
    },

    async getNotebookPages(pageId, ids) {
      const page = await getPage(pageId);
      const wanted = new Set(ids);
      return Object.fromEntries(
        (page.kind === 'notebook' && page.content !== null ? readNotebook(page.content).pages : [])
          .filter((p) => wanted.has(p.id))
          .map((p) => [p.id, p.strokes ?? []]),
      );
    },

    async getWhiteboardRegions(pageId, regions) {
      // Comme la réponse du cœur, qui arrive dans une tâche à part : sans cela, la lecture du
      // texte des régions se ferait dans l'image qui les demande, et la retarderait.
      await wait(0);
      const page = storedBoard(pageId);
      return page ? whiteboardRegions(page.content, regions) : [];
    },

    async writeWhiteboard(pageId, write) {
      const page = storedBoard(pageId);
      // Mêmes refus que le cœur : une autre page, un tableau d'une version plus récente.
      if (!page)
        throw new BackendError('invalidContent', pageId, 'cette page n’est pas un tableau blanc');
      if (!isWritableByCore(page)) throw new BackendError('readOnlyContent', pageId);
      // Tableau qui attend son journal (importé d'une archive, ou mis en attente par un essai).
      if (awaiting(page)) throw new BackendError('awaitingJournal', pageId);
      const { content, written } = writeWhiteboard(
        page.content,
        { items: [], removed: [], places: [], background: null, ...write },
        pageId,
        page.schema,
        page.updatedAt,
      );
      pages.set(pageId, {
        ...page,
        content: content as Page['content'],
        updatedAt: written.updatedAt,
      });
      return written;
    },

    // Comme le cœur (ADR 0023 §5, lot W1.6) : le tableau naît juste après la page, rempli, ou ne
    // naît pas. Tout est vérifié et rangé avant de créer la page : un refus n'en laisse aucune.
    async createWhiteboardBeside(pageId, board) {
      const neighbour = pages.get(pageId);
      if (!neighbour) throw new BackendError('pageNotFound', pageId);
      const schema = isRecord(board.content) ? board.content.schema : undefined;
      if (
        typeof schema === 'number' &&
        !isWritableByCore({ kind: 'whiteboard', schema: Math.trunc(schema) })
      )
        throw new BackendError('readOnlyContent', pageId);
      const content = filledWhiteboard(board.content, pageId);
      const after = [...pages.values()]
        .filter((p) => p.parentId === neighbour.parentId && p.position > neighbour.position)
        .map((p) => p.position);
      const position = after.length
        ? (neighbour.position + Math.min(...after)) / 2
        : neighbour.position + 1;
      const { spaceId: _space, ...created } = await this.createPage(
        {
          parentId: neighbour.parentId,
          title: board.title,
          icon: board.icon ?? null,
          kind: 'whiteboard',
        },
        spaceOf(pageId),
      );
      const page: Page = {
        ...created,
        content: content as Page['content'],
        cover: (board.cover ?? null) as Page['cover'],
        position,
        updatedAt: new Date().toISOString(),
      };
      pages.set(page.id, page);
      return structuredClone({ ...page, content: lightWhiteboard(page.content) });
    },

    async moveRowImage(pageId, rowId, request) {
      const page = await getPage(pageId);
      // Mêmes refus que le cœur : base d'une version plus récente, ligne inconnue.
      if (page.kind !== 'database' || !isWritableByCore(page))
        throw new BackendError('readOnlyContent', pageId);
      // Une base dont une ligne n'est pas un objet garde ses lignes dans son JSON : le cœur n'y
      // déplace rien (`move_row_image`), la démo non plus.
      const rows =
        isRecord(page.content) && Array.isArray(page.content.rows) ? page.content.rows : [];
      const row = rows.every(isRecord) ? findRow(page, rowId) : undefined;
      if (!row) throw new BackendError('pageNotFound', `${pageId}/${rowId}`);
      const { content, ...data } = row;
      const subject = `${pageId}/${rowId}`;
      return withEmbedded(async (attachEmbedded) => {
        // Comme le cœur : une image intégrée que le geste écrirait sort d'abord en pièce jointe.
        const gesture = lightenGesture(request.cover ?? null, request, attachEmbedded, subject);
        const moved = applyRowImageMove(
          data,
          content ?? null,
          { ...gesture.move, cover: gesture.cover },
          subject,
          gesture.aliases,
        );
        // Une conversion laisse toujours une version d'avant (ADR 0020 §4), comme le cœur.
        // Lu avant `over` : ce qui est enregistré, comme le cœur.
        const stored = [...(coverRef(data) ? [coverRef(data)!] : []), ...contentRefs(content)];
        if (converts(gesture.aliases, stored))
          await this.createVersion(pageId, { origin: 'before-convert' });
        const written = { ...moved.row, updatedAt: new Date().toISOString() };
        // La ligne est remplacée à sa place, avec son contenu, d'un seul coup.
        for (const key of Object.keys(row)) delete row[key];
        Object.assign(row, written, moved.content === null ? {} : { content: moved.content });
        pages.set(pageId, { ...page, updatedAt: new Date().toISOString() });
        return {
          row: structuredClone(written),
          content: structuredClone(moved.content),
          preview: moved.content === null ? null : rowPreview(moved.content),
          // Le bloc réellement entré, pas celui que le geste demandait.
          put: moved.put,
          // Doubles du bloc qu'« Annuler » remettrait, comptés sur le contenu écrit.
          twins: moved.twins,
        };
      });
    },

    async movePageImage(id, request) {
      // Entrée du journal fermée : `getPage` la refuse (`journalLocked`), comme le cœur.
      const page = await getPage(id);
      if (page.kind !== 'document' || !isWritableByCore(page))
        throw new BackendError('readOnlyContent', id);
      const cover = isRecord(request.cover) ? request.cover : null;
      // Entrée du journal : l'image y reste intégrée ; le bandeau doit savoir l'afficher (le cœur).
      const asking =
        cover?.type === 'image' && typeof cover.value === 'string' ? cover.value : null;
      if (entryDate(id) !== null && asking && !showsAsCover(asking))
        throw new BackendError('coverNotShown', id);
      return withEmbedded(async (attachEmbedded) => {
        // Comme le cœur : une image intégrée sort d'abord en pièce jointe, sauf dans une entrée
        // du journal, dont les images restent dans son contenu (ADR 0020 §2).
        const gesture =
          entryDate(id) === null
            ? lightenGesture(
                cover?.type === 'image' && typeof cover.value === 'string' ? cover.value : null,
                request,
                attachEmbedded,
                id,
              )
            : { cover: null, move: request, aliases: [] };
        const asked =
          cover && gesture.cover ? { ...cover, value: gesture.cover } : (request.cover ?? null);
        // Document tenu en Yjs (déjà ouvert) : le geste part de son état, comme le cœur.
        const updates = docUpdates.get(id);
        const ydoc = updates?.length ? openDemoDoc(updates) : null;
        const current = ydoc ? demoDocJson(ydoc) : page.content;
        const storedCover = isRecord(page.cover) ? coverRef({ cover: page.cover }) : null;
        const stored = [...(storedCover ? [storedCover] : []), ...contentRefs(current)];
        const moved = applyPageImageMove(
          page.cover ?? null,
          current,
          { ...gesture.move, cover: asked },
          id,
          gesture.aliases,
        );
        // Version d'avant : toujours quand une image intégrée sort (une conversion, ADR 0020 §4).
        // Le cœur en prend aussi une à chaque geste si les versions automatiques sont actives ;
        // la démonstration n'en a pas.
        if (converts(gesture.aliases, stored))
          await this.createVersion(id, { origin: 'before-convert' });
        // Puis l'état Yjs, le contenu et la couverture d'un seul coup.
        let content = moved.content;
        if (ydoc && updates && moved.edits.length) {
          docUpdates.set(id, [...updates, editDemoDoc(ydoc, moved.edits)]);
          content = demoDocJson(ydoc);
        }
        const written = (moved.cover as PageCover | null) ?? null;
        pages.set(id, { ...page, cover: written, content, updatedAt: new Date().toISOString() });
        // Le bloc réellement entré, pas celui que le geste demandait ; les doubles du bloc
        // qu'« Annuler » remettrait, comptés sur le contenu écrit.
        return { cover: structuredClone(written), put: moved.put, twins: moved.twins };
      });
    },

    async getRowContents(pageId) {
      const page = await getPage(pageId);
      const rows =
        isRecord(page.content) && Array.isArray(page.content.rows) ? page.content.rows : [];
      return Object.fromEntries(
        (rows as unknown[])
          .filter((r): r is Record<string, unknown> => isRecord(r) && isRecord(r.content))
          .map((r) => [String(r.id), r.content]),
      );
    },

    /*
     * Tableau de bord (C6.1, C6.2) : mêmes règles que `dashboard.rs` (vue de la base puis filtres
     * du widget, tris, résumé, codes d'erreur). Filtres et tris par le moteur des vues
     * (`visibleRows`), résumé par `summarize` (même suite de cas que le cœur), tous deux chargés
     * à la demande pour ne pas lier le moteur au morceau de l'interface.
     */
    async dashboardRun(widgets, today = null) {
      const [{ visibleRows }, { summarize, SummaryError }] = await Promise.all([
        import('@/features/database/ops'),
        import('@/features/dashboard/summarize'),
      ]);
      const results: WidgetResult[] = [];
      for (const widget of widgets) {
        const id = widget.id;
        const query = isRecord(widget.query) ? widget.query : null;
        if (!query) continue;
        if (query.source !== 'database') {
          results.push({ id, error: 'unknownSource' });
          continue;
        }
        const base = pages.get(String(query.pageId ?? ''));
        if (!base) {
          results.push({ id, error: 'pageNotFound' });
          continue;
        }
        if (base.kind !== 'database' || !isRecord(base.content)) {
          results.push({ id, error: 'notDatabase' });
          continue;
        }
        const db = base.content as unknown as DatabaseContent;
        const views = (db.views ?? []) as unknown as Record<string, unknown>[];
        const view = query.viewId ? views.find((v) => v.id === query.viewId) : null;
        if (query.viewId && !view) {
          results.push({ id, error: 'viewNotFound' });
          continue;
        }
        const day = today ?? undefined;
        let rows = view ? visibleRows(db, { ...view, sorts: [] } as never, '', day) : db.rows;
        if (Array.isArray(query.filters) && query.filters.length) {
          const kept = new Set(rows);
          rows = visibleRows(
            db,
            { filters: query.filters, filterMode: query.filterMode ?? 'and' } as never,
            '',
            day,
          ).filter((r) => kept.has(r));
        }
        if (Array.isArray(query.sorts) && query.sorts.length)
          rows = visibleRows({ ...db, rows }, { sorts: query.sorts } as never, '', day);
        try {
          const summary = summarize(db, rows, query as never);
          results.push({ id, ...summary, total: db.rows.length });
        } catch (error) {
          if (!(error instanceof SummaryError)) throw error;
          results.push({ id, error: error.code });
        }
      }
      return results;
    },

    /*
     * Versions des pages (V1.1, ADR 0018) : copies gardées en mémoire, mêmes règles visibles que
     * le cœur (la plus récente d'abord, pas deux versions identiques de suite, une version nommée
     * est épinglée, une entrée du journal fermée se liste mais ne s'ouvre pas).
     */
    async listVersions(pageId) {
      seedHistory(pageId);
      return versions
        .filter((v) => v.summary.pageId === pageId)
        .map((v) => structuredClone(visibleVersion(v.summary)))
        .reverse();
    },

    async getVersion(id) {
      const version = versions.find((v) => v.summary.id === id);
      if (!version) throw new BackendError('versionNotFound', id);
      if (version.summary.sealed && closed(version.summary.pageId))
        throw new BackendError('journalLocked', version.summary.pageId);
      return structuredClone({ ...version, summary: visibleVersion(version.summary) });
    },

    async createVersion(pageId, options) {
      const page = await getPage(pageId);
      const meta = structuredClone(metas.get(pageId) ?? null);
      const spaceId = spaceOf(pageId);
      const label = options?.label?.trim() || null;
      const key = JSON.stringify([page.title, page.icon, page.cover, page.content, meta, spaceId]);
      const last = [...versions].reverse().find((v) => v.summary.pageId === pageId);
      if (last && last.key === key) {
        if (label) Object.assign(last.summary, { label, pinned: true });
        return structuredClone(visibleVersion(last.summary));
      }
      const summary: VersionSummary = {
        id: crypto.randomUUID(),
        pageId,
        createdAt: new Date().toISOString(),
        origin: options?.origin ?? 'manual',
        label,
        pinned: label !== null,
        kind: page.kind,
        title: page.title,
        icon: page.icon,
        bytes: JSON.stringify(page.content ?? null).length,
        sealed: journal.enabled && entryDate(pageId) !== null,
        parts: versionParts(page.kind, page.content),
      };
      versions.push({
        key,
        summary,
        page: { ...page, parentId: null, cover: page.cover ?? null },
        meta,
        spaceId,
      });
      return structuredClone(visibleVersion(summary));
    },

    async labelVersion(id, label) {
      const version = versions.find((v) => v.summary.id === id);
      if (!version) throw new BackendError('versionNotFound', id);
      const name = label?.trim() || null;
      Object.assign(version.summary, { label: name, pinned: name !== null });
      return structuredClone(visibleVersion(version.summary));
    },

    /* « Alléger les pages » (ADR 0020 §4 et §5), comme le cœur en plus simple (`demoLighten.ts`). */
    async pageWeight(id) {
      const page = pages.get(id);
      // Entrée du journal : ses images restent dans son contenu, elle n'avertit pas.
      if (!page || entryDate(id) !== null) return { bytes: 0, heavy: false, lightenable: false };
      const text = JSON.stringify(page.content ?? null);
      return {
        bytes: text.length,
        heavy: text.length > HEAVY_PAGE_BYTES,
        lightenable: page.kind === 'document' && /"src":"data:/.test(text) && !onlyKept(page),
      };
    },

    async lightenPlan(ids) {
      const targets =
        ids ??
        [...pages.values()]
          .filter(
            (page) =>
              (page.kind === 'document' || page.kind === 'database') &&
              entryDate(page.id) === null &&
              embeddedCount(page.content) > 0 &&
              !onlyKept(page),
          )
          .map((page) => page.id);
      // Poids du contenu des pages à faire : ce que pèseront au plus leurs versions d'avant.
      const bytes = targets.reduce((sum, id) => {
        const page = pages.get(id);
        const counted =
          page && entryDate(id) === null && (page.kind === 'document' || page.kind === 'database');
        return sum + (counted ? JSON.stringify(page.content ?? null).length : 0);
      }, 0);
      return { pages: targets, bytes, budgetLeft: Math.max(0, versionsBudget() - versionsBytes()) };
    },

    async lightenPage(id) {
      const done = {
        id,
        title: pages.get(id)?.title ?? '',
        images: 0,
        files: 0,
        kept: [] as string[],
        metadataKept: [] as string[],
        before: 0,
        after: 0,
        evicted: 0,
        skipped: null as 'journal' | 'readOnly' | null,
      };
      if (entryDate(id) !== null) return { ...done, skipped: 'journal' as const };
      const page = structuredClone(await getPage(id));
      if (page.kind !== 'document' && page.kind !== 'database') return done;
      if (!isWritableByCore(page)) return { ...done, skipped: 'readOnly' as const };
      const weight = (content: unknown) => JSON.stringify(content ?? null).length;
      const save = (data: Blob, extension: string) => {
        const file = newAttachmentId(`image.${extension}`);
        attachments.set(file, { name: `image.${extension}`, data });
        done.files += 1;
        return file;
      };
      // Document tenu en Yjs (déjà ouvert dans l'éditeur) : comme le cœur, la conversion part de
      // son état et modifie chaque élément image en place ; le contenu est celui de l'état.
      const updates = docUpdates.get(id);
      if (page.kind === 'document' && updates?.length) {
        const ydoc = openDemoDoc(updates);
        const result = lightenDemoDoc(ydoc, lightened, save);
        done.images = result.images;
        done.kept = result.kept;
        if (result.kept.length) keptImages.set(id, result.kept.length);
        else keptImages.delete(id);
        if (!result.update) return done;
        const content = demoDocJson(ydoc);
        done.before = weight(page.content);
        done.after = weight(content);
        await this.createVersion(id, { origin: 'before-convert' });
        pages.set(id, { ...page, content, updatedAt: new Date().toISOString() });
        docUpdates.set(id, [...updates, result.update]);
        done.evicted = evictBeforeConvert();
        return done;
      }
      // Document jamais ouvert : son contenu ; base : le contenu riche de chacune de ses lignes.
      const rows =
        isRecord(page.content) && Array.isArray(page.content.rows) ? page.content.rows : [];
      const parts: unknown[] =
        page.kind === 'document'
          ? [page.content]
          : (rows as unknown[]).map((row) => (isRecord(row) ? row.content : null));
      done.before = parts.reduce<number>((sum, part) => sum + (part ? weight(part) : 0), 0);
      for (const part of parts) {
        const result = lightenDemoContent(part, lightened, save);
        done.images += result.images;
        done.kept.push(...result.kept);
      }
      done.after = parts.reduce<number>((sum, part) => sum + (part ? weight(part) : 0), 0);
      if (done.kept.length) keptImages.set(id, done.kept.length);
      else keptImages.delete(id);
      if (!done.images) return done;
      // Version « avant une conversion », puis la page réécrite.
      await this.createVersion(id, { origin: 'before-convert' });
      pages.set(id, { ...page, updatedAt: new Date().toISOString() });
      done.evicted = evictBeforeConvert();
      return done;
    },

    async mergeDocUpdate(id, update) {
      const page = await getPage(id);
      if (page.kind !== 'document' || !isWritableByCore(page))
        throw new BackendError('readOnlyContent', id);
      // Comme le cœur : sans état d'où relire le contenu, rien n'est écrit.
      const state = docUpdates.get(id);
      if (!state?.length) throw new BackendError('readOnlyContent', id);
      if (lacksDependency(state, update)) throw new BackendError('docUpdateIncomplete', id);
      // La mise à jour rejoint l'état, et le contenu est relu de l'état.
      const updates = [...state, update];
      docUpdates.set(id, updates);
      const saved = {
        ...page,
        content: demoDocJson(openDemoDoc(updates)),
        updatedAt: new Date().toISOString(),
      };
      pages.set(id, saved);
      return toSummary(saved);
    },

    async attachmentInventory() {
      await wait(250);
      // Comme l'entretien de fond du cœur : ce qui est échu part avant la lecture.
      for (const id of purgeDue(attachmentSources(), attachmentsAside)) attachments.delete(id);
      return attachmentInventory({ ...attachmentSources(), aside: attachmentsAside });
    },
    async setAttachmentsAside(ids) {
      await wait(250);
      return setAside(attachmentSources(), attachmentsAside, ids);
    },
    async restoreAttachments(ids) {
      let count = 0;
      for (const id of ids) if (attachmentsAside.delete(id)) count++;
      return count;
    },
    async storageUsage() {
      return storageUsage();
    },

    /** Compactage simulé : la base revient à ce qu'occupent ses données, après un temps de travail. */
    async compactDatabase() {
      const before = databaseBytes();
      await wait(900);
      databaseFile = liveBytes();
      return { before, after: databaseFile, pending: false, unchecked: null };
    },

    async versionsUsage() {
      const saved = settings.get('versions.retention') as Partial<VersionPolicy> | undefined;
      return {
        bytes: versions.reduce((sum, v) => sum + v.summary.bytes, 0),
        versions: versions.length,
        policy: { horizonDays: 365, budgetMb: 1024, ...saved },
        budgetReachedAt: null,
      };
    },

    /** Restauration (V1.4) : mêmes règles visibles que le cœur (`versions/restore.rs`). */
    async restoreVersion(id) {
      const version = await this.getVersion(id);
      const pageId = version.summary.pageId;
      const current = await getPage(pageId);
      if (current.kind !== version.page.kind) throw new BackendError('versionKindChanged', pageId);
      await this.createVersion(pageId, { origin: 'before-restore' });
      const restored = await this.updatePage(pageId, {
        title: version.page.title,
        icon: version.page.icon,
        cover: (version.page.cover as PageCover | null) ?? null,
        content: version.page.content,
      });
      if (version.meta) {
        const { tags, appearance, description } = version.meta;
        await this.updatePageMeta(pageId, { tags, appearance, description });
      }
      return restored;
    },

    async restoreVersionAsCopy(id, title = null) {
      const version = await this.getVersion(id);
      const pageId = version.summary.pageId;
      if (version.summary.sealed) throw new BackendError('versionSealed', pageId);
      const original = pages.get(pageId);
      const created = await this.createPage(
        {
          parentId: original?.parentId ?? null,
          title: title ?? version.page.title,
          icon: version.page.icon,
          kind: version.page.kind,
        },
        original ? spaceOf(pageId) : (version.spaceId ?? undefined),
      );
      // Une copie part sans historique (pas d'historique de démonstration non plus).
      seededHistories.add(created.id);
      // Juste après l'originale, avant la page sœur suivante.
      const siblings = [...pages.values()]
        .filter((p) => p.parentId === (original?.parentId ?? null) && p.id !== created.id)
        .map((p) => p.position)
        .filter((position) => original && position > original.position);
      const position = original
        ? siblings.length
          ? (original.position + Math.min(...siblings)) / 2
          : original.position + 1
        : undefined;
      const copy = await this.updatePage(created.id, {
        content: version.page.content,
        cover: (version.page.cover as PageCover | null) ?? null,
        ...(position !== undefined && { position }),
      });
      if (version.meta) {
        const { tags, appearance, description } = version.meta;
        await this.updatePageMeta(copy.id, { tags, appearance, description });
      }
      return copy;
    },

    async deleteVersion(id) {
      const index = versions.findIndex((v) => v.summary.id === id);
      if (index < 0) throw new BackendError('versionNotFound', id);
      versions.splice(index, 1);
    },

    async searchPages(query, limit = 50, spaceId = null) {
      // Ligne trouvée (ADR 0021) : son titre et son icône, comme `search_row` du cœur.
      const searchRow = (page: Page, block: string) => {
        if (!block.startsWith('r:')) return {};
        const base = page.content as {
          properties?: { id: string; type: string }[];
          rows?: { id?: string; icon?: unknown; cells?: Record<string, unknown> }[];
        };
        const found = base.rows?.find((r) => r.id === block.slice(2));
        if (!found) return {};
        const properties = base.properties ?? [];
        const titleId = (properties.find((p) => p.type === 'title') ?? properties[0])?.id ?? '';
        const title = found.cells?.[titleId];
        return {
          row: {
            title: typeof title === 'string' ? title : '',
            ...(typeof found.icon === 'string' && found.icon ? { icon: found.icon } : {}),
          },
        };
      };
      // Même découpage que l'index du cœur (#5), sans classement fin : le titre d'abord, puis
      // les blocs dans l'ordre. Le dernier mot peut n'être qu'un début de mot, comme en FTS5.
      // Même règle de repli que le cœur (`foldText`, #520) : « coeur » trouve « Cœur ».
      const words = foldWords(query);
      if (!words.length) return [];
      const matches = (text: string) => {
        const folded = foldText(text);
        return words.every((w) => folded.includes(w));
      };
      const snippet = (text: string) => {
        // Le mot trouvé, en entier, comme l'extrait du cœur ; le repli ne garde pas les longueurs
        // (« œ » donne « oe ») : les bornes sont celles du texte d'origine.
        const found = findFoldedWord(text, words[0]) ?? findFolded(text, words[0], 1)[0];
        if (!found) return text;
        const start = Math.max(0, found.start - 40);
        return `${start ? '…' : ''}${text.slice(start, found.start)}${MARK_START}${text.slice(found.start, found.end)}${MARK_END}${text.slice(found.end, found.end + 60)}`;
      };
      const hits = [];
      for (const page of [...pages.values()].sort((a, b) => a.position - b.position)) {
        const space = spaceOf(page.id);
        if (spaceId && space !== spaceId) continue;
        const blocks = [{ block: '', text: page.title }, ...searchBlocks(page.kind, page.content)];
        const hit = blocks.find((b) => matches(b.text));
        if (hit)
          hits.push({
            pageId: page.id,
            spaceId: space,
            block: hit.block,
            snippet: snippet(hit.text),
            ...searchRow(page, hit.block),
          });
        if (hits.length >= limit) break;
      }
      return hits;
    },

    async listTasks() {
      // Même extraction que le cœur (#98) ; ici, les pages simulées sont relues.
      return [...pages.values()]
        .flatMap((page) => pageTasks(page, metas.get(page.id)?.appearance))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    },
    async configureReminders() {
      // Démo : les rappels sont calculés par l'interface (`startReminderLoop`).
    },
    onReminder: () => () => undefined,
    // Note rapide (#298) : pas de seconde fenêtre dans un navigateur ; l'interface l'affiche
    // en fenêtre simulée (évènements du document, écoutés par App).
    quickNoteShow: async () => void window.dispatchEvent(new Event('inkoi:quick-note-show')),
    quickNoteHide: async () => void window.dispatchEvent(new Event('inkoi:quick-note-hide')),
    quickNoteSaved: async (pageId) => {
      for (const handler of quickNoteHandlers) handler(pageId);
    },
    onQuickNoteSaved(handler) {
      quickNoteHandlers.add(handler);
      return () => void quickNoteHandlers.delete(handler);
    },
    // Un onglet de navigateur se ferme sans prévenir : il n'y a pas de sortie à retenir.
    onBeforeQuit: () => () => {},
    backgroundSettings: () => Promise.resolve(null),
    setBackgroundSettings: () => Promise.reject(new BackendError('unavailableInBrowser')),

    async bookFigures(bookId) {
      // Mêmes figures que le cœur (`inkoi_book::figures`), avec une clé en clair.
      const { resolveBlockRefs } = await import('@/features/editor/blockRefs');
      const found = new Map<string, BookFigure>();
      const source = async (id: string) => {
        const meta = await this.getPageMeta(id).catch(() => null);
        const appearance = meta?.appearance as { journal?: { locked?: boolean } } | null;
        if (appearance?.journal?.locked) return 'locked';
        return meta && this.getPage(id);
      };
      for (const part of (await this.bookOutline(bookId)).parts) {
        const page = await this.getPage(part.id).catch(() => null);
        if (page?.kind !== 'document') continue;
        const visit = (node: DocNode) => {
          const { pageId, frameId = null, diagram, strokes, height, paper } = node.attrs ?? {};
          const { issue, title, expr } = node.attrs ?? {};
          const attrs =
            node.type === 'whiteboardView' && pageId
              ? { pageId, frameId }
              : node.type === 'diagram' && diagram
                ? { diagram }
                : node.type === 'drawing' && Array.isArray(strokes) && strokes.length
                  ? { strokes, height, paper }
                  : node.type === 'blockRef' && issue
                    ? { issue, title }
                    : node.type === 'calc' && String(expr ?? '').trim()
                      ? { expr }
                      : (node.type === 'databaseView' || node.type === 'portfolioView') && pageId
                        ? { pageId }
                        : null;
          if (attrs) {
            const block = { type: node.type!, attrs };
            const key = JSON.stringify(block);
            const figure: BookFigure = found.get(key) ?? { key, block, count: 0, parts: [] };
            figure.count++;
            if (figure.parts.at(-1) !== part.title) figure.parts.push(part.title);
            found.set(key, figure);
          }
          node.content?.forEach(visit);
        };
        visit(
          await resolveBlockRefs((page.content ?? {}) as DocNode, source, '', (issue, title) => [
            { type: 'blockRef', attrs: { issue, title } },
          ]),
        );
      }
      return [...found.values()];
    },
    async bookPreview(request, count, onProgress) {
      // Pas de Typst dans le navigateur : pages simplifiées aux dimensions du livre (L1.5).
      const book = pages.get(request.bookId);
      if (!book) throw new BackendError('pageNotFound', request.bookId);
      const outline = await this.bookOutline(request.bookId);
      onProgress?.({ step: 'assemble', done: outline.parts.length, total: outline.parts.length });
      onProgress?.({ step: 'compose', done: 0, total: 1 });
      await wait(150);
      if (cancelledBooks.delete(request.opId)) throw new BackendError('cancelled');
      const { demoBookPages } = await import('@/features/book/demoPreview');
      onProgress?.({ step: 'done', done: 1, total: 1 });
      return demoBookPages(book.title, (book.content ?? {}) as BookContent, outline, count);
    },
    bookExportPdf: () => Promise.reject(new BackendError('unavailableInBrowser')),
    bookExportEpub: () => Promise.reject(new BackendError('unavailableInBrowser')),
    async bookCancel(opId) {
      cancelledBooks.add(opId);
    },

    async writingStats(scopeId, days) {
      // Comme le cœur (L1.8) : branche du livre, ou tout l'espace.
      let scope: Set<string> | null = null;
      if (scopeId) {
        scope = new Set([scopeId]);
        for (let grew = true; grew;) {
          grew = false;
          for (const p of pages.values())
            if (p.parentId && scope.has(p.parentId) && !scope.has(p.id)) {
              scope.add(p.id);
              grew = true;
            }
        }
      }
      return writingStats(writing.values(), scope, localDay(), days);
    },

    async bookOutline(bookId) {
      // Comme le cœur (L1.2) : branche du livre dans l'ordre de l'arbre ; mots du texte indexé.
      if (!pages.has(bookId)) throw new BackendError('pageNotFound', bookId);
      return bookOutline(
        [...pages.values()].map(toSummary),
        (id) => metas.get(id)?.appearance,
        bookId,
        (id) => {
          const page = pages.get(id);
          if (!page) return 0;
          return searchBlocks(page.kind, page.content).reduce(
            (sum, block) => sum + countWords(block.text),
            0,
          );
        },
      );
    },

    async backlinks(pageId) {
      // Issue GitHub (C3.6) : documents et roadmaps qui la citent, comme les liens du cœur.
      if (pageId.startsWith('github:'))
        return [...pages.values()]
          .filter((p) => linkedIssues(p.kind, p.content).has(pageId))
          .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
          .map((p) => p.id);
      // Même résultat que l'index du cœur (#96) ; ici, les pages simulées sont relues. Comme lui :
      // documents, projets, et bases (relations, pages citées dans le contenu de leurs lignes).
      return citingPages(pages.values(), pageId);
    },

    async linkSources(pageId, rowId) {
      // Comme `backlinks_of` du cœur (ADR 0021 §5) : la ligne qui porte le lien est nommée.
      return linkSources(pages.values(), pageId, rowId);
    },

    async rowLabels(rows) {
      // Comme `row_labels` du cœur : le titre par la propriété `title` de la base, et l'icône.
      return rows.map(({ pageId, rowId }) => rowLabel(pages.get(pageId), rowId));
    },

    async searchRows(query, limit = 20) {
      // Comme `search_rows` du cœur : les lignes dont le titre porte chaque mot, en début de mot
      // (`rowTitleMatches`, suite partagée), plusieurs par base ; ici dans l'ordre des pages puis
      // des lignes, sans classement fin.
      if (!titleWords(query).length || limit <= 0) return [];
      const hits = [];
      for (const page of [...pages.values()].sort((x, y) => x.position - y.position)) {
        if (page.kind !== 'database' || !isRecord(page.content)) continue;
        const rows = Array.isArray(page.content.rows) ? page.content.rows : [];
        for (const row of rows) {
          if (!isRecord(row) || typeof row.id !== 'string') continue;
          const label = rowLabel(page, row.id);
          if (!label || !rowTitleMatches(label.title, query)) continue;
          hits.push({ pageId: page.id, rowId: row.id, ...label });
          if (hits.length >= limit) return hits;
        }
      }
      return hits;
    },

    async deletePage(id) {
      const root = await getPage(id);
      // Branche entière, parents d'abord.
      const branch = [root];
      for (let i = 0; i < branch.length; i++)
        branch.push(
          ...[...pages.values()]
            .filter((p) => p.parentId === branch[i].id)
            .sort((a, b) => a.position - b.position),
        );
      trashSpaces.set(id, spaceOf(id));
      trash.set(id, {
        entry: {
          pageId: id,
          parentId: root.parentId,
          title: root.title,
          icon: root.icon,
          kind: root.kind,
          pages: branch.length,
          deletedAt: new Date().toISOString(),
        },
        pages: branch.map((p) => structuredClone(p)),
        metas: branch.flatMap((p) => (metas.has(p.id) ? [metas.get(p.id)!] : [])),
      });
      for (const p of branch) {
        pages.delete(p.id);
        metas.delete(p.id);
      }
    },

    getPageMeta,

    async listPageMeta() {
      return [...metas.values()].map((m) => visibleMeta(structuredClone(m)));
    },

    async updatePageMeta(id, patch) {
      // Fermé : une entrée ne change que son épingle ; une nouvelle entrée est refusée.
      const pinOnly = Object.keys(patch).every((k) => k === 'pinned');
      const dated = (patch.appearance as { journal?: { date?: unknown } } | null | undefined)
        ?.journal?.date;
      if (journal.enabled && !journal.unlocked && ((closed(id) && !pinOnly) || dated))
        throw new BackendError('journalLocked', id);
      const meta = { ...(await getPageMeta(id)), ...patch };
      // Même nettoyage que `normalize_tags` (Rust) : espaces, vides, doublons sans la casse.
      const seen = new Set<string>();
      meta.tags = meta.tags
        .map((tag) => tag.split(/\s+/).filter(Boolean).join(' ').slice(0, 60))
        .filter((tag) => tag && !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()));
      meta.appearance ??= null;
      // Même nettoyage que `normalize_description` (Rust) : bornée, vide elle disparaît.
      const description = meta.description?.text.trim()
        ? {
            text: meta.description.text.trimEnd().slice(0, 4000),
            hidden: !!meta.description.hidden,
          }
        : undefined;
      delete meta.description;
      if (description) meta.description = description;
      if (!meta.pinned && !meta.tags.length && meta.appearance === null && !description)
        metas.delete(id);
      else metas.set(id, meta as PageMeta);
      return structuredClone(meta as PageMeta);
    },

    async renameTag(from, to) {
      // Même règle que `rename_tag` (Rust) : sans la casse, fusion, entrée fermée intacte.
      const key = from.split(/\s+/).filter(Boolean).join(' ').toLowerCase();
      if (!key) return [];
      const changed: PageMeta[] = [];
      for (const [id, meta] of [...metas]) {
        if (closed(id) || !meta.tags.some((tag) => tag.toLowerCase() === key)) continue;
        const tags = meta.tags.flatMap((tag) =>
          tag.toLowerCase() === key ? (to ? [to] : []) : [tag],
        );
        changed.push(await this.updatePageMeta(id, { tags }));
      }
      return changed;
    },

    async listTrash() {
      const days =
        (settings.get(TRASH_RETENTION_KEY) as number | undefined) ?? DEFAULT_TRASH_RETENTION_DAYS;
      if (days > 0) {
        const limit = Date.now() - days * 86_400_000;
        for (const [id, item] of trash)
          if (Date.parse(item.entry.deletedAt) < limit) trash.delete(id);
      }
      return [...trash.values()]
        .map((item) => structuredClone(item.entry))
        .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    },

    async restoreFromTrash(id, fallbackSpaceId) {
      const item = trash.get(id);
      if (!item) throw new BackendError('pageNotFound', id);
      if (pages.has(id)) throw new BackendError('pageExists', id);
      item.pages.forEach((page, index) => {
        if (pages.has(page.id)) return;
        const orphan = index === 0 && page.parentId && !pages.has(page.parentId);
        pages.set(page.id, { ...page, parentId: orphan ? null : page.parentId });
      });
      // Revenue à la racine : son espace d'origine, sinon celui demandé, sinon le premier.
      if (!pages.get(id)?.parentId) {
        const origin = [trashSpaces.get(id), fallbackSpaceId].find((s) => s && spaces.has(s));
        rootSpaces.set(id, origin ?? firstSpace());
      }
      trashSpaces.delete(id);
      for (const meta of item.metas) if (!metas.has(meta.pageId)) metas.set(meta.pageId, meta);
      trash.delete(id);
      return id;
    },

    async deleteFromTrash(id) {
      if (!trash.delete(id)) throw new BackendError('pageNotFound', id);
    },

    async emptyTrash() {
      const count = trash.size;
      trash.clear();
      return count;
    },

    async getSetting<T>(key: string) {
      if (key === AI_PROVIDER_KEY) {
        const config = aiConfig();
        return (config ? { ...config, hasKey: keys.has(config.provider) } : null) as T | null;
      }
      return (structuredClone(settings.get(key)) ?? null) as T | null;
    },

    async setSetting(key, value) {
      if (key === AI_PROVIDER_KEY && value) {
        // Comme le cœur : la clé va au « trousseau », jamais dans le réglage.
        const { apiKey, hasKey: _hasKey, ...config } = value as unknown as AiConfig;
        if (typeof apiKey === 'string') {
          if (apiKey) keys.add(config.provider);
          else keys.delete(config.provider);
        }
        settings.set(key, config);
        return;
      }
      settings.set(key, structuredClone(value));
    },

    async decorLibraryChange(change) {
      // Un seul appareil ici : l'opération appliquée à la liste, sans registre ni fusion.
      const changed = applyLibraryChange(settings.get('decor.library'), change);
      settings.set('decor.library', changed.images);
      return structuredClone(changed);
    },

    async saveFile(fileName, data) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return true;
    },

    /* Toutes mes données : même archive que l'application (`lib/archive.ts`). */
    async dataExport(fileName) {
      const { bytes, manifest } = buildArchive(
        {
          pages: [...pages.values()],
          spaces: [...spaces.values()].map(({ id, name, icon, color, position }) => ({
            id,
            name,
            icon,
            color,
            position,
          })),
          pageSpaces: Object.fromEntries([...pages.keys()].map((id) => [id, spaceOf(id)])),
          settings: withoutSecrets(Object.fromEntries(settings)),
          attachments: await Promise.all(
            [...attachments].map(async ([id, a]) => ({
              id,
              name: a.name,
              data: new Uint8Array(await a.data.arrayBuffer()),
            })),
          ),
        },
        'Inkoi (démo)',
      );
      await this.saveFile(fileName, new Blob([bytes as Uint8Array<ArrayBuffer>]));
      return manifest;
    },

    async dataImport(folderTitle, spaceId) {
      const file = await pick('.zip,application/zip');
      if (!file) return null;
      const archive = readArchive(new Uint8Array(await file.arrayBuffer()));
      // Comme le cœur : rien n'est écrasé, les racines rejoignent un dossier d'import.
      // États Yjs des tableaux blancs (#656) : ce moteur n'en tient aucun. Il lit une archive
      // qui en porte (version 2) et les laisse de côté ; un tableau importé attend donc ses
      // journaux, comme dans le cœur devant une archive sans états (`importedBoards`).
      const report: ImportReport = {
        pages: 0,
        skipped: 0,
        attachments: 0,
        settings: 0,
        folderId: null,
        whiteboardsHeld: 0,
        whiteboardsAwaiting: 0,
        whiteboardsRealigned: 0,
        pagesRealigned: 0,
        statesRejected: [],
      };
      for (const a of archive.attachments)
        if (!attachments.has(a.id)) {
          attachments.set(a.id, {
            name: a.name,
            data: new Blob([a.data as Uint8Array<ArrayBuffer>]),
          });
          report.attachments++;
        }
      // Espaces de l'archive (E1.3) : recréés s'ils manquent ; un dossier d'import par espace.
      const stamp = new Date().toISOString();
      for (const space of archive.spaces ?? [])
        if (!spaces.has(space.id))
          spaces.set(space.id, {
            ...space,
            position: Math.max(0, ...[...spaces.values()].map((s) => s.position)) + 1,
            pages: 0,
            createdAt: stamp,
            updatedAt: stamp,
          });
      const folders = new Map<string, string>();
      const ids = new Set(archive.pages.map((p) => p.id));
      for (const page of archive.pages) {
        if (pages.has(page.id)) {
          report.skipped++;
          continue;
        }
        let parentId = page.parentId && ids.has(page.parentId) ? page.parentId : null;
        if (!parentId) {
          const wanted = archive.pageSpaces?.[page.id];
          const space = [wanted, spaceId].find((s) => s && spaces.has(s)) ?? firstSpace();
          let folder = folders.get(space);
          if (!folder) {
            folder = (
              await this.createPage(
                { parentId: null, title: folderTitle, icon: '📦', kind: 'folder' },
                space,
              )
            ).id;
            folders.set(space, folder);
            report.folderId ??= folder;
          }
          parentId = folder;
        }
        pages.set(page.id, { ...page, parentId });
        report.pages++;
        if (page.kind === 'whiteboard') {
          importedBoards.add(page.id);
          report.whiteboardsAwaiting++;
        }
      }
      // Comme le cœur : le choix de l'IA n'est pas repris, elle reste désactivée.
      for (const [key, value] of Object.entries(archive.settings))
        if (value !== null && key !== 'ai.provider' && !settings.has(key)) {
          settings.set(key, value);
          report.settings++;
        }
      return report;
    },

    /* Export Notion : converti en TypeScript (`lib/notionImport.ts`), même règle que le cœur. */
    async dataImportNotion(folderTitle) {
      const file = await pick('.zip,application/zip');
      if (!file) return null;
      const bytes = new Uint8Array(await file.arrayBuffer());
      return writeConverted(
        this,
        readNotionExport(bytes, new Set([...pages.keys(), ...rowsWithContent()])),
        folderTitle,
        '📥',
      );
    },

    /* Manuscrit Word (L1.11) : le navigateur ne lit pas les .docx, l'aperçu est simulé. */
    async manuscriptOpen() {
      await wait(200);
      return { id: 'demo-manuscript', outline: structuredClone(DEMO_MANUSCRIPT) };
    },
    async manuscriptImport(id, plan) {
      if (id !== 'demo-manuscript') throw new BackendError('invalidInput', undefined, id);
      const book = await this.createPage({
        parentId: plan.parentId ?? null,
        title: plan.title.trim(),
        icon: '📕',
        kind: 'book',
      });
      let part: string | null = null;
      let parts = 0;
      let chapters = 0;
      const paragraph = (text: string) => ({
        type: 'paragraph',
        content: [{ type: 'text', text }],
      });
      for (const heading of DEMO_MANUSCRIPT.headings) {
        const role = plan.roles[heading.index] ?? 'text';
        if (role === 'part' || role === 'chapter') {
          const page = await this.createPage({
            parentId: role === 'chapter' && part ? part : book.id,
            title: heading.text,
            icon: null,
            kind: 'document',
          });
          await this.updatePage(page.id, {
            content: { type: 'doc', content: DEMO_PARAGRAPHS.map(paragraph) },
          });
          if (role === 'part') {
            await this.updatePageMeta(page.id, { appearance: { bookRole: 'part' } });
            part = page.id;
            parts++;
          } else chapters++;
        }
      }
      return { bookId: book.id, parts, chapters };
    },
    async manuscriptDiscard() {},

    /* Export Craft : même convertisseur, format « craft » (#300). */
    async dataImportCraft(folderTitle, options) {
      const file = await pick('.zip,.md,.markdown,application/zip,text/markdown');
      if (!file) return null;
      let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
      // Pas un ZIP (« PK ») : un document Markdown seul.
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b)
        bytes = zipMarkdown(file instanceof File ? file.name : 'Document.md', bytes);
      // Réimport : tout est converti, puis comparé page par page.
      const reimport = options?.reimport;
      const existing = reimport ? new Set<string>() : new Set(pages.keys());
      const converted = readNotionExport(bytes, existing, 'craft');
      return writeConverted(this, converted, folderTitle, '✏️', reimport);
    },

    /* Markdown, texte, Obsidian : le navigateur ne choisit qu'un fichier (ZIP ou note), lu par
       le même convertisseur ; les liens [[…]] d'Obsidian ne sont convertis que par le cœur. */
    async dataImportMarkdown(folderTitle, { obsidian }) {
      const file = await pick('.zip,.md,.markdown,.txt,application/zip,text/markdown,text/plain');
      if (!file) return null;
      let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        const name = file instanceof File ? file.name : 'Note.md';
        bytes = zipMarkdown(name.replace(/\.txt$/i, '.md'), bytes);
      }
      const converted = readNotionExport(bytes, new Set(pages.keys()), 'craft');
      return writeConverted(this, converted, folderTitle, obsidian ? '🔮' : '📝');
    },

    /* Evernote : conversion simple du texte (`demoEnex.ts`), sans les fichiers. */
    async dataImportEvernote(folderTitle) {
      const file = await pick('.enex,application/xml,text/xml');
      if (!file) return null;
      const { readEnex } = await import('./demoEnex');
      const converted = readEnex(await file.text(), new Set(pages.keys()));
      if (!converted.pages.length && !converted.report.skipped)
        throw new BackendError('noNotesToImport');
      return writeConverted(this, converted, folderTitle, '🐘');
    },

    /* Google Keep : texte et listes des `.json` d'un export Takeout (`demoKeep.ts`). */
    async dataImportKeep(folderTitle) {
      const file = await pick('.zip,application/zip');
      if (!file) return null;
      const { readKeep } = await import('./demoKeep');
      const converted = readKeep(new Uint8Array(await file.arrayBuffer()), new Set(pages.keys()));
      if (!converted.pages.length && !converted.report.skipped)
        throw new BackendError('noNotesToImport');
      return writeConverted(this, converted, folderTitle, '💡');
    },

    /* Google Docs : le navigateur ne lit pas les .docx ; une page vide par fichier, titrée par son
       nom (le cœur lit le contenu, `inkoi_core::docs_import`). */
    async dataImportDocs(folderTitle) {
      const file = await pick('.docx,.zip');
      if (!file) return null;
      const name = file instanceof File ? file.name.replace(/\.(docx|zip)$/i, '') : '';
      const id = `docs-${name.toLowerCase()}`;
      return writeConverted(
        this,
        {
          pages: [
            {
              id,
              parentId: null,
              title: name,
              icon: null,
              kind: 'document',
              content: { type: 'doc', content: [{ type: 'paragraph' }] },
              position: 1,
            },
          ],
          attachments: [],
          report: {
            databases: 0,
            rows: 0,
            attachments: 0,
            skipped: 0,
            issues: [],
            issuesOmitted: 0,
          },
        },
        folderTitle,
        '📄',
      );
    },

    async saveAttachment(data, name) {
      // `uuid.ext`, comme le cœur : l'extension dit le vrai type du fichier (PDF, image…).
      const id = newAttachmentId(name);
      // Les illustrations de la démo (`templates/seed.ts`, `editor/samples.ts`) sont datées d'un
      // mois avant son lancement : la vue des pièces jointes y montre une orpheline, alors qu'un
      // fichier ajouté pendant l'essai reste « récent » (`ORPHAN_AFTER_DAYS`).
      const at = DEMO_ILLUSTRATIONS.has(name)
        ? new Date(Date.now() - 30 * 86_400_000).toISOString()
        : new Date().toISOString();
      attachments.set(id, { name, data, at });
      return id;
    },

    /* Notes vocales : morceaux gardés en mémoire (perdus au rechargement de la démo). */
    async recordingStart({ mime, pageId }) {
      const recording = {
        id: crypto.randomUUID(),
        mime,
        startedAt: new Date().toISOString(),
        pageId,
        size: 0,
      };
      recordings.set(recording.id, { recording, chunks: [] });
      return recording;
    },
    async recordingAppend(id, chunk) {
      const found = recordings.get(id);
      if (!found) throw new BackendError('invalidInput', 'recording');
      found.chunks.push(chunk);
      found.recording.size += chunk.size;
      return found.recording.size;
    },
    async recordingFinish(id, name) {
      const found = recordings.get(id);
      if (!found) throw new BackendError('invalidInput', 'recording');
      recordings.delete(id);
      const mime = found.recording.mime.split(';')[0];
      const ext = mime === 'audio/mp4' ? 'm4a' : (mime.split('/')[1] ?? 'audio');
      const file = `${name.trim() || 'Note'}.${ext}`;
      const attachment = `${crypto.randomUUID()}.${ext}`;
      attachments.set(attachment, { name: file, data: new Blob(found.chunks, { type: mime }) });
      return { id: attachment, name: file, mime, size: found.recording.size };
    },
    async recordingsPending() {
      return [...recordings.values()].map((r) => ({ ...r.recording }));
    },
    async recordingDiscard(id) {
      recordings.delete(id);
    },

    /* Transcription simulée : modèles « téléchargés » en mémoire, phrases d'exemple. */
    async transcribeModels() {
      return DEMO_MODELS.map((m) => ({ ...m, installed: installedModels.has(m.id) }));
    },
    async transcribeDownload(opId, model, onProgress) {
      const size = DEMO_MODELS.find((m) => m.id === model)?.size ?? 0;
      const run = { cancelled: false };
      transcribeRuns.set(opId, run);
      try {
        for (let step = 1; step <= 10; step++) {
          await wait(120);
          if (run.cancelled) throw new BackendError('cancelled');
          onProgress({ phase: 'download', done: (size * step) / 10, total: size });
        }
        installedModels.add(model);
      } finally {
        transcribeRuns.delete(opId);
      }
    },
    async transcribeRemove(model) {
      installedModels.delete(model);
    },
    async transcribeRun({ opId, model, language, pcm }, onProgress) {
      if (!installedModels.has(model)) throw new BackendError('transcribeModelMissing');
      const run = { cancelled: false };
      transcribeRuns.set(opId, run);
      try {
        for (let percent = 0; percent <= 100; percent += 20) {
          await wait(150);
          if (run.cancelled) throw new BackendError('cancelled');
          onProgress({ phase: 'transcribe', done: percent, total: 100 });
        }
        return simulateTranscript(pcm.length / 16, language);
      } finally {
        transcribeRuns.delete(opId);
      }
    },
    async transcribeCancel(opId) {
      const run = transcribeRuns.get(opId);
      if (run) run.cancelled = true;
    },

    async attachmentUrl(id) {
      const found = attachments.get(id);
      if (!found) throw new BackendError('invalidAttachment', id);
      // Une image venue d'une archive ou d'un import n'a pas de type : il se lit sur l'extension
      // de l'identifiant, comme le fait le protocole `asset:` (sans lui, un SVG ne s'affiche pas).
      const type = found.data.type || imageTypeOfId(id);
      found.url ??= URL.createObjectURL(
        type && type !== found.data.type ? new Blob([found.data], { type }) : found.data,
      );
      return found.url;
    },

    async openAttachment(id) {
      window.open(await this.attachmentUrl(id), '_blank', 'noopener');
    },

    /* IA simulée : texte au fil de l'eau, interrompu par `aiCancel`. */
    async aiComplete(request, onText): Promise<AiText> {
      const config = aiConfig();
      if (!config) throw new BackendError('aiNotConfigured');
      if (
        (config.provider === 'anthropic' ||
          config.provider === 'openai' ||
          config.provider === 'gemini') &&
        !keys.has(config.provider)
      )
        throw new BackendError('aiKeyMissing', PROVIDER_LABELS[config.provider] ?? config.provider);
      const run = { cancelled: false };
      aiRuns.set(request.opId, run);
      let text = '';
      try {
        await wait(250);
        for (const word of simulateAnswer(request).split(/(?<=\s)/)) {
          if (run.cancelled) return { text, cancelled: true };
          text += word;
          onText(word);
          await wait(35);
        }
        return { text, cancelled: false };
      } finally {
        aiRuns.delete(request.opId);
      }
    },
    async aiTools() {
      const config = aiConfig();
      return {
        supported: !!config && config.provider !== 'copilot',
        tools: toolCatalog(),
      };
    },
    /* Un tour de conversation simulé (C4b.1) : appels d'outils GitHub, ou réponse ordinaire. */
    async aiConverse(request, onText): Promise<Reply> {
      const config = aiConfig();
      if (!config) throw new BackendError('aiNotConfigured');
      const tools = request.tools && config.provider !== 'copilot' ? toolCatalog() : [];
      const reply =
        demoToolReply(request.messages, tools) ??
        ({
          text: simulateAnswer({
            system: request.system,
            prompt: request.messages
              .flatMap((m) => m.content.map((p) => (p.type === 'text' ? p.text : '')))
              .join('\n'),
          }),
          toolCalls: [],
          stop: 'end',
          cancelled: false,
        } satisfies Reply);
      const run = { cancelled: false };
      aiRuns.set(request.opId, run);
      try {
        await wait(250);
        let text = '';
        for (const word of reply.text.split(/(?<=\s)/)) {
          if (run.cancelled) return { text, toolCalls: [], stop: 'cancelled', cancelled: true };
          text += word;
          onText(word);
          await wait(30);
        }
        return reply;
      } finally {
        aiRuns.delete(request.opId);
      }
    },
    /* Même règle que le cœur (`ai_tools::authorize`) : une écriture sans accord est bloquée. */
    async aiToolRun(name, input, decision) {
      const spec = toolCatalog().find((t) => t.name === name);
      if (!spec) throw new BackendError('aiToolUnknown', name);
      const outcome: ToolOutcome =
        decision === 'refused' ? 'refused' : spec.write && decision === 'auto' ? 'blocked' : 'run';
      const entry: ToolLogEntry = {
        at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
        tool: spec.name,
        connector: spec.connector,
        action: spec.action,
        write: spec.write,
        outcome,
        ok: false,
        input: JSON.stringify(input ?? null).slice(0, 400),
      };
      const log = () => (toolLog = [entry, ...toolLog].slice(0, 200));
      if (outcome === 'blocked') {
        log();
        throw new BackendError('aiToolNotConfirmed', spec.name);
      }
      if (outcome === 'refused') {
        log();
        return { outcome, value: null };
      }
      try {
        const value = spec.mcp
          ? await this.invokeConnector('mcp', 'call', {
              server: spec.mcp.server,
              tool: spec.mcp.tool,
              arguments: input,
            })
          : await this.invokeConnector(spec.connector, spec.action, input);
        entry.ok = true;
        return { outcome, value };
      } catch (error) {
        entry.error = (error as { code?: string }).code;
        throw error;
      } finally {
        log();
      }
    },
    async aiToolLog() {
      return structuredClone(toolLog);
    },
    async aiToolLogClear() {
      toolLog = [];
    },
    async mcpServerInfo() {
      return mcpServerInfo();
    },
    async mcpServerSet(enabled, spaces) {
      mcpServer = { enabled, spaces: [...spaces] };
      return mcpServerInfo();
    },
    /* Transcription par le fournisseur simulée : mêmes refus que le moteur, annulable. */
    async aiTranscribe({ opId, attachment, language }) {
      const config = aiConfig();
      if (!config) throw new BackendError('aiNotConfigured');
      if (!['openai', 'local', 'compatible'].includes(config.provider))
        throw new BackendError(
          'aiTranscribeUnsupported',
          PROVIDER_LABELS[config.provider] ?? config.provider,
        );
      if (config.provider === 'openai' && !keys.has('openai'))
        throw new BackendError('aiKeyMissing', 'OpenAI');
      const found = attachments.get(attachment);
      if (!found) throw new BackendError('invalidAttachment', attachment);
      if (found.data.size > 25 * 1024 * 1024) throw new BackendError('audioTooLarge');
      const run = { cancelled: false };
      aiRuns.set(opId, run);
      try {
        await wait(1200);
        if (run.cancelled) throw new BackendError('cancelled');
        return simulateTranscript(12_000, language);
      } finally {
        aiRuns.delete(opId);
      }
    },
    async aiCancel(opId) {
      const run = aiRuns.get(opId);
      if (run) run.cancelled = true;
    },
    /* Blocs de commande : exécution simulée, mêmes refus que le moteur (réglage, dossier). */
    async shellDir(blockId) {
      return shellDirs.get(blockId) ?? null;
    },
    async shellPickDir(blockId) {
      const dir = '/home/demo/projets/atlas';
      shellDirs.set(blockId, dir);
      return dir;
    },
    async shellRun(request, onOutput): Promise<ShellResult> {
      const config = settings.get(COMMAND_SETTINGS_KEY) as Partial<CommandSettings> | undefined;
      if (!config?.enabled) throw new BackendError('commandBlocksDisabled');
      if (!shellDirs.has(request.blockId)) throw new BackendError('commandNoFolder');
      const run = { cancelled: false };
      shellRuns.set(request.runId, run);
      const started = Date.now();
      try {
        for (const chunk of simulateShell(request.command)) {
          await wait(chunk.delay);
          if (run.cancelled)
            return {
              code: null,
              durationMs: Date.now() - started,
              stopped: true,
              truncated: false,
            };
          onOutput({ stream: chunk.stream, text: chunk.text });
        }
        return { code: 0, durationMs: Date.now() - started, stopped: false, truncated: false };
      } finally {
        shellRuns.delete(request.runId);
      }
    },
    async shellStop(runId) {
      const run = shellRuns.get(runId);
      if (run) run.cancelled = true;
    },

    async aiStatus() {
      return {
        anthropicKey: keys.has('anthropic'),
        openaiKey: keys.has('openai'),
        geminiKey: keys.has('gemini'),
        compatibleKey: keys.has('compatible'),
      };
    },
    async aiCheck(provider, key) {
      await wait(300);
      if (!key && !keys.has(provider)) throw new BackendError('aiKeyMissing', provider);
    },
    async aiLocalModels() {
      await wait(300);
      return ['gemma-3-12b', 'llama-3.3-8b', 'qwen3-14b'];
    },
    async aiCopilotStatus() {
      return {
        installed: true,
        version: '1.4.2 (démo)',
        auth: copilot.loggedIn
          ? { source: 'login', login: 'camille-martin', detail: 'https://github.com' }
          : null,
      };
    },
    async aiCopilotLogin(onCode) {
      copilot.cancel = false;
      await wait(300);
      onCode({ code: 'DEMO-1234', url: 'https://github.com/login/device' });
      // La démo « se connecte » seule au bout de quelques secondes.
      for (let i = 0; i < 40 && !copilot.cancel; i++) await wait(100);
      if (copilot.cancel) throw new BackendError('copilotLogin', undefined, 'connexion annulée');
      copilot.loggedIn = true;
    },
    async aiCopilotLoginCancel() {
      copilot.cancel = true;
    },

    /* Connecteurs : Jira et Confluence simulés (site « Acme (démo) »), Google Agenda simulé, webhook sans effet. */
    async listConnectors() {
      return structuredClone(connectors);
    },
    async setConnectorEnabled(id, enabled) {
      const connector = connectors.find((c) => c.id === id);
      if (!connector) throw new BackendError('connectorNotFound', id);
      connector.enabled = enabled;
    },
    async getConnectorConfig<T>(id: string) {
      if (id === 'google-calendar') return googleCalendar.config() as T;
      if (id === 'github') return github.config() as T;
      if (id === 'confluence') return structuredClone(confluenceConfig) as T;
      if (id === 'notion') return { hasToken: notion.hasToken } as T;
      if (id === 'craft') return { hasLink: craft.hasLink, hasToken: craft.hasToken } as T;
      if (id === 'onenote') return structuredClone(onenote.config) as T;
      if (id === 'mcp') return mcp.config() as T;
      return (id === 'jira' ? structuredClone(jiraConfig) : null) as T | null;
    },
    async setConnectorConfig<T>(id: string, config: T) {
      if (id === 'mcp') return mcp.setConfig(config as Parameters<typeof mcp.setConfig>[0]) as T;
      if (id === 'github') return github.setConfig(config as GitHubConfig) as T;
      if (id === 'google-calendar')
        return googleCalendar.setConfig(config as GoogleCalendarConfig) as T;
      if (id === 'onenote') {
        // Comme le cœur : changer d'identifiant d'application déconnecte.
        const clientId = String((config as { clientId?: string }).clientId ?? '').trim();
        if (clientId && !/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(clientId))
          throw new BackendError('invalidInput', undefined, 'GUID attendu');
        if (clientId.toLowerCase() !== onenote.config.clientId)
          onenote.config = { clientId: clientId.toLowerCase(), account: null, connected: false };
        return structuredClone(onenote.config) as T;
      }
      if (id === 'craft') {
        // Comme `inkoi_connectors::craft::configure` : adresse https de Craft, vides gardés.
        const { secret, token, forget } = config as {
          secret?: string;
          token?: string | null;
          forget?: boolean;
        };
        if (forget) Object.assign(craft, { hasLink: false, hasToken: false });
        else {
          if (secret?.trim()) {
            let host = '';
            try {
              const url = new URL(secret.trim());
              host = url.protocol === 'https:' ? url.hostname : '';
            } catch {
              /* adresse illisible */
            }
            if (host !== 'connect.craft.do' && !host.endsWith('.craft.do'))
              throw new BackendError(
                'invalidInput',
                undefined,
                'l’adresse de l’API doit être une adresse https de Craft (connect.craft.do)',
              );
            craft.hasLink = true;
          }
          if (token === null) craft.hasToken = false;
          else if (token?.trim()) craft.hasToken = true;
        }
        return { hasLink: craft.hasLink, hasToken: craft.hasToken } as T;
      }
      if (id === 'notion') {
        const { token, forget } = config as { token?: string; forget?: boolean };
        if (forget) notion.hasToken = false;
        else if (token?.trim()) notion.hasToken = true;
        return { hasToken: notion.hasToken } as T;
      }
      if (id === 'confluence') {
        // Comme le cœur : un jeton saisi ou repris de Jira (`tokenFrom`) n'est jamais rendu.
        confluenceConfig.sites = ((config as ConfluenceConfig).sites ?? []).map(
          ({ tokenFrom, ...site }) => ({
            ...site,
            id: site.id || `site-${crypto.randomUUID().slice(0, 8)}`,
            name: site.name || site.baseUrl,
            auth:
              site.auth.type === 'none'
                ? site.auth
                : {
                    ...site.auth,
                    token: '',
                    hasToken: !!(site.auth.token || site.auth.hasToken || tokenFrom),
                  },
          }),
        );
        return structuredClone(confluenceConfig) as T;
      }
      if (id !== 'jira') return null;
      jiraConfig.sites = structuredClone((config as JiraConfig).sites ?? []);
      return structuredClone(jiraConfig) as T;
    },
    async invokeConnector<T>(id: string, action: string, input: unknown) {
      const connector = connectors.find((c) => c.id === id);
      if (!connector) throw new BackendError('connectorNotFound', id);
      if (!connector.enabled) throw new BackendError('connectorDisabled', id);
      await wait(150);
      if (id === 'webhook') return { status: 200 } as T;
      if (id === 'mcp')
        return structuredClone(mcp.invoke(action, (input ?? {}) as Record<string, unknown>)) as T;
      if (id === 'github')
        return structuredClone(
          await github.invoke(action, (input ?? {}) as Record<string, unknown>),
        ) as T;
      if (id === 'google-calendar')
        return structuredClone(
          await googleCalendar.invoke(action, (input ?? {}) as Record<string, unknown>),
        ) as T;
      if (id === 'confluence')
        return structuredClone(
          confluenceAction(action, (input ?? {}) as Record<string, unknown>, confluence),
        ) as T;
      if (id === 'onenote') {
        if (action === 'connect') {
          if (!onenote.config.clientId)
            throw new BackendError(
              'connectorFailed',
              undefined,
              'identifiant d’application manquant',
            );
          await wait(600); // Le temps de « se connecter » dans le navigateur.
          onenote.config = {
            ...onenote.config,
            account: { name: 'zoe@exemple.fr (démo)', hasToken: true },
            connected: true,
          };
          return structuredClone(onenote.config) as T;
        }
        if (action === 'disconnect') {
          onenote.config = { ...onenote.config, account: null, connected: false };
          return structuredClone(onenote.config) as T;
        }
        if (action === 'cancel_connect') return null as T;
        if (!onenote.config.connected)
          throw new BackendError('connectorFailed', undefined, 'OneNote n’est pas connecté');
        return structuredClone({ nodes: DEMO_ONENOTE_NODES }) as T;
      }
      if (id === 'craft') {
        if (!craft.hasLink)
          throw new BackendError('connectorFailed', undefined, 'aucune connexion Craft');
        await wait(300);
        const { demoCraftDocuments } = await import('./demoCraft');
        const items = demoCraftDocuments().map((doc) => ({
          ...doc,
          pageId: craft.imported.get(doc.id) ?? null,
        }));
        return (action === 'test' ? { documents: items.length } : { items }) as T;
      }
      if (id === 'notion') {
        if (!notion.hasToken)
          throw new BackendError('connectorFailed', undefined, 'aucun jeton Notion');
        if (action === 'test')
          return { name: 'Inkoi (démo)', workspace: 'Espace Lune (démo)' } as T;
        const query = String((input as { query?: string } | null)?.query ?? '').toLowerCase();
        const items = DEMO_NOTION_ITEMS.filter((i) => i.title.toLowerCase().includes(query));
        return structuredClone({ items, truncated: false }) as T;
      }
      return structuredClone(jiraAction(action, (input ?? {}) as Record<string, unknown>)) as T;
    },

    /* Notion simulé : même règle que `src-tauri/src/notion.rs`. */
    // Comme `connectors_invoke` : le connecteur doit être activé.
    async githubRead<T>(action: string, input: unknown) {
      githubEnabled();
      await wait(150);
      return github.read<T>(action, (input ?? {}) as Record<string, unknown>);
    },
    async githubWrite<T>(action: string, input: unknown, base?: unknown) {
      githubEnabled();
      await wait(150);
      return github.write<T>(action, (input ?? {}) as Record<string, unknown>, base);
    },
    async githubOutbox() {
      return github.outbox();
    },
    async githubOutboxFlush() {
      githubEnabled();
      return github.flush();
    },
    async githubOutboxResolve(id, choice) {
      github.resolve(id, choice);
    },
    async notionImport(request, onProgress) {
      if (!connectors.find((c) => c.id === 'notion')?.enabled)
        throw new BackendError('connectorDisabled', 'notion');
      if (!notion.hasToken)
        throw new BackendError('connectorFailed', undefined, 'aucun jeton Notion');
      const run = { cancelled: false };
      notion.runs.set(request.opId, run);
      try {
        const seen = new Set<string>();
        const found = request.roots
          .flatMap((root) => demoNotionPages(root.id))
          .filter((p) => !seen.has(p.id) && seen.add(p.id));
        for (const [index, page] of found.entries()) {
          await wait(350); // Débit de l'API : environ 3 requêtes par seconde.
          if (run.cancelled) throw new BackendError('cancelled');
          onProgress({ done: index + 1, pending: found.length - index - 1, title: page.title });
        }
        const report: NotionReport = {
          pages: 0,
          databases: 0,
          rows: 0,
          attachments: 0,
          skipped: 0,
          updated: 0,
          folderId: null,
          issues: [],
          issuesOmitted: 0,
        };
        const now = new Date().toISOString();
        for (const page of found) {
          const existing = pages.get(page.id);
          if (existing) {
            if (request.update.includes(page.id)) {
              const { title, icon, content } = page;
              pages.set(page.id, { ...existing, title, icon, content, updatedAt: now });
              report.updated = (report.updated ?? 0) + 1;
            } else report.skipped++;
            continue;
          }
          if (page.kind === 'database') {
            report.databases++;
            report.rows += (page.content as { rows: unknown[] }).rows.length;
          }
          let parentId = page.parentId && pages.has(page.parentId) ? page.parentId : null;
          if (!parentId) {
            report.folderId ??= (
              await this.createPage({
                parentId: null,
                title: request.folderTitle,
                icon: '📥',
                kind: 'folder',
              })
            ).id;
            parentId = report.folderId;
          }
          const siblings = [...pages.values()].filter((p) => p.parentId === parentId);
          pages.set(page.id, {
            schema: 1,
            ...structuredClone(page),
            parentId,
            cover: null,
            position: siblings.length + 1,
            createdAt: now,
            updatedAt: now,
          });
          report.pages++;
        }
        return report;
      } finally {
        notion.runs.delete(request.opId);
      }
    },
    async notionCancel(opId) {
      const run = notion.runs.get(opId);
      if (run) run.cancelled = true;
    },

    /* Craft Connect simulé (#326) : un document lu à la fois, puis le convertisseur des exports
       Craft, comme `src-tauri/src/craft.rs`. */
    async craftImport(request, onProgress) {
      if (!connectors.find((c) => c.id === 'craft')?.enabled)
        throw new BackendError('connectorDisabled', 'craft');
      if (!craft.hasLink)
        throw new BackendError('connectorFailed', undefined, 'aucune connexion Craft');
      const run = { cancelled: false };
      craft.runs.set(request.opId, run);
      try {
        for (const [index, doc] of request.documents.entries()) {
          onProgress({ done: index, pending: request.documents.length - index, title: doc.title });
          await wait(650); // Débit de l'API : une requête toutes les 0,65 s.
          if (run.cancelled) throw new BackendError('cancelled');
        }
        onProgress({ done: request.documents.length, pending: 0, title: '' });
        const { demoCraftExport } = await import('./demoCraft');
        // Comme le cœur : un document déjà importé n'est pas réécrit, sauf réimport demandé
        // (tout est alors converti, puis comparé page par page).
        const { reimport } = request;
        const chosen = reimport
          ? request.documents
          : request.documents.filter((d) => !pages.has(craft.imported.get(d.id) ?? ''));
        // Un document déjà importé a changé dans Craft depuis (`later` de l'espace simulé).
        const again = new Set(
          chosen.filter((d) => pages.has(craft.imported.get(d.id) ?? '')).map((d) => d.id),
        );
        const converted = readNotionExport(
          demoCraftExport(
            chosen.map((d) => d.id),
            again,
          ),
          reimport ? new Set<string>() : new Set(pages.keys()),
          'craft',
        );
        const report = await writeConverted(this, converted, request.folderTitle, '✏️', reimport);
        report.skipped += request.documents.length - chosen.length;
        // Documents arrivés dans le dossier d'accueil (aucun dossier : aucun document nouveau).
        for (const doc of report.folderId ? chosen : []) {
          const page = [...pages.values()].find(
            (p) => p.parentId === report.folderId && p.title === doc.title,
          );
          if (page) craft.imported.set(doc.id, page.id);
        }
        return report;
      } finally {
        craft.runs.delete(request.opId);
      }
    },
    async craftCancel(opId) {
      const run = craft.runs.get(opId);
      if (run) run.cancelled = true;
    },

    /* Sauvegarde GoodNotes simulée : même règle que `inkoi_core::goodnotes` (`demoGoodnotes.ts`). */
    async goodnotesChoose() {
      await wait(150);
      return goodnotes.choose();
    },
    goodnotesImport(request, onProgress) {
      return goodnotes.run(this, request, onProgress);
    },
    async goodnotesCancel(opId) {
      goodnotes.cancel(opId);
    },

    /* OneNote simulé : même règle que `src-tauri/src/onenote.rs` (rien n'est écrasé). */
    async onenoteImport(request, onProgress) {
      if (!connectors.find((c) => c.id === 'onenote')?.enabled)
        throw new BackendError('connectorDisabled', 'onenote');
      if (!onenote.config.connected)
        throw new BackendError('connectorFailed', undefined, 'OneNote n’est pas connecté');
      const run = { cancelled: false };
      onenote.runs.set(request.opId, run);
      try {
        const nodes = new Map(request.nodes.map((n) => [n.id, n]));
        const report: NotionReport = {
          pages: 0,
          databases: 0,
          rows: 0,
          attachments: 0,
          skipped: 0,
          updated: 0,
          folderId: null,
          issues: [],
          issuesOmitted: 0,
        };
        const now = new Date().toISOString();
        const handled = new Set<string>();
        const add = async (
          id: string,
          parent: string | null,
          title: string,
          kind: 'folder' | 'document',
          icon: string | null,
          content: unknown,
        ) => {
          // Carnet ou groupe partagé par deux sections : écrit une fois.
          if (handled.has(id)) return;
          handled.add(id);
          if (pages.has(id)) {
            report.skipped++;
            return;
          }
          let parentId = parent && pages.has(parent) ? parent : null;
          if (!parentId) {
            report.folderId ??= (
              await this.createPage({
                parentId: null,
                title: request.folderTitle,
                icon: '📓',
                kind: 'folder',
              })
            ).id;
            parentId = report.folderId;
          }
          const siblings = [...pages.values()].filter((p) => p.parentId === parentId);
          pages.set(id, {
            id,
            schema: 1,
            parentId,
            title,
            icon,
            kind,
            content,
            cover: null,
            position: siblings.length + 1,
            createdAt: now,
            updatedAt: now,
          });
          report.pages++;
        };
        const link = (node: { id: string; title: string }) => ({
          type: 'pageLink',
          attrs: { pageId: demoOneNoteId(node.id), title: node.title },
        });
        const sections = request.sections
          .map((id) => nodes.get(id))
          .filter((n) => n?.kind === 'section');
        const total = sections.reduce(
          (sum, s) => sum + (DEMO_ONENOTE_PAGES[s!.id]?.length ?? 0),
          0,
        );
        let done = 0;
        for (const section of sections) {
          if (!section) continue;
          // Carnet et groupes d'abord : dossiers et pages parentes.
          const chain = [];
          for (
            let n = section.parentId ? nodes.get(section.parentId) : undefined;
            n;
            n = n.parentId ? nodes.get(n.parentId) : undefined
          )
            chain.unshift(n);
          for (const node of chain) {
            const children = request.nodes.filter(
              (c) =>
                c.parentId === node.id && (c.kind !== 'section' || request.sections.includes(c.id)),
            );
            await add(
              demoOneNoteId(node.id),
              node.parentId ? demoOneNoteId(node.parentId) : null,
              node.title,
              node.kind === 'notebook' ? 'folder' : 'document',
              node.kind === 'notebook' ? '📓' : '🗂️',
              node.kind === 'notebook' ? null : { type: 'doc', content: children.map(link) },
            );
          }
          const list = DEMO_ONENOTE_PAGES[section.id] ?? [];
          await add(
            demoOneNoteId(section.id),
            section.parentId ? demoOneNoteId(section.parentId) : null,
            section.title,
            'document',
            '📑',
            { type: 'doc', content: list.filter((p) => p.level === 0).map(link) },
          );
          const stack: { level: number; id: string }[] = [];
          for (const page of list) {
            await wait(250); // Débit de Graph.
            if (run.cancelled) throw new BackendError('cancelled');
            while (stack.length && stack[stack.length - 1].level >= page.level) stack.pop();
            const parent = stack.length ? stack[stack.length - 1].id : demoOneNoteId(section.id);
            stack.push({ level: page.level, id: demoOneNoteId(page.id) });
            await add(
              demoOneNoteId(page.id),
              parent,
              page.title,
              'document',
              null,
              structuredClone(page.content),
            );
            done++;
            onProgress({ done, pending: total - done, title: page.title });
          }
        }
        return report;
      } finally {
        onenote.runs.delete(request.opId);
      }
    },
    async onenoteCancel(opId) {
      const run = onenote.runs.get(opId);
      if (run) run.cancelled = true;
    },

    async linkPreview(url) {
      const host = new URL(url).hostname.replace(/^www\./, '');
      // Une vidéo d'un service connu : son type, pour la carte 16:9 et le lecteur.
      const video = /^(youtube\.com|youtu\.be|vimeo\.com|m\.youtube\.com)$/.test(host);
      return {
        url,
        title: `Aperçu de ${host}`,
        description: 'Aperçu simulé par la démo : aucune page n’est chargée.',
        siteName: host,
        kind: video ? 'video' : 'website',
      };
    },
    async recipesFetch(url) {
      // Comme le cœur : rien n'est lu sans permission.
      const allowed = settings.get(RECIPES_WEB_IMPORT_KEY) as { enabled?: boolean } | undefined;
      if (!allowed?.enabled) throw new BackendError('webImportDisabled');
      await new Promise((r) => setTimeout(r, 400));
      if (/sans-recette|no-recipe/i.test(url)) throw new BackendError('noWebRecipe');
      // Recette simulée : aucune page n'est chargée par la démo.
      return { ...DEMO_WEB_RECIPE, url };
    },
    // La démo ne télécharge rien : sa recette simulée n'a pas de photo.
    recipesSavePhoto: unavailable,
    // Composition Typst : réservée à l'application, comme l'export des livres.
    recipeBookPdf: unavailable,
    async openUrl(url) {
      window.open(url, '_blank', 'noopener');
    },
    async notify(title, body) {
      if ('Notification' in window && Notification.permission === 'granted')
        new Notification(title, { body });
    },

    /* Trousseau : la démonstration n'en a pas, rien à signaler. */
    secretsStatus: () => Promise.resolve({ unread: false, quarantine: null }),

    /* Synchronisation simulée : aucun dossier n'est lu ni écrit. */
    ...createDemoSync(demoSyncStart()),

    /*
     * Mises à jour (#72) : la démo est à jour, sauf avec `?update` dans l'adresse (captures de
     * la pastille et de la fenêtre) ; le téléchargement est simulé, rien n'est installé.
     */
    async checkUpdate() {
      await wait(300);
      return demoUpdateWanted() ? demoUpdate() : null;
    },
    async downloadUpdate(_version, onProgress) {
      const total = 48_000_000;
      for (let step = 1; step <= 10; step++) {
        await wait(120);
        onProgress((total * step) / 10, total);
      }
    },
    installUpdate: () => Promise.resolve('opened'),
  };
}

/** Paramètre d'URL de la démo (`?future`, `?journal`). */
const demoParam = (name: string) => {
  try {
    return new URLSearchParams(location.search).has(name);
  } catch {
    return false;
  }
};

/** État de départ de la synchronisation simulée (`?sync=on`, `locked`, `missing`, `locked-missing`). */
const demoSyncStart = () => {
  try {
    const start = new URLSearchParams(location.search).get('sync');
    return DEMO_SYNC_STARTS.find((known) => known === start) ?? null;
  } catch {
    return null;
  }
};

const demoUpdateWanted = () => {
  try {
    return new URLSearchParams(location.search).has('update');
  } catch {
    return false;
  }
};

/** Version simulée : la mineure suivante de la version de la démo. */
function demoUpdate() {
  const [major, minor] = __APP_VERSION__.split('.').map(Number);
  const version = `${major}.${minor + 1}.0`;
  const repository = 'https://github.com/MrBiggleux/inkoi';
  return {
    current: __APP_VERSION__,
    version,
    date: new Date().toISOString().slice(0, 10),
    // i18n-ignore (notes de la release, en français comme le CHANGELOG)
    notes: `## [${version}](${repository}/compare/v${__APP_VERSION__}...v${version}) (2026-12-29)\n\n\n### ✨ Nouveautés\n\n* **help:** aide intégrée ([#74](${repository}/issues/74)) ([bdfff64](${repository}/commit/bdfff64))\n* mises à jour automatiques\n`,
    prerelease: false,
    file: { name: `Inkoi_${version}_x64-setup.exe`, size: 48_000_000 },
    installs: true,
    pageUrl: `${repository}/releases/tag/v${version}`,
  };
}

export const demoBackend: Backend = createDemoBackend();
