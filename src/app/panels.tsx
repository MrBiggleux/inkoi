import {
  CalendarCheck,
  CornerDownRight,
  Files,
  History,
  Info,
  NotebookPen,
  ListTree,
  MessagesSquare,
  Palette,
  SquarePlus,
  Tag,
  Tags,
  Type,
} from 'lucide-react';
import { Suspense, useMemo } from 'react';
import type { DockContextValue, DockPanel } from '@/bestiaire/dockContext';
import type { LayoutStore } from '@/bestiaire/dockLayout';
import { AppearancePanel } from '@/features/appearance/AppearancePanel';
import { ChatPanel } from '@/features/ai/ChatPanel';
import { BacklinksPanel } from '@/features/panels/BacklinksPanel';
import { InfoPanel } from '@/features/panels/InfoPanel';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { useAgenda } from '@/store/agenda';
import { DEFAULT_SIZES, useLayout, type PanelId } from '@/store/layout';
import { AgendaPanel } from './AgendaPanel';
import { focusPage } from './focus';
import { PagesPanel } from './PagesPanel';
import {
  FormatPanel,
  IndexPanel,
  InsertPanel,
  JournalPanel,
  OutlinePanel,
  TagsPanel,
  VersionsPanel,
} from './lazyPanels';

/**
 * Registre des panneaux d'Inkoi et textes du dock (#82). Astuce React : `useMemo` garde le même
 * objet tant que la langue et la pastille ne changent pas ; les composants du dock, qui le
 * lisent par contexte, ne se redessinent pas pour rien.
 */
export function useDockValue(): DockContextValue {
  const t = useT();
  const urgent = useAgenda((s) => s.urgentCount);
  return useMemo(() => {
    const panels: Record<PanelId, DockPanel> = {
      pages: { title: t('panels.pages.title'), icon: Files, render: () => <PagesPanel /> },
      tasks: {
        title: t('panels.tasks.title'),
        icon: CalendarCheck,
        render: () => <AgendaPanel />,
        badge: urgent,
      },
      journal: {
        title: t('journal.title'),
        icon: NotebookPen,
        render: () => (
          <Suspense fallback={null}>
            <JournalPanel />
          </Suspense>
        ),
      },
      tags: {
        title: t('tags.panel.title'),
        icon: Tag,
        render: () => (
          <Suspense fallback={null}>
            <TagsPanel />
          </Suspense>
        ),
      },
      outline: {
        title: t('panels.outline.title'),
        icon: ListTree,
        render: () => (
          <Suspense fallback={null}>
            <OutlinePanel />
          </Suspense>
        ),
      },
      index: {
        title: t('panels.index.title'),
        icon: Tags,
        render: () => (
          <Suspense fallback={null}>
            <IndexPanel />
          </Suspense>
        ),
      },
      backlinks: {
        title: t('panels.backlinks.title'),
        icon: CornerDownRight,
        render: () => <BacklinksPanel />,
      },
      versions: {
        title: t('versions.panel.title'),
        icon: History,
        render: () => (
          <Suspense fallback={null}>
            <VersionsPanel />
          </Suspense>
        ),
      },
      appearance: {
        title: t('panels.appearance.title'),
        icon: Palette,
        render: () => <AppearancePanel />,
      },
      insert: {
        title: t('panels.insert.title'),
        icon: SquarePlus,
        render: () => (
          <Suspense fallback={null}>
            <InsertPanel />
          </Suspense>
        ),
      },
      format: {
        title: t('panels.format.title'),
        icon: Type,
        render: () => (
          <Suspense fallback={null}>
            <FormatPanel />
          </Suspense>
        ),
      },
      // Infos (ADR 0019 §2) : compteurs, sommaire, rétroliens, étiquettes et versions en sections,
      // chacune chargée quand on la déplie.
      info: { title: t('panels.info.title'), icon: Info, render: () => <InfoPanel /> },
      assistant: {
        title: t('panels.assistant.title'),
        icon: MessagesSquare,
        render: () => <ChatPanel />,
      },
    };
    return {
      // Le kit voit des identifiants quelconques ; le store d'Inkoi n'accepte que les siens.
      store: useLayout as unknown as LayoutStore,
      panels,
      defaultSizes: DEFAULT_SIZES,
      // Zone refermée avec le focus : il va au texte du document, sinon à la surface de contenu.
      focusPage,
      labels: {
        panels: t('dock.panels'),
        menu: t('dock.menu'),
        close: t('dock.close'),
        collapse: t('dock.collapse'),
        closeGroup: t('dock.closeGroup'),
        tabHint: t('dock.tabHint', { keys: shortcutText('pageMenu', t) }),
        dock: {
          left: t('dock.dockLeft'),
          right: t('dock.dockRight'),
          bottom: t('dock.dockBottom'),
          footer: t('dock.dockFooter'),
        },
        splitBeside: t('dock.splitBeside'),
        splitStacked: t('dock.splitStacked'),
        reset: t('dock.reset'),
        dropTab: t('dock.dropTab'),
        dropLeft: t('dock.dropLeft'),
        dropRight: t('dock.dropRight'),
        dropAbove: t('dock.dropAbove'),
        dropBelow: t('dock.dropBelow'),
        dockHere: t('dock.dockHere'),
        resizeZone: t('dock.resizeZone'),
        resizeGroups: t('dock.resizeGroups'),
        closeDrawer: t('dock.closeDrawer'),
      },
    };
  }, [t, urgent]);
}
