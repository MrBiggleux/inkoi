import {
  CalendarCheck,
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
import { useMemo, useState, type ReactNode } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { KIND_INFO } from '@/components/kinds';
import { paletteInfo } from '@/features/theme/palettes';
import { PRESETS } from '@/features/theme/tokens';
import type { PageKind } from '@/lib/types';
import { useT } from '@/i18n';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';
import { ancestorsOf, useWorkspace } from '@/store/workspace';

interface Command {
  id: string;
  label: string;
  hint: string;
  icon: ReactNode;
  run: () => void;
}

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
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
  const {
    paletteOpen,
    setPaletteOpen,
    toggleSidebar,
    openSettings,
    showPanel,
    setTemplatesOpen,
    setTrashOpen,
  } = useUiStore();
  const t = useT();
  const { pages, open, create } = useWorkspace();
  const { applyPreset, toggleDark } = useThemeStore();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);

  const commands = useMemo<Command[]>(
    () => [
      ...pages.map((p) => ({
        id: `page:${p.id}`,
        label: p.title || 'Sans titre',
        hint:
          ancestorsOf(pages, p.id)
            .slice(0, -1)
            .map((a) => a.title || 'Sans titre')
            .join(' / ') || KIND_INFO[p.kind].label,
        icon: <PageIcon kind={p.kind} icon={p.icon} size={16} />,
        run: () => open(p.id),
      })),
      ...KINDS.map((kind) => ({
        id: `new:${kind}`,
        label: `Nouveau : ${KIND_INFO[kind].label.toLowerCase()}`,
        hint: 'Créer',
        icon: <PageIcon kind={kind} size={16} />,
        run: () => void create(kind),
      })),
      {
        id: 'templates',
        label: 'Parcourir les modèles',
        hint: 'Créer',
        icon: <LayoutTemplate size={16} />,
        run: () => setTemplatesOpen(true),
      },
      {
        id: 'agenda',
        label: 'Tâches et rappels',
        hint: 'Panneau',
        icon: <CalendarCheck size={16} />,
        run: () => showPanel('agenda'),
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
        label: 'Afficher / masquer la barre latérale',
        hint: 'Affichage',
        icon: <PanelLeft size={16} />,
        run: toggleSidebar,
      },
      {
        id: 'dark',
        label: 'Basculer clair / sombre',
        hint: 'Affichage',
        icon: <Moon size={16} />,
        run: toggleDark,
      },
      {
        id: 'settings',
        label: 'Ouvrir les réglages',
        hint: 'Réglages',
        icon: <Settings size={16} />,
        run: () => openSettings(),
      },
      {
        id: 'appearance',
        label: "Personnaliser l'apparence",
        hint: 'Réglages',
        icon: <Palette size={16} />,
        run: () => openSettings('appearance'),
      },
      {
        id: 'ai',
        label: "Configurer l'IA",
        hint: 'Réglages',
        icon: <Sparkles size={16} />,
        run: () => openSettings('ai'),
      },
      {
        id: 'connectors',
        label: 'Connecteurs',
        hint: 'Réglages',
        icon: <Plug size={16} />,
        run: () => openSettings('connectors'),
      },
      ...PRESETS.map((preset) => ({
        id: `theme:${preset.id}`,
        label: `Thème : ${preset.name}`,
        hint: 'Apparence',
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
      open,
      create,
      toggleSidebar,
      openSettings,
      applyPreset,
      toggleDark,
      showPanel,
      setTemplatesOpen,
      setTrashOpen,
      t,
    ],
  );

  const results = useMemo(() => {
    const q = normalize(query.trim());
    return q ? commands.filter((c) => normalize(`${c.label} ${c.hint}`).includes(q)) : commands;
  }, [commands, query]);

  const close = () => {
    setPaletteOpen(false);
    setQuery('');
    setSelected(0);
  };

  const execute = (command: Command | undefined) => {
    if (!command) return;
    close();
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
            aria-label="Palette de commandes"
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
                placeholder="Rechercher une page ou une commande…"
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
              <kbd className="kbd">Échap</kbd>
            </div>
            <ul>
              {results.slice(0, 60).map((command, index) => (
                <li key={command.id}>
                  <button
                    className={index === selected ? 'selected' : ''}
                    onMouseEnter={() => setSelected(index)}
                    onClick={() => execute(command)}
                  >
                    <span className="palette-icon">{command.icon}</span>
                    <span className="palette-label">{command.label}</span>
                    <small>{command.hint}</small>
                  </button>
                </li>
              ))}
              {results.length === 0 && <li className="palette-empty">Aucun résultat</li>}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
