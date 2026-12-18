import { Minimize2 } from 'lucide-react';
import { ToolbarSlot } from '@/features/editor/toolbarSlot';
import { MotionConfig, MotionGlobalConfig, useReducedMotion } from 'motion/react';
import { Suspense, lazy, useEffect, useState } from 'react';
import { ConfirmHost } from '@/bestiaire/ConfirmHost';
import { KitLabels } from '@/bestiaire/kitLabels';
import { ContextMenu } from '@/bestiaire/Menu';
import { Toasts } from '@/components/Toasts';
import { DockLayout } from '@/bestiaire/Dock';
import { DockProvider, NARROW } from '@/bestiaire/dockContext';
import { stepUiScale } from '@/features/theme/tokens';
import { useSystemContrast } from '@/features/theme/useSystemContrast';
import { useShortcut } from '@/lib/hooks';
import { shortcutText } from '@/lib/shortcuts';
import { useDecor } from '@/store/decor';
import { startBookFlights, useFlight } from '@/store/flight';
import { showHomeAtStartup, useHome } from '@/store/home';
import { openToday } from '@/store/journal';
import { useJournalLock } from '@/store/journalLock';
import { installJournalAiGuard } from '@/features/journal/aiGuard';
import { useJournalAutoLock } from '@/features/journal/useAutoLock';
import { keepOneDrawer, keepRoomForPage, seedLayout, TIGHT_WIDTH, useLayout } from '@/store/layout';
import { startInterfaceSounds, useSounds } from '@/store/sounds';
import { greetAfterUpdate, useHelp } from '@/store/help';
import { inviteToAi } from '@/features/ai/aiInvite';
import { startUpdateChecks, useUpdates } from '@/store/updates';
import { useConfluence } from '@/lib/confluence';
import { useJira } from '@/lib/jira';
import { warnAboutKeychain } from '@/lib/keychainNotice';
import { useT } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { backend } from '@/lib/backend';
import { prepareToQuit } from './beforeQuit';
import { useAi } from '@/store/ai';
import { startReminderLoop, useAgenda } from '@/store/agenda';
import { startConfluenceWatch } from '@/store/confluenceWatch';
import { startGoogleCalendarWatch } from '@/store/googleCalendarWatch';
import { startJiraWatch } from '@/store/jiraWatch';
import { startGitHubOutbox } from '@/lib/github';
import { startSyncLoop } from '@/store/sync';
import { applyTheme, useThemeStore } from '@/store/theme';
import { isNarrowScreen, toggleSidebar, useUiStore } from '@/store/ui';
import { useBoardConversion } from '@/store/boardConversion';
import { useWorkspace } from '@/store/workspace';
import { CommandPalette } from './CommandPalette';
import { MoveDialog } from './MoveDialog';
import { QuickNoteHost } from './QuickNoteHost';
import { resumeAutoTranscription } from '@/features/voice/autoTranscribe';
import { RecoveryHost } from '@/features/voice/RecoveryHost';
import { TrashDialog } from './TrashDialog';
import { SpaceDialogs } from '@/features/spaces/SpaceDialogs';
import { SmartFolderDialog } from '@/features/smartFolders/SmartFolderDialog';
import { AppShell } from './AppShell';
import { useDockValue } from './panels';
import { PageView } from './PageView';
import { useTabShortcuts } from './tabActions';
import { useTabs } from '@/store/tabs';
import { useManuscript } from '@/store/manuscript';
import { TitleBar } from './TitleBar';
import { DefinitionPopover } from '@/features/ai/DefinitionPopover';
import { MoveTextDialog } from '@/features/editor/MoveTextDialog';
import { BookReviewBar } from '@/features/book/BookReviewBar';
import { useBookReader } from '@/store/bookReader';
import { useKitchen } from '@/features/recipes/kitchen';

const TemplateBrowser = lazy(() =>
  import('@/features/templates/TemplateBrowser').then((m) => ({ default: m.TemplateBrowser })),
);
// Manuscrit Word (L1.11) : chargée seulement quand un manuscrit est ouvert.
const ManuscriptImportDialog = lazy(() =>
  import('@/features/manuscript/ManuscriptImportDialog').then((m) => ({
    default: m.ManuscriptImportDialog,
  })),
);
// Mode lecture d'un livre : chargé à sa première ouverture (il tire l'export HTML, KaTeX…).
const BookReader = lazy(() =>
  import('@/features/book/BookReader').then((m) => ({ default: m.BookReader })),
);
const ExportDialog = lazy(() =>
  import('@/features/export/ExportDialog').then((m) => ({ default: m.ExportDialog })),
);
// Cuisine (D7.6) : mode « en cuisine » et liste de courses, chargés à leur première ouverture.
const CookingMode = lazy(() =>
  import('@/features/recipes/CookingMode').then((m) => ({ default: m.CookingMode })),
);
const ShoppingListDialog = lazy(() =>
  import('@/features/recipes/ShoppingListDialog').then((m) => ({
    default: m.ShoppingListDialog,
  })),
);
// Compte rendu de « Convertir en tableau blanc » (ADR 0023 § 5) : chargé à la première conversion.
const BoardConvertDialog = lazy(() =>
  import('@/features/whiteboard/BoardConvertDialog').then((m) => ({
    default: m.BoardConvertDialog,
  })),
);
// Aide intégrée (#74) : chargée à la première ouverture (F1, bouton, palette, nouveautés).
const HelpDialog = lazy(() => import('@/features/help/HelpDialog'));
// Éditeur de couverture d'un carnet (#85).
const CoverEditor = lazy(() => import('@/features/library/CoverEditor'));
// Bibliothèque (#84) : chargée à sa première ouverture.
const Library = lazy(() => import('@/features/library/Library'));
const Home = lazy(() => import('@/features/home/Home'));
const GitHubIssues = lazy(() => import('@/features/github/GitHubIssues'));
const GitHubProjects = lazy(() => import('@/features/github/GitHubProjects'));
const GitHubRepos = lazy(() => import('@/features/github/GitHubRepos'));
const GitHubPulls = lazy(() => import('@/features/github/GitHubPulls'));
const GitHubStats = lazy(() => import('@/features/github/GitHubStats'));
const BookFlight = lazy(() => import('@/features/library/BookFlight'));
const DecorPicker = lazy(() => import('@/features/decor/DecorPicker'));
// Réglages : chargés à leur première ouverture (connecteurs, IA, synchronisation… pèsent lourd).
const SettingsDialog = lazy(() =>
  import('@/features/settings/SettingsDialog').then((m) => ({ default: m.SettingsDialog })),
);
// Mise à jour disponible (#72) : chargée à la première ouverture de sa fenêtre.
// Versions (V1.3) : enregistrer ou nommer une version.
const VersionDialog = lazy(() =>
  import('@/features/versions/VersionDialog').then((m) => ({ default: m.VersionDialog })),
);
const UpdateDialog = lazy(() => import('@/features/updates/UpdateDialog'));
const SaveTemplateDialog = lazy(() =>
  import('@/features/templates/SaveTemplateDialog').then((m) => ({
    default: m.SaveTemplateDialog,
  })),
);

export function App() {
  const t = useT();
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  // Déjà lancée avant le premier rendu (`firstPaint.ts`) : attendue ici, pas relue.
  const loadTheme = useThemeStore((s) => s.loadOnce);
  const syncWithSystem = useThemeStore((s) => s.syncWithSystem);
  const loadWorkspace = useWorkspace((s) => s.load);
  // Prêt quand l'espace de travail et le réglage de l'accueil sont lus : pas de page affichée
  // un instant avant l'accueil.
  const workspaceLoaded = useWorkspace((s) => s.loaded);
  const homeLoaded = useHome((s) => s.loaded);
  const loaded = workspaceLoaded && homeLoaded;
  const templatesOpen = useUiStore((s) => s.templatesOpen);
  const view = useUiStore((s) => s.view);
  const githubTab = useUiStore((s) => s.githubTab);
  const dialog = useUiStore((s) => s.dialog);
  const { setPaletteOpen, openSettings } = useUiStore.getState();
  const dock = useDockValue();
  const focus = useLayout((s) => s.focus);
  // Journal verrouillable (#111) : au verrouillage, toute l'application est remontée (nouvelle
  // `key`) pour que rien d'une entrée ne reste dans l'état React (ADR 0012).
  const journalGeneration = useJournalLock((s) => s.generation);
  useJournalAutoLock();

  // Langue de l'interface (réglage `ui.language`, sinon celle du système) ; `lang` de la page
  // pour les lecteurs d'écran, la césure et le correcteur orthographique.
  const language = useLanguageStore((s) => s.language);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // Quitter sans rien perdre : le cœur attend que la page ait envoyé ce qui attendait.
  useEffect(() => {
    return backend.onBeforeQuit(prepareToQuit);
  }, []);

  useEffect(() => {
    void useJournalLock.getState().load();
    installJournalAiGuard();
    void useLanguageStore.getState().load();
    let stopped = false;
    let stopRoom: (() => void) | undefined;
    // Lecture des réglages du thème ; en échec, une action la relance (`untilLoaded`).
    loadTheme().catch(() => {});
    // Première disposition des panneaux d'après la barre latérale du thème (avant #82), à la
    // première lecture réussie, même relancée plus tard.
    const stopWaiting = useThemeStore.getState().whenLoaded(() => {
      if (stopped) return;
      const { sidebarSide, sidebarWidth } = useThemeStore.getState().theme.layout;
      seedLayout(sidebarSide, sidebarWidth);
      // Moins de 1 100 px : le panneau de droite, ouvert par défaut (ADR 0019 §2), se replie tant
      // que la place manque, et revient avec elle. Écran étroit : la page d'abord, les panneaux
      // s'ouvrent en tiroirs à la demande, au lancement comme quand la fenêtre rétrécit. Après
      // `seedLayout` (un repli marque la disposition comme enregistrée).
      stopRoom = keepRoomForPage(
        window.matchMedia(`(max-width: ${TIGHT_WIDTH - 1}px)`),
        window.matchMedia(NARROW),
      );
    });
    void loadWorkspace().then(() => {
      void useAgenda.getState().loadAll();
      // Onglets enregistrés (#292), une fois les pages connues.
      void useTabs.getState().load();
    });
    // Notes vocales dont la transcription a été coupée par la fermeture : reprises une fois
    // l'espace de travail lu, ou en échec.
    void loadWorkspace()
      .catch(() => undefined)
      .then(resumeAutoTranscription);
    // Accueil (#88) : affiché au démarrage si le réglage le demande, avant le premier rendu.
    void showHomeAtStartup();
    // Trousseau refusé ou élément des secrets en quarantaine : dit au lancement.
    void warnAboutKeychain();
    // Connecteur Jira : l'éditeur reconnaît alors les références collées.
    void useJira.getState().load();
    // Connecteur Confluence : cartes des adresses de pages collées, blocs « / ».
    void useConfluence.getState().load();
    // IA : désactivée par défaut, rien n'en est affiché tant qu'aucun fournisseur n'est choisi.
    void useAi.getState().load();
    const stopReminders = startReminderLoop();
    // Sons discrets (#83) : désactivés par défaut.
    void useSounds.getState().load();
    const stopSounds = startInterfaceSounds();
    // Écran étroit : un seul tiroir de panneaux ouvert à la fois.
    const stopDrawers = keepOneDrawer(isNarrowScreen);
    // Mises à jour (#72) : peu après le lancement, puis toutes les 6 heures (réglable).
    const stopUpdates = startUpdateChecks();
    // Ouverture d'un carnet (#87) : la couverture vole jusqu'à la page, et retour.
    const stopFlights = startBookFlights();
    // Suivi Jira : nouvelles assignations et mentions, interrogation espacée.
    const stopJiraWatch = startJiraWatch();
    // Suivi Confluence : modifications des pages suivies, interrogation espacée.
    const stopConfluenceWatch = startConfluenceWatch();
    // Google Agenda : synchronisation espacée du cache local des évènements.
    const stopGoogleWatch = startGoogleCalendarWatch();
    // GitHub (C3.2) : modifications faites hors ligne, rejouées au retour du réseau.
    const stopGitHubOutbox = startGitHubOutbox();
    // Synchronisation automatique, une fois l'espace de travail chargé.
    let stopSync: (() => void) | undefined;
    void loadWorkspace().then(() => {
      if (!stopped) stopSync = startSyncLoop();
    });
    return () => {
      stopped = true;
      stopWaiting();
      stopReminders();
      stopSounds();
      stopDrawers();
      stopRoom?.();
      stopUpdates();
      stopFlights();
      stopJiraWatch();
      stopConfluenceWatch();
      stopGoogleWatch();
      stopGitHubOutbox();
      stopSync?.();
    };
  }, [loadTheme, loadWorkspace]);

  const { high, forced } = useSystemContrast();
  useEffect(() => {
    applyTheme(theme, { high, forced });
  }, [theme, high, forced]);

  // Bascule clair / sombre quand le système change (si le suivi est activé).
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => syncWithSystem(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [syncWithSystem]);

  useShortcut('palette', () => setPaletteOpen(true));
  useShortcut('sidebar', toggleSidebar);
  useShortcut('library', () => useUiStore.getState().showLibrary());
  useShortcut('home', () => useUiStore.getState().showHome());
  useShortcut('journal', () => void openToday());
  useShortcut('focus', () => {
    const { focus: on, setFocus } = useLayout.getState();
    setFocus(!on);
  });
  useShortcut('settings', () => openSettings());
  useShortcut('saveVersion', () => {
    const pageId = useWorkspace.getState().currentId;
    if (pageId) useUiStore.getState().setDialog({ type: 'version', pageId });
  });
  useShortcut('help', () => useHelp.getState().show());
  // Onglets (#292, #518).
  useTabShortcuts();
  // Après une mise à jour : les nouveautés, une fois l'espace de travail chargé.
  useEffect(() => {
    if (!loaded) return;
    void greetAfterUpdate();
    // L'invitation à l'IA attend un peu : elle ne doit pas recouvrir les nouveautés.
    const timer = window.setTimeout(() => void inviteToAi(), 4000);
    return () => window.clearTimeout(timer);
  }, [loaded]);
  const helpMounted = useHelp((s) => s.mounted);
  const updateDialog = useUpdates((s) => s.dialogOpen);
  const manuscriptOpen = useManuscript((s) => s.current !== null);
  const cooking = useKitchen((s) => s.cooking !== null);
  const shopping = useKitchen((s) => s.shopping !== null);
  const readerOpen = useBookReader((s) => s.bookId !== null);
  const flight = useFlight((s) => s.flight);
  const decorPicker = useDecor((s) => s.pickerOpen);
  // Monté à la première ouverture, puis gardé : la fenêtre garde son animation de fermeture.
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const [settingsMounted, setSettingsMounted] = useState(false);
  if (settingsOpen && !settingsMounted) setSettingsMounted(true);
  // Montée à la première conversion, puis gardée pour l'animation de fermeture.
  const converting = useBoardConversion((s) => s.status !== 'idle');
  const [convertMounted, setConvertMounted] = useState(false);
  if (converting && !convertMounted) setConvertMounted(true);
  // Animations coupées (#68), par le thème ou par le système : Motion saute alors chaque
  // animation à son état final, fondus compris (`reducedMotion` de `MotionConfig` ne coupe que
  // les déplacements). Le CSS suit `data-motion` et `prefers-reduced-motion` (base.css).
  const systemReduced = useReducedMotion();
  useEffect(() => {
    MotionGlobalConfig.skipAnimations = !theme.motion.enabled || !!systemReduced;
  }, [theme.motion.enabled, systemReduced]);

  // Taille du texte de l'interface (#68) : Ctrl + / Ctrl − / Ctrl 0, comme un navigateur.
  const scaleUi = (next: (scale: number) => number) =>
    setTheme((t) => ({ ...t, layout: { ...t.layout, uiScale: next(t.layout.uiScale) } }));
  useShortcut('uiLarger', () => scaleUi((scale) => stepUiScale(scale, 1)));
  useShortcut('uiSmaller', () => scaleUi((scale) => stepUiScale(scale, -1)));
  useShortcut('uiReset', () => scaleUi(() => 1));

  return (
    // Les animations suivent le thème : désactivables ou accélérables.
    <MotionConfig
      reducedMotion={theme.motion.enabled ? 'user' : 'always'}
      transition={{ duration: 0.2 * theme.motion.duration, ease: [0.2, 0.8, 0.2, 1] }}
    >
      {/* Textes du kit (fenêtres, confirmations) dans la langue de l'interface. */}
      <KitLabels.Provider
        value={{
          close: t('common.close'),
          cancel: t('common.kit.cancel'),
          maximize: t('common.kit.maximize'),
          restore: t('common.kit.restore'),
          resize: t('common.kit.resize'),
        }}
      >
        {/* Panneaux ancrables (#82, ADR 0013) autour de la page ; le menu Panneaux est dans la
            barre de titre, d'où le contexte au-dessus d'elle. Les onglets des pages y sont aussi
            (`TitleBar`, ADR 0019 §2). */}
        <DockProvider value={dock}>
          <AppShell key={journalGeneration}>
            <TitleBar />
            <DockLayout>
              {/* Barre d'outils du document ouvert (portail depuis l'éditeur) : sur la coque,
                  au-dessus de la surface de contenu (ADR 0019 §2). Vide sans document. */}
              <ToolbarSlot />
              <main className="main">
                {focus && (
                  <button
                    type="button"
                    className="btn small focus-exit"
                    onClick={() => useLayout.getState().setFocus(false)}
                  >
                    <Minimize2 size={13} aria-hidden />
                    {t('shell.focus.exit', { shortcut: shortcutText('focus', t) })}
                  </button>
                )}
                {loaded && view === 'library' ? (
                  <Suspense fallback={<div className="loading-bar" />}>
                    <Library />
                  </Suspense>
                ) : loaded && view === 'home' ? (
                  <Suspense fallback={<div className="loading-bar" />}>
                    <Home />
                  </Suspense>
                ) : loaded && view === 'github' ? (
                  <Suspense fallback={<div className="loading-bar" />}>
                    {githubTab === 'projects' ? (
                      <GitHubProjects />
                    ) : githubTab === 'repos' ? (
                      <GitHubRepos />
                    ) : githubTab === 'pulls' ? (
                      <GitHubPulls />
                    ) : githubTab === 'stats' ? (
                      <GitHubStats />
                    ) : (
                      <GitHubIssues />
                    )}
                  </Suspense>
                ) : (
                  loaded && <PageView />
                )}
              </main>
            </DockLayout>
          </AppShell>
        </DockProvider>
        <CommandPalette />
        <Suspense fallback={null}>{settingsMounted && <SettingsDialog />}</Suspense>
        <MoveDialog />
        <QuickNoteHost />
        <RecoveryHost />
        <TrashDialog />
        <SmartFolderDialog />
        <Suspense fallback={null}>
          {templatesOpen && <TemplateBrowser />}
          {dialog?.type === 'export' && <ExportDialog pageId={dialog.pageId} />}
          {dialog?.type === 'saveTemplate' && <SaveTemplateDialog pageId={dialog.pageId} />}
          {dialog?.type === 'cover' && <CoverEditor pageId={dialog.pageId} />}
          {dialog?.type === 'version' && (
            <VersionDialog
              key={dialog.versionId ?? dialog.pageId}
              pageId={dialog.pageId}
              versionId={dialog.versionId}
              label={dialog.label}
            />
          )}
          {decorPicker && <DecorPicker />}
        </Suspense>
        {/* Suspense à part : le chargement de l'aide ne masque pas une autre fenêtre. Montée dès
            la première ouverture, puis gardée pour l'animation de fermeture. */}
        <Suspense fallback={null}>{helpMounted && <HelpDialog />}</Suspense>
        <Suspense fallback={null}>{convertMounted && <BoardConvertDialog />}</Suspense>
        <Suspense fallback={null}>{updateDialog && <UpdateDialog />}</Suspense>
        <Suspense fallback={null}>
          {flight && <BookFlight key={flight.key} flight={flight} />}
        </Suspense>
        <Suspense fallback={null}>{manuscriptOpen && <ManuscriptImportDialog />}</Suspense>
        <Suspense fallback={null}>{cooking && <CookingMode />}</Suspense>
        <Suspense fallback={null}>{shopping && <ShoppingListDialog />}</Suspense>
        <Toasts />
        <SpaceDialogs />
        <ConfirmHost />
        <DefinitionPopover />
        <MoveTextDialog />
        <BookReviewBar />
        <Suspense fallback={null}>{readerOpen && <BookReader />}</Suspense>
        <ContextMenu />
      </KitLabels.Provider>
    </MotionConfig>
  );
}
