import {
  BookOpen,
  CalendarCheck,
  CircleHelp,
  CornerDownRight,
  House,
  Paintbrush,
  LibraryBig,
  ListTree,
  Maximize2,
  PanelsTopLeft,
  LayoutTemplate,
  Moon,
  PanelLeft,
  Palette,
  Plug,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { KIND_INFO, kindInfo } from '@/components/kinds';
import { paletteInfo } from '@/features/theme/palettes';
import { PRESETS } from '@/features/theme/tokens';
import { fuzzyScore } from '@/lib/fuzzy';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import type { PageKind } from '@/lib/types';
import { useHelp } from '@/store/help';
import { useLayout } from '@/store/layout';
import { useRecentCommands } from '@/store/recentCommands';
import { useT } from '@/i18n';
import { useThemeStore } from '@/store/theme';
import { toggleSidebar, useUiStore } from '@/store/ui';
import { ancestorsOf, useWorkspace } from '@/store/workspace';

interface Command {
  id: string;
  label: string;
  hint: string;
  icon: ReactNode;
  /** Raccourci de la même action, affiché à droite (`lib/shortcuts.ts`). */
  shortcut?: ShortcutName;
  run: () => void;
}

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
  'portfolio',
  'folder',
];

export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, openSettings, setTemplatesOpen, setTrashOpen } =
    useUiStore();
  const t = useT();
  const { pages, open, create } = useWorkspace();
  const { applyPreset, toggleDark } = useThemeStore();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);

  // Astuce React : `t` (de `useT`) change d'identité quand la langue change ; comme il figure
  // dans les dépendances de `useMemo`, la liste des commandes est alors recalculée.
  const commands = useMemo<Command[]>(
    () => [
      ...pages.map((p) => ({
        id: `page:${p.id}`,
        label: p.title || t('common.untitled'),
        hint:
          ancestorsOf(pages, p.id)
            .slice(0, -1)
            .map((a) => a.title || t('common.untitled'))
            .join(' / ') || kindInfo(p.kind).label,
        icon: <PageIcon kind={p.kind} icon={p.icon} size={16} />,
        run: () => open(p.id),
      })),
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
        id: 'agenda',
        label: t('shell.commandPalette.commands.agenda'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <CalendarCheck size={16} />,
        run: () => useLayout.getState().show('tasks'),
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
        id: 'library',
        label: t('library.title'),
        hint: t('shell.commandPalette.hints.display'),
        icon: <LibraryBig size={16} />,
        shortcut: 'library',
        run: () => useUiStore.getState().showLibrary(),
      },
      {
        // Distinct de la commande « Apparence » des réglages : deux entrées, deux clés.
        id: 'appearancePanel',
        label: t('panels.appearance.title'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <Paintbrush size={16} />,
        run: () => useLayout.getState().show('appearance'),
      },
      {
        id: 'outline',
        label: t('shell.commandPalette.commands.outline'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <ListTree size={16} />,
        run: () => useLayout.getState().show('outline'),
      },
      {
        id: 'backlinks',
        label: t('shell.commandPalette.commands.backlinks'),
        hint: t('shell.commandPalette.hints.panel'),
        icon: <CornerDownRight size={16} />,
        run: () => useLayout.getState().show('backlinks'),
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
    [pages, open, create, openSettings, applyPreset, toggleDark, setTemplatesOpen, setTrashOpen, t],
  );

  const recent = useRecentCommands((s) => s.ids);
  useEffect(() => {
    if (paletteOpen) void useRecentCommands.getState().load();
  }, [paletteOpen]);

  // Sans requête : les commandes récentes d'abord, puis toutes les autres. Avec une requête :
  // score flou (lettres dans l'ordre, débuts de mot), les meilleures en tête.
  const entries = useMemo<Entry[]>(() => {
    if (query.trim()) {
      return commands
        .map((command) => ({
          command,
          score: fuzzyScore(query, `${command.label} ${command.hint}`),
        }))
        .filter((r) => r.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 60)
        .map(({ command }) => ({ command }));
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
  }, [commands, query, recent, t]);
  const results = entries.map((e) => e.command);

  const close = () => {
    setPaletteOpen(false);
    setQuery('');
    setSelected(0);
  };

  const execute = (command: Command | undefined) => {
    if (!command) return;
    close();
    useRecentCommands.getState().use(command.id);
    command.run();
  };

  return (
    <AnimatePresence>
      {paletteOpen && (
        <motion.div
          className="overlay top"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={close}
        >
          <motion.div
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
                  if (e.key === 'Escape') close();
                  else if (e.key === 'ArrowDown')
                    setSelected((i) => Math.min(i + 1, results.length - 1));
                  else if (e.key === 'ArrowUp') setSelected((i) => Math.max(i - 1, 0));
                  else if (e.key === 'Enter') execute(results[selected]);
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
                    className={index === selected ? 'selected' : ''}
                    onMouseEnter={() => setSelected(index)}
                    onClick={() => execute(command)}
                  >
                    <span className="palette-icon">{command.icon}</span>
                    <span className="palette-label">{command.label}</span>
                    <small>{command.hint}</small>
                    {command.shortcut && (
                      <kbd className="kbd">{shortcutText(command.shortcut, t)}</kbd>
                    )}
                  </button>
                </li>
              ))}
              {results.length === 0 && (
                <li className="palette-empty">{t('shell.commandPalette.noResults')}</li>
              )}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
