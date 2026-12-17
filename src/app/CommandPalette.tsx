import {
  BookOpen,
  CalendarCheck,
  CircleHelp,
  Hash,
  Info,
  Layers,
  History,
  CornerDownRight,
  FileUp,
  House,
  LayoutTemplate,
  BookMarked,
  CaseSensitive,
  ChartColumn,
  CircleDot,
  GitPullRequest,
  SquareKanban,
  LibraryBig,
  ListTree,
  Tag,
  Tags,
  Maximize2,
  MessagesSquare,
  Moon,
  Omega,
  NotebookPen,
  ListTodo,
  Paintbrush,
  Palette,
  PanelLeft,
  PanelsTopLeft,
  PanelTop,
  Plug,
  Redo2,
  RemoveFormatting,
  Save,
  Search,
  Settings,
  Sparkles,
  SquarePlus,
  Trash2,
  Type,
  Undo2,
  Zap,
} from 'lucide-react';
import { openSpaceDialog } from '@/features/spaces/dialogs';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { RowIcon } from '@/features/database/RowIcon';
import { KIND_INFO, kindInfo } from '@/components/kinds';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { openSpecialChars } from '@/features/editor/specialChars';
import { TEXT_CASES } from '@/features/editor/textCase';
import { hasFindBar, useFindUi } from '@/features/editor/findUi';
import { paletteInfo } from '@/features/theme/palettes';
import { PRESETS } from '@/features/theme/tokens';
import { backend } from '@/lib/backend';
import { fuzzyScore } from '@/lib/fuzzy';
import { MARK_END, MARK_START, type SearchHit } from '@/lib/searchText';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import type { PageKind } from '@/lib/types';
import { useHelp } from '@/store/help';
import { openTodayLog } from '@/store/bulletJournal';
import { openToday } from '@/store/journal';
import { useLayout, type PanelId } from '@/store/layout';
import { useRecentCommands } from '@/store/recentCommands';
import { openSearchHit } from '@/store/searchTarget';
import { openManuscript } from '@/features/manuscript/open';
import { useT } from '@/i18n';
import { useThemeStore } from '@/store/theme';
import { toggleSidebar, useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { spaceName, useHasSpaces, useSpaces } from '@/store/spaces';
import type { PageSummary } from '@/lib/types';
import { focusOrigin } from '@/bestiaire/focus';
import { holdFocus, returnFocus } from './focus';
import { wantsNewTab } from './pageOpener';
import { useTabs } from '@/store/tabs';

interface Command {
  id: string;
  label: string;
  hint: string;
  icon: ReactNode;
  /** Raccourci de la même action, affiché à droite (`lib/shortcuts.ts`). */
  shortcut?: ShortcutName;
  /** Résultat dans le contenu (#5) : extrait, passages trouvés entre marqueurs. */
  snippet?: string;
  /** Page d'un autre espace que celui affiché (E1.4) : après celles de l'espace. */
  elsewhere?: boolean;
  run: () => void;
  /**
   * Même chose dans un nouvel onglet (#518), pour une page ou un passage trouvé : Ctrl / ⌘ +
   * Entrée, Ctrl / ⌘ + clic ou clic du milieu.
   */
  runInTab?: () => void;
}

/** Extrait d'un résultat : les passages trouvés en `<mark>`, sans HTML venu du contenu. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(MARK_START);
  return (
    <span className="palette-snippet">
      {parts[0]}
      {parts.slice(1).map((part, i) => {
        const [found, rest = ''] = part.split(MARK_END);
        return (
          <span key={i}>
            <mark>{found}</mark>
            {rest}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Affiche un panneau et pose le focus sur son onglet (`data-panel-tab`, kit du dock) : Tab mène
 * ensuite à son contenu. Sans cela, le focus retombait sur `<body>` à la fermeture de la palette,
 * et les onglets Insérer, Format et Infos, qui tiennent lieu de barre de mise en forme (ADR 0019
 * §2), n'étaient pas atteignables au clavier.
 */
function showPanel(panel: PanelId) {
  useLayout.getState().show(panel);
  // Après le rendu : la zone du panneau peut être repliée au moment de la commande.
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(`[data-panel-tab="${panel}"]`)?.focus(),
  );
}

/** Délai avant de chercher dans le contenu : une requête par pause de frappe. */
const SEARCH_DELAY = 150;

/** Ligne affichée : une commande, précédée du titre de sa section quand elle en ouvre une. */
interface Entry {
  command: Command;
  section?: string;
}
const KINDS: PageKind[] = [
  'document',
  'notebook',
  'database',
  'spreadsheet',
  'diagram',
  'whiteboard',
  'project',
  'dashboard',
  'portfolio',
  'book',
  'folder',
];

/**
 * Palette de commandes : seul l'état d'ouverture est suivi ici. Le contenu (liste des commandes,
 * chemins des pages) n'est monté qu'à l'ouverture : fermée, la palette ne recalcule rien quand
 * une page est enregistrée.
 *
 * Astuce React : `AnimatePresence` garde le contenu monté le temps de son animation de sortie,
 * même rendu par un composant enfant (comme `*ngIf` avec une animation `:leave` en Angular).
 */
export function CommandPalette() {
  const paletteOpen = useUiStore((s) => s.paletteOpen);
  return <AnimatePresence>{paletteOpen && <PaletteContent key="palette" />}</AnimatePresence>;
}

/** Chemin de chaque page (« Dossier / Sous-dossier »), calculé en une passe avec un cache. */
function pathHints(pages: PageSummary[], untitled: string): Map<string, string> {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const paths = new Map<string, string>();
  const pathOf = (id: string | null, depth = 0): string => {
    if (!id || depth > 64) return '';
    const known = paths.get(id);
    if (known !== undefined) return known;
    const page = byId.get(id);
    if (!page) return '';
    const parent = pathOf(page.parentId, depth + 1);
    const path = parent ? `${parent} / ${page.title || untitled}` : page.title || untitled;
    paths.set(id, path);
    return path;
  };
  const hints = new Map<string, string>();
  for (const page of pages) hints.set(page.id, pathOf(page.parentId));
  return hints;
}

function PaletteContent() {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const { open, create } = useWorkspace.getState();
  // Espaces (E1.4) : l'espace affiché d'abord, puis « dans tous les espaces », avec leur nom.
  const hasSpaces = useHasSpaces();
  const current = useSpaces((s) => s.current);
  const spaces = useSpaces((s) => s.spaces);
  const spaceLabel = useCallback(
    (id: string) => spaceName(spaces.find((s) => s.id === id)),
    [spaces],
  );
  const { setPaletteOpen, openSettings, setTemplatesOpen, setTrashOpen } = useUiStore.getState();
  const { applyPreset, toggleDark } = useThemeStore.getState();
  // Barre de mise en forme (ADR 0019 §2) : la commande dit ce qu'elle fera, afficher ou masquer.
  const formatBar = useThemeStore((s) => s.formatBar);
  // Document ouvert : ses commandes (recherche, annuler, Markdown) restent atteignables sans la
  // barre de mise en forme. L'éditeur n'est importé qu'en type : la palette ne le charge pas.
  const editor = useActiveEditor((s) => s.editor);
  // Élément qui avait le focus avant l'ouverture, pour le lui rendre à la fermeture (docs/UI.md §4).
  // Astuce React : l'état initial est calculé au premier rendu, donc avant que le champ de
  // recherche ne prenne le focus (`autoFocus`, posé à l'insertion dans la page) ; un effet le
  // lirait trop tard.
  const [origin] = useState(focusOrigin);
  const box = useRef<HTMLDivElement>(null);
  // Fermée sans passer par `close` (un raccourci ouvre les réglages, par exemple) : le champ de
  // recherche disparaît avec le focus, qui est rendu ici s'il n'est pas déjà ailleurs.
  useEffect(() => {
    return () => returnFocus(origin);
  }, [origin]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  // Résultats dans le contenu (#5), pour la requête `query` (une réponse arrivée trop tard pour
  // une autre requête est ignorée).
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] }>({
    query: '',
    hits: [],
  });
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      backend.searchPages(q, 20).then(
        (hits) => !cancelled && setFound({ query: q, hits }),
        () => !cancelled && setFound({ query: q, hits: [] }),
      );
    }, SEARCH_DELAY);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  // Astuce React : `t` (de `useT`) change d'identité quand la langue change ; comme il figure
  // dans les dépendances de `useMemo`, la liste des commandes est alors recalculée.
  const hints = useMemo(() => pathHints(pages, t('common.untitled')), [pages, t]);
  const commands = useMemo<Command[]>(
    () => [
      ...pages.map((p) => {
        const elsewhere = hasSpaces && p.spaceId !== current;
        const hint = hints.get(p.id) || kindInfo(p.kind).label;
        return {
          id: `page:${p.id}`,
          label: p.title || t('common.untitled'),
          hint: elsewhere ? `${spaceLabel(p.spaceId)} · ${hint}` : hint,
          icon: <PageIcon kind={p.kind} icon={p.icon} size={16} />,
          elsewhere,
          run: () => open(p.id),
          runInTab: () => useTabs.getState().openInNewTab(p.id),
        };
      }),
      ...KINDS.map((kind) => ({
        id: `new:${kind}`,
        label: t('shell.commandPalette.newKind', { kind: KIND_INFO[kind].label.toLowerCase() }),
        hint: t('shell.commandPalette.hints.create'),
        icon: <PageIcon kind={kind} size={16} />,
        run: () => void create(kind),
      })),
      {
        id: 'templates',
        label: t('shell.commandPalette.commands.templates'),
        hint: t('shell.commandPalette.hints.create'),
        icon: <LayoutTemplate size={16} />,
        run: () => setTemplatesOpen(true),
      },
      {
        id: 'manuscript',
        label: t('manuscript.menu'),
        hint: t('shell.commandPalette.hints.create'),
        icon: <FileUp size={16} />,
        run: () => void openManuscript(),
      },
      {
        id: 'quickNote',
        label: t('shell.commandPalette.commands.quickNote'),
        hint: t('shell.commandPalette.hints.create'),
        icon: <Zap size={16} />,
        shortcut: 'quickNote',
        run: () => void backend.quickNoteShow(),
      },
      {
        id: 'agenda',
        label: t('shell.commandPalette.commands.agenda'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <CalendarCheck size={16} />,
        run: () => showPanel('tasks'),
      },
      {
        id: 'home',
        label: t('home.title'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <House size={16} />,
        shortcut: 'home',
        run: () => useUiStore.getState().showHome(),
      },
      {
        // Journal (#110) : la page du jour, et le panneau du calendrier.
        id: 'journal',
        label: t('home.dailyPage'),
        hint: t('journal.title'),
        icon: <NotebookPen size={16} />,
        shortcut: 'journal',
        run: () => {
          useLayout.getState().show('journal');
          void openToday();
        },
      },
      {
        // Bullet journal (#114) : le log du jour, créé dans son mois s'il manque.
        id: 'bujoDaily',
        label: t('journal.bujo.dailyToday'),
        hint: t('journal.bujo.title'),
        icon: <ListTodo size={16} />,
        run: () => void openTodayLog('daily'),
      },
      {
        id: 'bujoIndex',
        label: t('journal.bujo.openIndex'),
        hint: t('journal.bujo.title'),
        icon: <ListTodo size={16} />,
        run: () => void openTodayLog('index'),
      },
      {
        // Espaces (E1.4) : choisir l'espace affiché, en créer un, les gérer.
        id: 'switchSpace',
        label: t('spaces.switch'),
        hint: t('spaces.switchHint'),
        icon: <Layers size={16} />,
        shortcut: 'switchSpace',
        run: () => openSpaceDialog('switch'),
      },
      {
        id: 'newSpace',
        label: t('spaces.newSpace'),
        hint: t('spaces.newSpaceHint'),
        icon: <Layers size={16} />,
        run: () => openSpaceDialog('create'),
      },
      {
        id: 'manageSpaces',
        label: t('spaces.manage'),
        hint: t('spaces.manageHint'),
        icon: <Layers size={16} />,
        run: () => openSpaceDialog('manage'),
      },
      {
        id: 'library',
        label: t('library.title'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <LibraryBig size={16} />,
        shortcut: 'library',
        run: () => useUiStore.getState().showLibrary(),
      },
      {
        id: 'githubIssues',
        label: t('github.issues.heading'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <CircleDot size={16} />,
        run: () => useUiStore.getState().showGitHub('issues'),
      },
      {
        id: 'githubProjects',
        label: t('github.projects.heading'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <SquareKanban size={16} />,
        run: () => useUiStore.getState().showGitHub('projects'),
      },
      {
        id: 'githubPulls',
        label: t('github.pulls.heading'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <GitPullRequest size={16} />,
        run: () => useUiStore.getState().showGitHub('pulls'),
      },
      {
        id: 'githubStats',
        label: t('github.stats.heading'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <ChartColumn size={16} />,
        run: () => useUiStore.getState().showGitHub('stats'),
      },
      {
        id: 'githubRepos',
        label: t('github.repos.heading'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <BookMarked size={16} />,
        run: () => useUiStore.getState().showGitHub('repos'),
      },
      // Seulement devant un éditeur qui a une barre où l'afficher : pas le contenu d'une ligne.
      ...(editor && hasFindBar(editor)
        ? [
            {
              // Recherche dans la page : s'ouvre au-dessus de la page, barre affichée ou non.
              id: 'findInPage',
              label: t('editor.docBar.find'),
              hint: t('shell.commandPalette.hints.page'),
              icon: <Search size={16} />,
              shortcut: 'findInPage' as const,
              run: () => useFindUi.getState().open(editor),
            },
          ]
        : []),
      ...(editor?.isEditable
        ? [
            {
              id: 'undo',
              label: t('editor.docBar.undo'),
              hint: t('shell.commandPalette.hints.page'),
              icon: <Undo2 size={16} />,
              shortcut: 'undo' as const,
              run: () => void editor.chain().focus().undo().run(),
            },
            {
              id: 'redo',
              label: t('editor.docBar.redo'),
              hint: t('shell.commandPalette.hints.page'),
              icon: <Redo2 size={16} />,
              shortcut: 'redo' as const,
              run: () => void editor.chain().focus().redo().run(),
            },
            {
              // Blocs sélectionnés (ou celui du curseur) : leur Markdown devient de la mise en forme.
              id: 'markdown',
              label: t('editor.format.markdown'),
              hint: t('shell.commandPalette.hints.page'),
              icon: <Hash size={16} />,
              run: () => {
                editor.commands.focus();
                void import('@/features/editor/markdown').then((m) => m.interpretMarkdown(editor));
              },
            },
            {
              // Caractères spéciaux : la fenêtre insère au curseur de la page.
              id: 'specialChars',
              label: t('specialChars.title'),
              hint: t('shell.commandPalette.hints.page'),
              icon: <Omega size={16} />,
              run: () => openSpecialChars(editor),
            },
            // Changer la casse de la sélection : une commande par casse.
            ...TEXT_CASES.map((mode) => ({
              id: `textCase-${mode}`,
              label: t('editor.format.textCase.command', {
                mode: t(`editor.format.textCase.${mode}`),
              }),
              hint: t('shell.commandPalette.hints.page'),
              icon: <CaseSensitive size={16} />,
              run: () => void editor.chain().focus().setTextCase(mode).run(),
            })),
            {
              id: 'clearFormatting',
              label: t('editor.format.clearFormatting'),
              hint: t('shell.commandPalette.hints.page'),
              icon: <RemoveFormatting size={16} />,
              shortcut: 'clearFormatting' as const,
              run: () => void editor.chain().focus().clearFormatting().run(),
            },
          ]
        : []),
      {
        id: 'formatBar',
        label: t(
          formatBar
            ? 'shell.commandPalette.commands.hideFormatBar'
            : 'shell.commandPalette.commands.showFormatBar',
        ),
        hint: t('shell.commandPalette.hints.display'),
        icon: <PanelTop size={16} />,
        run: () => useThemeStore.getState().setFormatBar(!formatBar),
      },
      {
        // Distinct de la commande « Apparence » des réglages : deux entrées, deux clés.
        id: 'appearancePanel',
        label: t('panels.appearance.title'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <Paintbrush size={16} />,
        run: () => showPanel('appearance'),
      },
      {
        // Panneau « Insérer » (#316) : blocs à insérer d'un clic ou à glisser dans la page.
        id: 'insertPanel',
        label: t('panels.insert.title'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <SquarePlus size={16} />,
        run: () => showPanel('insert'),
      },
      {
        // Panneau « Format » (#317) : style, alignement, décorations et cartes des blocs.
        id: 'formatPanel',
        label: t('panels.format.title'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <Type size={16} />,
        run: () => showPanel('format'),
      },
      {
        // Onglet « Infos » (ADR 0019 §2) : compteurs, sommaire, rétroliens, étiquettes, versions.
        id: 'infoPanel',
        label: t('panels.info.title'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <Info size={16} />,
        run: () => showPanel('info'),
      },
      {
        // Discussion avec l'IA (#7) : le panneau s'ouvre même sans IA, pour la configurer.
        id: 'assistantPanel',
        label: t('ai.chat.title'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <MessagesSquare size={16} />,
        run: () => showPanel('assistant'),
      },
      {
        id: 'outline',
        label: t('shell.commandPalette.commands.outline'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <ListTree size={16} />,
        run: () => showPanel('outline'),
      },
      {
        id: 'indexPanel',
        label: t('shell.commandPalette.commands.indexPanel'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <Tags size={16} />,
        run: () => showPanel('index'),
      },
      {
        id: 'backlinks',
        label: t('shell.commandPalette.commands.backlinks'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <CornerDownRight size={16} />,
        run: () => showPanel('backlinks'),
      },
      {
        id: 'versions',
        label: t('shell.commandPalette.commands.versions'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <History size={16} />,
        run: () => showPanel('versions'),
      },
      {
        id: 'saveVersion',
        label: t('shell.commandPalette.commands.saveVersion'),
        hint: t('shell.commandPalette.hints.page'),
        icon: <Save size={16} />,
        shortcut: 'saveVersion',
        run: () => {
          const pageId = useWorkspace.getState().currentId;
          if (pageId) useUiStore.getState().setDialog({ type: 'version', pageId });
        },
      },
      {
        id: 'tagsPanel',
        label: t('shell.commandPalette.commands.tagsPanel'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <Tag size={16} />,
        run: () => showPanel('tags'),
      },
      {
        id: 'focus',
        label: t('shell.commandPalette.commands.focus'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <Maximize2 size={16} />,
        shortcut: 'focus',
        run: () => useLayout.getState().setFocus(!useLayout.getState().focus),
      },
      {
        id: 'resetLayout',
        label: t('dock.reset'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <PanelsTopLeft size={16} />,
        run: () => useLayout.getState().resetLayout(),
      },
      {
        id: 'trash',
        label: t('trash.title'),
        hint: t('trash.open'),
        icon: <Trash2 size={16} />,
        run: () => setTrashOpen(true),
      },
      {
        id: 'sidebar',
        label: t('shell.commandPalette.commands.sidebar'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <PanelLeft size={16} />,
        shortcut: 'sidebar',
        run: toggleSidebar,
      },
      {
        id: 'dark',
        label: t('shell.commandPalette.commands.dark'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <Moon size={16} />,
        run: toggleDark,
      },
      {
        id: 'settings',
        label: t('shell.commandPalette.commands.settings'),
        hint: t('shell.commandPalette.hints.settings'),
        icon: <Settings size={16} />,
        shortcut: 'settings',
        run: () => openSettings(),
      },
      {
        id: 'appearance',
        label: t('shell.commandPalette.commands.appearance'),
        hint: t('shell.commandPalette.hints.settings'),
        icon: <Palette size={16} />,
        run: () => openSettings('appearance'),
      },
      {
        id: 'ai',
        label: t('shell.commandPalette.commands.ai'),
        hint: t('shell.commandPalette.hints.settings'),
        icon: <Sparkles size={16} />,
        run: () => openSettings('ai'),
      },
      {
        id: 'connectors',
        label: t('shell.commandPalette.commands.connectors'),
        hint: t('shell.commandPalette.hints.settings'),
        icon: <Plug size={16} />,
        run: () => openSettings('connectors'),
      },
      {
        id: 'help',
        label: t('shell.commandPalette.commands.help'),
        hint: t('shell.commandPalette.hints.help'),
        icon: <CircleHelp size={16} />,
        shortcut: 'help',
        run: () => useHelp.getState().show(),
      },
      {
        id: 'releases',
        label: t('shell.commandPalette.commands.releases'),
        hint: t('shell.commandPalette.hints.help'),
        icon: <BookOpen size={16} />,
        run: () => useHelp.getState().show('releases'),
      },
      ...PRESETS.map((preset) => ({
        id: `theme:${preset.id}`,
        label: t('shell.commandPalette.commands.theme', { name: preset.name }),
        hint: t('shell.commandPalette.hints.appearance'),
        icon: (
          // Pastille aux couleurs de la palette (styles/themes.css), comme dans les réglages.
          <span
            className="theme-dot"
            data-palette={preset.palette}
            data-kind={paletteInfo(preset.palette).kind}
          />
        ),
        run: () => applyPreset(preset),
      })),
    ],
    [
      pages,
      hints,
      hasSpaces,
      current,
      spaceLabel,
      open,
      create,
      openSettings,
      applyPreset,
      toggleDark,
      setTemplatesOpen,
      setTrashOpen,
      formatBar,
      editor,
      t,
    ],
  );

  const recent = useRecentCommands((s) => s.ids);
  useEffect(() => {
    void useRecentCommands.getState().load();
  }, []);

  // Sans requête : les commandes récentes d'abord, puis toutes les autres. Avec une requête :
  // score flou (lettres dans l'ordre, débuts de mot), les meilleures en tête.
  const entries = useMemo<Entry[]>(() => {
    if (query.trim()) {
      const matched = commands
        .map((command) => ({
          command,
          score: fuzzyScore(query, `${command.label} ${command.hint}`),
        }))
        .filter((r) => r.score >= 0)
        // L'espace affiché d'abord (E1.4), puis les autres ; la pertinence dans chaque groupe.
        .sort(
          (a, b) =>
            Number(!!a.command.elsewhere) - Number(!!b.command.elsewhere) || b.score - a.score,
        )
        .slice(0, 60)
        .map(({ command }, i, list) => ({
          command,
          section:
            command.elsewhere && !list[i - 1]?.command.elsewhere
              ? t('spaces.search.everywhere')
              : undefined,
        }));
      // Dans le contenu : les passages trouvés hors des titres (déjà cherchés ci-dessus).
      const hits = found.query === query.trim() ? found.hits : [];
      const inContent = hits.flatMap((hit) => {
        const page = pages.find((p) => p.id === hit.pageId);
        if (!page || !hit.block) return [];
        const elsewhere = hasSpaces && hit.spaceId !== current;
        // Ligne d'une base (ADR 0021) : le résultat porte son titre et son icône, comme une page,
        // et sa base en précision. Une ligne sans icône garde celle de sa base.
        const base = page.title || t('common.untitled');
        const place = [hit.row && base, elsewhere && spaceLabel(hit.spaceId)].filter(Boolean);
        return [
          {
            id: `hit:${hit.pageId}:${hit.block}`,
            label: hit.row ? hit.row.title || t('common.untitled') : base,
            hint: place.join(' · '),
            icon: hit.row?.icon ? (
              <RowIcon icon={hit.row.icon} size={16} />
            ) : (
              <PageIcon kind={page.kind} icon={page.icon} size={16} />
            ),
            snippet: hit.snippet,
            elsewhere,
            run: () => openSearchHit(hit),
            runInTab: () => openSearchHit(hit, true),
          },
        ];
      });
      // Tri stable : l'ordre de pertinence du cœur est gardé dans chaque groupe.
      inContent.sort((a, b) => Number(a.elsewhere) - Number(b.elsewhere));
      return [
        ...matched,
        ...inContent.map((command, i) => ({
          command,
          section:
            i === 0
              ? command.elsewhere
                ? t('spaces.search.inContentEverywhere')
                : t('shell.commandPalette.inContent')
              : command.elsewhere && !inContent[i - 1].elsewhere
                ? t('spaces.search.inContentEverywhere')
                : undefined,
        })),
      ];
    }
    const byId = new Map(commands.map((c) => [c.id, c]));
    const recents = recent.flatMap((id) => byId.get(id) ?? []);
    const rest = commands.filter((c) => !recent.includes(c.id)).slice(0, 60);
    return [
      ...recents.map((command, i) => ({
        command,
        section: i === 0 ? t('shell.commandPalette.recent') : undefined,
      })),
      ...rest.map((command, i) => ({
        command,
        section: i === 0 && recents.length ? t('shell.commandPalette.all') : undefined,
      })),
    ];
  }, [commands, query, recent, t, found, pages, hasSpaces, current, spaceLabel]);
  const results = entries.map((e) => e.command);

  const close = () => {
    setPaletteOpen(false);
    setQuery('');
    setSelected(0);
  };

  /** Échap, clic sur le fond : la palette se ferme et le focus revient d'où il venait. */
  const dismiss = () => {
    close();
    holdFocus(origin, box.current);
  };

  const execute = (command: Command | undefined, newTab = false) => {
    if (!command) return;
    close();
    // Un passage trouvé n'est pas une commande à proposer de nouveau.
    if (!command.snippet) useRecentCommands.getState().use(command.id);
    // Une commande qui n'ouvre pas de page n'a pas d'onglet : elle s'exécute comme d'habitude.
    (newTab && command.runInTab ? command.runInTab : command.run)();
    // Tout de suite, sans attendre la fin de l'animation de sortie : une fenêtre ouverte par la
    // commande retient alors le bon élément à qui rendre le focus, et non le champ de recherche
    // sur le point de disparaître. Une commande qui pose le focus elle-même (panneau, fenêtre,
    // titre d'une page neuve) garde la main.
    holdFocus(origin, box.current);
  };

  return (
    <motion.div
      className="overlay top"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(e) => {
        // Sans cela, le navigateur retire le focus après le clic sur le fond (rien à y cibler).
        e.preventDefault();
        dismiss();
      }}
    >
      <motion.div
        ref={box}
        className="palette"
        role="dialog"
        aria-label={t('shell.commandPalette.label')}
        initial={{ opacity: 0, y: -12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -12, scale: 0.98 }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <Search size={17} />
          <input
            autoFocus
            value={query}
            placeholder={t('shell.commandPalette.placeholder')}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') dismiss();
              else if (e.key === 'ArrowDown')
                setSelected((i) => Math.min(i + 1, results.length - 1));
              else if (e.key === 'ArrowUp') setSelected((i) => Math.max(i - 1, 0));
              else if (e.key === 'Enter') execute(results[selected], e.ctrlKey || e.metaKey);
              else return;
              e.preventDefault();
            }}
          />
          <kbd className="kbd">{t('shell.commandPalette.escape')}</kbd>
        </div>
        <ul>
          {entries.map(({ command, section }, index) => (
            <li key={command.id}>
              {section && <p className="palette-section">{section}</p>}
              <button
                className={`${index === selected ? 'selected' : ''}${command.snippet ? ' palette-hit' : ''}`}
                onMouseEnter={() => setSelected(index)}
                onClick={(e) => execute(command, wantsNewTab(e))}
                // Clic du milieu : nouvel onglet, sans défilement automatique ni collage.
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onMouseUp={(e) => e.button === 1 && e.preventDefault()}
                onAuxClick={(e) => {
                  // Une commande qui n'ouvre pas de page (un thème) n'a pas d'onglet : le clic
                  // du milieu n'y fait rien, comme avant.
                  if (e.button !== 1 || !command.runInTab) return;
                  e.preventDefault();
                  execute(command, true);
                }}
              >
                <span className="palette-icon">{command.icon}</span>
                {command.snippet ? (
                  <span className="palette-hit-body">
                    <span className="palette-label">{command.label}</span>
                    <Snippet text={command.snippet} />
                  </span>
                ) : (
                  <span className="palette-label">{command.label}</span>
                )}
                <small>{command.hint}</small>
                {command.shortcut && <kbd className="kbd">{shortcutText(command.shortcut, t)}</kbd>}
              </button>
            </li>
          ))}
          {results.length === 0 && (
            <li className="palette-empty">{t('shell.commandPalette.noResults')}</li>
          )}
        </ul>
      </motion.div>
    </motion.div>
  );
}
