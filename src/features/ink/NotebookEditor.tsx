import {
  ClipboardPaste,
  Copy,
  CopyPlus,
  CornerUpLeft,
  Eraser,
  FileText,
  Lasso,
  Hand,
  Highlighter,
  ImagePlus,
  MousePointerClick,
  PanelLeft,
  PencilRuler,
  PenTool,
  Plus,
  Redo2,
  Shapes,
  ScrollText,
  Sticker,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { useAnchor } from '@/components/Popover';
import {
  createDecoration,
  readDecorations,
  visibleArea,
  type Decoration,
} from '@/features/decor/model';
import { HIGHLIGHTERS, INKS } from '@/features/theme/contentColors';
import { toast } from '@/store/toasts';
import { useT, type Translate } from '@/i18n';
import { AwaitingJournalNotice } from '@/features/sync/AwaitingJournalNotice';
import { useShortcut } from '@/lib/hooks';
import { openExternal } from '@/lib/links';
import { matchesShortcut, shortcutText } from '@/lib/shortcuts';
import { backend } from '@/lib/backend';
import { draggedFromApp } from '@/lib/dragOrigin';
import { pagePaper, readNotebook, strokeCount } from '@/lib/notebook';
import type { InkStroke, NotebookContent, Page, PaperColor, PaperStyle } from '@/lib/types';
import { useDecor, type DecorChoice } from '@/store/decor';
import { useDevTools } from '@/store/devtools';
import { useAwaitsJournal, usePageSaver } from '@/store/workspace';
import type { EraserMode } from './eraser';
import { LATENCY_TARGET, useInkLatency } from './inkLatency';
import { copyStrokes, keepInside, removeStrokes, restyleStrokes, selectionBounds } from './lasso';
import {
  copyObjects,
  createImage,
  NOTEBOOK_FONTS,
  notebookFont,
  objectsBounds,
  readImages,
  readTexts,
  removeObjects,
  restyleTexts,
  TEXT_SIZES,
  unionBounds,
  type PageImage,
  type TextBox,
} from './pageObjects';
import { imageFiles, importPageImage } from './pageImages';
import { pdfFillsPage, readPdfBackground, type PdfBackground } from './pdfBackground';
import { pdfFiles } from './pdfFiles';
import {
  externalPlace,
  lastOrigin,
  notebookPageOf,
  shownUrl,
  trailAfter,
  type PdfLink,
  type TrailEntry,
} from './pdfLinks';
import { fontMeasure } from './textMeasure';
import { NotebookPageView, type PagePatch, type Tool } from './NotebookPageView';
import {
  duplicatePage,
  insertPage,
  insertPdfPages,
  movePage,
  putPageBack,
  removePage,
  savePayload,
  setPageDecorations,
  setPageObjects,
  setPagePaper,
  setPageStrokes,
  takePage,
  withLoadedStrokes,
  type DuplicateMode,
  type TakenPage,
} from './notebookPages';
import {
  fitScale,
  nextZone,
  placeOf,
  pointAt,
  type PagePoint,
  type Zone,
  type ZoneMeasure,
} from './pageFit';
import {
  arrivalAt,
  nextArrival,
  scrollTopUnderBar,
  stuckBarBottom,
  type Arrival,
} from './pageArrival';
import { pageSize, PAGE_WIDTH } from './pageSize';
import { PageStrip } from './PageStrip';
import {
  buildPageTable,
  nextPageTable,
  pageAt,
  pagesBetween,
  pagesHeight,
  pageTop,
} from './pageTable';
import type { SelectionAction } from './SelectionBox';
import { straightenStrokes } from './shapes';
import { PAPERS, paletteOf } from './paper';
import { PaperPicker } from './PaperPicker';
import './notebook.css';

/** Couleurs d'encre ; la première suit le papier (noire sur clair, claire sur ardoise). */
const SIZES = [3, 6, 12];
const TOOLS: [Tool, typeof PenTool][] = [
  ['pen', PenTool],
  ['highlighter', Highlighter],
  ['eraser', Eraser],
  ['lasso', Lasso],
  ['text', Type],
];
/** Suivre les liens du PDF (#562) : proposé quand le carnet porte un PDF. */
const LINKS_TOOL: [Tool, typeof PenTool] = ['links', MousePointerClick];
/** Décalage d'une copie collée ou dupliquée sur sa propre page. */
const COPY_OFFSET = 20;
/** Noms des encres de `INKS`, dans le même ordre (contentColors.ts : bleu nuit, rouge, vert…). */
const INK_NAMES = ['navy', 'red', 'green', 'ochre', 'violet'] as const;
/** Noms des surligneurs de `HIGHLIGHTERS`, dans le même ordre (jaune, vert, rose, bleu). */
const HIGHLIGHTER_NAMES = ['yellow', 'green', 'pink', 'blue'] as const;
const ERASER_MODES: EraserMode[] = ['stroke', 'area'];

/** Espace entre deux pages, en pixels. */
const GAP = 24;
/** Zoom permis autour de la largeur ajustée. */
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 3;
const ZOOM_STEPS = [0.4, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3];
/** Pages montées au-dessus et au-dessous de l'écran (canevas prêts avant d'arriver). */
const OVERSCAN = 1;
/** Marge laissée au-dessus d'une page où l'on arrive, en pixels. */
const PAGE_MARGIN = 12;
/** Largeur de la zone restée stable ce temps-là (ms) : les canevas sont redessinés à sa taille. */
const SETTLE_MS = 150;

/** Nom affiché d'une encre ; une encre sans nom connu garde sa valeur. */
function inkName(color: string, defaultInk: string, t: Translate): string {
  if (color === defaultInk) return t('ink.inks.auto');
  const name = INK_NAMES[INKS.indexOf(color)];
  return name ? t(`ink.inks.${name}`) : color;
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Milieu, à l'écran, de ce que l'on voit du carnet : la zone des pages dans son défilement. */
function viewCentre(el: HTMLElement, zone: HTMLElement) {
  const view = zone.getBoundingClientRect();
  return { x: view.left + view.width / 2, y: el.getBoundingClientRect().top + el.clientHeight / 2 };
}

/** Étape d'annulation : la page telle qu'elle était (tracés, images, textes). */
interface PageEdit {
  pageId: string;
  strokes: InkStroke[];
  images?: unknown[];
  texts?: unknown[];
}

/**
 * Étapes d'annulation d'un carnet : une page modifiée, une page ajoutée par une duplication
 * (#666, annuler la retire) ou la page ainsi retirée (rétablir la remet, la même, à sa place).
 */
type HistoryEntry = PageEdit | { added: string } | { taken: TakenPage };

/** Presse-papiers du lasso : tracés, images et textes copiés (#3, #107). */
interface Clip {
  strokes: InkStroke[];
  images: PageImage[];
  texts: TextBox[];
}

const snapshot = (page: NotebookContent['pages'][number]): PageEdit => ({
  pageId: page.id,
  strokes: page.strokes ?? [],
  images: page.images,
  texts: page.texts,
});

/**
 * Carnet de plusieurs pages (#2) : pages l'une sous l'autre, chacune à sa taille (`pageSize`,
 * ADR 0022) ; seules celles proches de l'écran ont leurs canevas, trouvées dans la table des
 * positions, et leurs tracés sont lus à leur arrivée (`getNotebookPages`) ; miniatures pour
 * aller, insérer, dupliquer, réordonner et supprimer ; zoom (Ctrl + molette sous le pointeur,
 * pincer à deux doigts, boutons) ; papier, décorations, annuler et effacer par page.
 */
export function NotebookEditor({ page }: { page: Page }) {
  const t = useT();
  const [notebook, setNotebook] = useState<NotebookContent>(() => readNotebook(page.content));
  const [tool, setTool] = useState<Tool>('pen');
  // Ce qu'un lecteur d'écran entend après « Redresser » ; `n` change à chaque fois, pour que le
  // même résultat, redit, soit relu.
  const [straightened, setStraightened] = useState({ text: '', n: 0 });
  const [color, setColor] = useState<string | null>(null);
  const [size, setSize] = useState(SIZES[0]);
  // Ignore le doigt et la paume quand un stylet est utilisé (le doigt fait défiler).
  const [penOnly, setPenOnly] = useState(false);
  // Surligneur, mode de gomme et formes reconnues (#106).
  const [highlight, setHighlight] = useState(HIGHLIGHTERS[0]);
  const [eraser, setEraser] = useState<EraserMode>('stroke');
  const [shapes, setShapes] = useState(true);
  // Rejet de la paume (#106) : au premier stylet, « stylet seul » s'active, une seule fois (le
  // remettre à l'arrêt est respecté pour la suite de la session).
  const penSeen = useRef(false);
  const onPen = useCallback(() => {
    if (penSeen.current) return;
    penSeen.current = true;
    setPenOnly(true);
    toast(t('ink.palm.detected'), 'info');
  }, [t]);
  // Sélection au lasso (#3) : une page à la fois ; presse-papiers propre au carnet (entre pages).
  const [selection, setSelection] = useState<{ pageId: string; ids: string[] } | null>(null);
  const clipboard = useRef<Clip | null>(null);
  const [canPaste, setCanPaste] = useState(false);
  const selectionRef = useRef(selection);
  useEffect(() => {
    selectionRef.current = selection;
  });
  // « Redresser » ne se propose que si la sélection contient de l'encre (#702).
  const inkChosen = useMemo(() => {
    const strokes = selection && notebook.pages.find((p) => p.id === selection.pageId)?.strokes;
    if (!strokes) return false;
    const ids = new Set(selection.ids);
    return strokes.some((s) => ids.has(s.id));
  }, [selection, notebook.pages]);
  const [stripOpen, setStripOpen] = useState(false);
  const [history, setHistory] = useState<{ undo: HistoryEntry[]; redo: HistoryEntry[] }>({
    undo: [],
    redo: [],
  });
  const paperMenu = useAnchor();

  const columnRef = useRef<HTMLDivElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // Largeur ajustée (`base`) : l'échelle à laquelle une page occupe la largeur de sa zone ; le
  // zoom se règle autour. `drawnBase` la suit une fois la zone stable : c'est l'échelle des
  // canevas, qui ne sont pas redessinés à chaque image d'un redimensionnement (#628).
  const [base, setBase] = useState(1);
  const [drawnBase, setDrawnBase] = useState(1);
  const [zoom, setZoom] = useState(1);
  const scale = base * zoom;
  const resolution = drawnBase * zoom;
  // Table des positions (ADR 0022 §5) : construite une fois, à l'ouverture, depuis la taille des
  // pages déjà en mémoire. Elle ne change que si une page arrive, part, change de place ou de
  // taille : un tracé posé rend la même table (`nextPageTable`), et ni un défilement ni un zoom
  // ne la touchent (elle est en unités de page).
  //
  // Astuce React : un état recalculé pendant le rendu. `useMemo` seul rendrait une table neuve à
  // chaque carnet neuf, donc à chaque tracé ; ici, l'état garde l'ancienne tant que rien n'a
  // changé, et `keepTable` n'est appelé que dans le cas rare où une hauteur change. React refait
  // alors le rendu avant d'afficher quoi que ce soit.
  const [keptTable, keepTable] = useState(() => buildPageTable(notebook.pages));
  const table = useMemo(
    () => nextPageTable(keptTable, notebook.pages),
    [keptTable, notebook.pages],
  );
  if (table !== keptTable) keepTable(table);
  const scaleRef = useRef(scale);
  const zoomRef = useRef(zoom);
  const tableRef = useRef(table);
  useLayoutEffect(() => {
    scaleRef.current = scale;
    zoomRef.current = zoom;
    tableRef.current = table;
  });
  const [range, setRange] = useState<[number, number]>([0, 2]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const current = notebook.pages[Math.min(currentIndex, notebook.pages.length - 1)];
  const { paper: currentPaper, paperColor: currentColor } = pagePaper(notebook, current);
  const defaultInk = paletteOf(currentColor).defaultInk;
  const ink = color ?? defaultInk;
  const defaultInkRef = useRef(defaultInk);
  useEffect(() => {
    defaultInkRef.current = defaultInk;
  });
  // Zones de texte (#107) : police du carnet, taille selon l'épaisseur choisie.
  const font = notebookFont(notebook.font);
  const textSize = TEXT_SIZES[Math.max(0, SIZES.indexOf(size))];

  // Liens du PDF (#562) : l'outil n'existe que si une page porte un PDF lisible (un fond illisible
  // n'a pas de couche de liens). Sans PDF (dernière page de PDF supprimée), on revient au stylo,
  // et pour de bon : un PDF importé ensuite ne ramène pas l'outil Liens sans qu'on le choisisse.
  const hasPdf = useMemo(
    () => notebook.pages.some((p) => !!readPdfBackground(p.pdf)),
    [notebook.pages],
  );
  // Astuce React : un état corrigé pendant le rendu, à partir d'un autre. React refait aussitôt le
  // rendu, avant d'afficher quoi que ce soit ; un effet le ferait une image trop tard. Côté
  // Angular, ce serait un `ngOnChanges` qui remet le champ à jour.
  if (tool === 'links' && !hasPdf) setTool('pen');
  const tools = hasPdf ? [...TOOLS, LINKS_TOOL] : TOOLS;

  // Carnet, ou l'une de ses pages, reçu d'un autre appareil avant son journal (#646) : il se lit,
  // et ne s'écrit qu'à son arrivée. Tant que la réponse n'est pas venue (`null`), rien ne s'écrit
  // non plus, sans avis (elle arrive avant le premier geste).
  const awaiting = useAwaitsJournal(page.id);
  const locked = awaiting !== false;
  const lockedRef = useRef(locked);
  useLayoutEffect(() => {
    lockedRef.current = locked;
  });

  const save = usePageSaver<NotebookContent>(page, 800);
  // Pages modifiées depuis l'ouverture : seules leurs tracés repartent au cœur.
  const dirty = useRef(new Set<string>());
  const persist = useCallback(
    (next: NotebookContent, changed?: string) => {
      if (changed) dirty.current.add(changed);
      save(savePayload(next, dirty.current));
    },
    [save],
  );
  const latest = useRef(notebook);
  useLayoutEffect(() => {
    latest.current = notebook;
  });

  // Mode développeur : latence du trait (ADR 0007).
  const latency = useInkLatency(useDevTools((s) => s.inkLatency));
  const record = useRef(latency.record);
  useEffect(() => {
    record.current = latency.record;
  });
  const onStrokeTime = useCallback((time: number) => record.current(time), []);

  /* ── Mise à l'échelle et pages à l'écran ─────────────────────────────── */

  const scroller = () => columnRef.current?.closest<HTMLElement>('.page-scroll') ?? null;

  // Point du carnet à remettre à sa place après un changement d'échelle (zoom, largeur de la
  // zone) : à l'endroit de l'écran donné (`at`), sinon au milieu de ce que l'on voit.
  const anchor = useRef<{ point: PagePoint; at?: { x: number; y: number } } | null>(null);
  // Milieu de ce que l'on voit, relevé quand on fait défiler. Quand la fenêtre rétrécit, la barre
  // du carnet passe sur plus de lignes et pousse les pages avant même que la zone ne soit
  // mesurée : c'est ce point-là, d'avant, qui dit quelle page on regardait.
  const middle = useRef<PagePoint | null>(null);
  /** Point du carnet à un endroit de l'écran (par défaut, le milieu de ce que l'on voit). */
  const pointOn = (at?: { x: number; y: number }) => {
    const el = scroller();
    const column = columnRef.current;
    const zone = zoneRef.current;
    if (!el || !column || !zone) return null;
    const { x, y } = at ?? viewCentre(el, zone);
    return pointAt(column.getBoundingClientRect(), tableRef.current, scaleRef.current, GAP, x, y);
  };
  const pointOnRef = useRef(pointOn);
  // Défilement (vertical, horizontal) au moment où le milieu a été retenu.
  const middleAt = useRef({ top: 0, left: 0 });
  /**
   * Retient le milieu de ce que l'on voit, un axe après l'autre : celui de `kept` sur un axe qui
   * n'a pas défilé depuis, ou où `kept` est encore au milieu à l'arrondi près ; sinon le point lu
   * à l'écran. Le navigateur arrondit le défilement au pixel, Chromium le corrige encore pour
   * garder un élément en place quand la barre du carnet change de hauteur, et la zone qui
   * rétrécit déplace son milieu horizontal sans défiler : relire le milieu à chaque fois perdait
   * une fraction de pixel par pas d'un redimensionnement, toujours dans le même sens (32 unités
   * de page sur 28 pas aller et retour). Seul un vrai défilement le change.
   */
  const keepMiddle = (kept: PagePoint | null) => {
    const el = scroller();
    const column = columnRef.current;
    const zone = zoneRef.current;
    if (!el || !column || !zone) return;
    const box = column.getBoundingClientRect();
    const centre = viewCentre(el, zone);
    const seen = pointAt(box, tableRef.current, scaleRef.current, GAP, centre.x, centre.y);
    const was = middleAt.current;
    const at = kept && placeOf(box, tableRef.current, scaleRef.current, GAP, kept);
    const keepY = at && (el.scrollTop === was.top || Math.abs(at.y - centre.y) < 1.5);
    const keepX = at && (zone.scrollLeft === was.left || Math.abs(at.x - centre.x) < 1.5);
    middle.current = {
      ...(keepY ? kept : seen),
      x: keepX ? kept.x : seen.x,
    };
    middleAt.current = { top: el.scrollTop, left: zone.scrollLeft };
  };
  const keepMiddleRef = useRef(keepMiddle);
  useLayoutEffect(() => {
    pointOnRef.current = pointOn;
    keepMiddleRef.current = keepMiddle;
  });

  // Largeur ajustée : celle de la zone des pages (`.paper-viewport`), que son contenu ne tient
  // pas ouverte ; la colonne, elle, ne descend jamais sous la largeur de la page qu'elle porte
  // (#628). Elle suit la zone dans les deux sens : fenêtre, panneaux, bande des miniatures.
  //
  // Astuce React : un état posé dans `useLayoutEffect` est rendu avant que le navigateur
  // n'affiche quoi que ce soit ; la page arrive donc à la bonne largeur, sans image à 1 000 px.
  // Les mesures suivantes viennent d'un `ResizeObserver`, l'équivalent d'un `@HostListener` de
  // redimensionnement qui écouterait un élément plutôt que la fenêtre.
  const refit = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    const zone = zoneRef.current!;
    const el = scroller();
    const read = (): ZoneMeasure => ({
      // Largeur calculée, arrondie vers le bas : une page plus large que sa zone d'une fraction
      // de pixel (écran à 125 % ou 150 %) ferait apparaître un défilement horizontal.
      width: Math.floor(parseFloat(getComputedStyle(zone).width)),
      // La barre verticale du défilement prend sa place dans la zone : `nextZone` en tient compte.
      scrollbar: el ? el.offsetWidth - el.clientWidth : 0,
      // Nombre et hauteur des pages : deux pages en paysage ne dépassent pas comme deux A4.
      layout: `${el?.clientHeight}|${tableRef.current.sizes.length}|${tableRef.current.before.at(-1)}|${zoomRef.current}`,
    });
    let last: Zone | null = null;
    const fit = () => {
      const next = nextZone(last, read());
      if (!next || next === last) return;
      if (last) {
        // La page en cours reste à l'écran : le milieu d'avant, à défaut ce que l'on voit.
        const point = middle.current ?? pointOnRef.current();
        if (point) anchor.current = { point };
      } else {
        // Première mesure : rien à garder en place, et les canevas sont dessinés tout de suite.
        setDrawnBase(fitScale(next.width));
      }
      last = next;
      setBase(fitScale(next.width));
    };
    fit();
    refit.current = fit;
    const observer = new ResizeObserver(fit);
    observer.observe(zone);
    // La hauteur de la fenêtre ne change pas la zone, mais elle décide si le carnet dépasse.
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  const pageCount = notebook.pages.length;
  // Comme les pages (leur nombre, leur hauteur) et le zoom : une largeur refusée peut redevenir
  // la bonne.
  useEffect(() => {
    refit.current();
  }, [table, zoom]);
  // Les canevas attendent que la zone ait fini de bouger : étirés entre-temps, puis redessinés
  // une seule fois à la taille finale, et non à chaque image d'un redimensionnement (ADR 0007).
  useEffect(() => {
    if (drawnBase === base) return;
    const timer = window.setTimeout(() => setDrawnBase(base), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [base, drawnBase]);

  // Page où l'on vient d'aller (miniature, page ajoutée, PDF importé) : la barre l'annonce tant
  // que l'on y est, même si une autre page occupe le milieu de l'écran (`pageArrival.ts`).
  const arrival = useRef<Arrival | null>(null);

  // Pages à l'écran et page en cours, cherchées dans la table depuis le défilement (recherche
  // dichotomique : les pages n'ont pas toutes la même hauteur).
  const measure = useCallback(() => {
    const el = scroller();
    const column = columnRef.current;
    if (!el || !column) return;
    const top = column.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const viewTop = -top;
    const viewBottom = viewTop + el.clientHeight;
    const [first, last] = pagesBetween(table, viewTop, viewBottom, scale, GAP, OVERSCAN);
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    // La page en cours est celle du milieu de l'écran, sauf juste après « aller à une page » :
    // c'est alors la page d'arrivée, posée en haut, tant que l'on n'a pas défilé soi-même.
    let index = pageAt(table, viewTop + el.clientHeight / 2, scale, GAP);
    if (arrival.current) {
      const held = nextArrival(arrival.current, el.scrollTop);
      const at = held ? latest.current.pages.findIndex((p) => p.id === held.id) : -1;
      arrival.current = at < 0 ? null : held;
      if (at >= 0) index = at;
    }
    setCurrentIndex(index);
  }, [table, scale]);
  const measureRef = useRef(measure);
  useLayoutEffect(() => {
    measureRef.current = measure;
  });
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    // Un défilement, et lui seul, change ce que l'on regarde (`middle`) : un redimensionnement
    // déplace les pages sans que l'on ait choisi d'en voir une autre.
    const zone = zoneRef.current;
    const onScroll = () => {
      keepMiddleRef.current(middle.current);
      onResize();
    };
    measure();
    el.addEventListener('scroll', onScroll, { passive: true });
    // Défilement horizontal de la zone, au-delà de 100 % : il change aussi ce que l'on voit.
    zone?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', onScroll);
      zone?.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [measure]);

  /* ── Tracés lus à la demande ─────────────────────────────────────────── */

  const pending = useRef(new Set<string>());
  const need = useCallback(
    (ids: string[]) => {
      const missing = ids.filter(
        (id) =>
          !pending.current.has(id) && latest.current.pages.some((p) => p.id === id && !p.strokes),
      );
      if (!missing.length) return;
      missing.forEach((id) => pending.current.add(id));
      void backend
        .getNotebookPages(page.id, missing)
        .then((loaded) => {
          // Une page inconnue du cœur (pas encore enregistrée) reste vide.
          const all = Object.fromEntries(missing.map((id) => [id, loaded[id] ?? []]));
          setNotebook((n) => withLoadedStrokes(n, all));
        })
        .finally(() => missing.forEach((id) => pending.current.delete(id)));
    },
    [page.id],
  );
  useEffect(() => {
    need(notebook.pages.slice(range[0], range[1] + 1).map((p) => p.id));
  }, [range, notebook.pages, need]);

  /* ── Zoom : Ctrl + molette, pincer, boutons ──────────────────────────── */

  // Point remis sous le pointeur au dernier cran de zoom, et le défilement qui l'y a mis. Tant que
  // ni le pointeur ni le défilement n'ont bougé, le cran suivant reprend ce point plutôt que de le
  // relire sur un défilement arrondi au pixel : un geste de vingt crans ne glisse pas.
  const pinned = useRef<{ point: PagePoint; x: number; y: number; top: number; left: number }>(
    null,
  );
  // Le point sous le pointeur (ou au milieu de l'écran) y reste après un zoom.
  const zoomTo = useCallback((next: number, at?: { clientX: number; clientY: number }) => {
    const screen = at && { x: at.clientX, y: at.clientY };
    const p = pinned.current;
    const still =
      screen &&
      p &&
      p.x === screen.x &&
      p.y === screen.y &&
      p.top === scroller()?.scrollTop &&
      p.left === zoneRef.current?.scrollLeft;
    const point = still ? p.point : pointOnRef.current(screen);
    if (point) anchor.current = { point, at: screen };
    setZoom(clampZoom(next));
  }, []);
  // Après le rendu à la nouvelle échelle et avant l'affichage : le défilement remet le point
  // retenu où il était, dans les deux sens.
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = scroller();
    const column = columnRef.current;
    const zone = zoneRef.current;
    anchor.current = null;
    if (!el || !column || !zone) return;
    if (a) {
      const now = placeOf(column.getBoundingClientRect(), tableRef.current, scale, GAP, a.point);
      const to = a.at ?? viewCentre(el, zone);
      el.scrollTop += now.y - to.y;
      zone.scrollLeft += now.x - to.x;
    }
    pinned.current = a?.at
      ? { point: a.point, ...a.at, top: el.scrollTop, left: zone.scrollLeft }
      : null;
    // Le point remis au milieu le reste, à l'arrondi près ; un point remis sous le pointeur, ou
    // arrêté par un bord du défilement, laisse lire ce que l'on voit.
    keepMiddleRef.current(a && !a.at ? a.point : null);
  }, [scale]);
  useEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(zoom * Math.exp(-event.deltaY * 0.0015), event);
    };
    column.addEventListener('wheel', onWheel, { passive: false });
    return () => column.removeEventListener('wheel', onWheel);
  }, [zoom, zoomTo]);

  // Pincer à deux doigts : zoom ; un tracé commencé au premier doigt est abandonné.
  const pinching = useRef(false);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const distance = () => {
    const [a, b] = [...touches.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onTouchDown = (event: React.PointerEvent) => {
    if (event.pointerType !== 'touch') return;
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.current.size === 2) {
      pinching.current = true;
      pinch.current = { distance: distance(), zoom };
    }
  };
  const onTouchMove = (event: React.PointerEvent) => {
    if (!touches.current.has(event.pointerId)) return;
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      zoomTo(pinch.current.zoom * (distance() / pinch.current.distance), {
        clientX: (a.x + b.x) / 2,
        clientY: (a.y + b.y) / 2,
      });
    }
  };
  const onTouchUp = (event: React.PointerEvent) => {
    touches.current.delete(event.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    if (touches.current.size === 0) pinching.current = false;
  };

  const zoomStep = (direction: 1 | -1) => {
    const next =
      direction > 0
        ? (ZOOM_STEPS.find((z) => z > zoom + 0.01) ?? MAX_ZOOM)
        : ([...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.01) ?? MIN_ZOOM);
    zoomTo(next);
  };

  /* ── Tracés ──────────────────────────────────────────────────────────── */

  const onCommit = useCallback(
    (pageId: string, patch: PagePatch) => {
      const target = latest.current.pages.find((p) => p.id === pageId);
      if (!target) return;
      const before = snapshot(target);
      let next = latest.current;
      if (patch.strokes) next = setPageStrokes(next, pageId, patch.strokes);
      if (patch.images || patch.texts)
        next = setPageObjects(next, pageId, { images: patch.images, texts: patch.texts });
      latest.current = next;
      setNotebook(next);
      setHistory((h) => ({ undo: [...h.undo.slice(-99), before], redo: [] }));
      // Seuls les tracés d'une page modifiée repartent ; images et textes vont avec la page.
      persist(next, patch.strokes ? pageId : undefined);
    },
    [persist],
  );

  /* ── Lasso (#3) : sélection, actions, presse-papiers ─────────────────── */

  const onSelect = useCallback(
    (pageId: string, ids: string[]) => setSelection(ids.length ? { pageId, ids } : null),
    [],
  );

  /** Page, tracés, images et textes de la sélection, s'ils sont lus. */
  const selected = () => {
    const sel = selectionRef.current;
    const target = sel && latest.current.pages.find((p) => p.id === sel.pageId);
    return sel && target?.strokes
      ? {
          page: target,
          strokes: target.strokes,
          images: readImages(target.images),
          texts: readTexts(target.texts, defaultInkRef.current),
          ids: new Set(sel.ids),
        }
      : null;
  };

  const onSelectionAction = useCallback(
    (action: SelectionAction) => {
      if (action === 'clear') return setSelection(null);
      const sel = selected();
      if (!sel) return;
      if (action === 'copy') {
        clipboard.current = {
          strokes: sel.strokes.filter((s) => sel.ids.has(s.id)),
          images: sel.images.filter((i) => sel.ids.has(i.id)),
          texts: sel.texts.filter((b) => sel.ids.has(b.id)),
        };
        setCanPaste(true);
        toast(t('ink.lasso.copied', { count: sel.ids.size }), 'success');
      } else if (action === 'delete') {
        onCommit(sel.page.id, {
          strokes: removeStrokes(sel.strokes, sel.ids),
          images: removeObjects(sel.images, sel.ids),
          texts: removeObjects(sel.texts, sel.ids),
        });
        setSelection(null);
      } else {
        const offset = { x: COPY_OFFSET, y: COPY_OFFSET };
        const strokes = copyStrokes(sel.strokes, sel.ids, offset);
        const images = copyObjects(sel.images, sel.ids, offset);
        const texts = copyObjects(sel.texts, sel.ids, offset);
        onCommit(sel.page.id, {
          strokes: [...sel.strokes, ...strokes],
          images: [...sel.images, ...images],
          texts: [...sel.texts, ...texts],
        });
        setSelection({
          pageId: sel.page.id,
          ids: [...strokes, ...images, ...texts].map((c) => c.id),
        });
      }
    },
    [onCommit, t],
  );

  /**
   * « Redresser » (#702) : les tracés choisis qui ressemblent à une forme deviennent nets, à
   * l'échelle de la page comme à la tenue immobile. Une seule écriture, donc un seul « Annuler » ;
   * rien de reconnu, rien d'écrit. Les identifiants ne changent pas : la sélection reste.
   */
  const straightenSelection = () => {
    const sel = selected();
    if (!sel) return;
    const result = straightenStrokes(sel.strokes, sel.ids);
    if (result) onCommit(sel.page.id, { strokes: result.strokes });
    else toast(t('ink.lasso.straightenNone'), 'info');
    const text = result ? t('ink.lasso.straightened', { count: result.count }) : '';
    setStraightened((last) => ({ text, n: last.n + 1 }));
  };

  /** Colle le presse-papiers dans la page en cours : même place, ou décalé sur sa page d'origine. */
  const paste = () => {
    const clip = clipboard.current;
    const target = latest.current.pages[Math.min(currentIndex, latest.current.pages.length - 1)];
    if (!clip || !target.strokes) return;
    const all = new Set([...clip.strokes, ...clip.images, ...clip.texts].map((o) => o.id));
    if (!all.size) return;
    const images = readImages(target.images);
    const texts = readTexts(target.texts, defaultInk);
    const same =
      target.strokes.some((s) => all.has(s.id)) ||
      images.some((i) => all.has(i.id)) ||
      texts.some((b) => all.has(b.id));
    const measure = fontMeasure(font);
    const bounds = unionBounds(
      selectionBounds(clip.strokes, all),
      objectsBounds(clip, all, measure),
    )!;
    const shift = same ? COPY_OFFSET : 0;
    // Ramené dans la page d'arrivée, à sa taille : elle peut être plus basse que celle d'origine.
    const { width, height } = pageSize(target);
    const inside = keepInside(
      { ...bounds, x: bounds.x + shift, y: bounds.y + shift },
      width,
      height,
    );
    const offset = { x: shift + inside.x, y: shift + inside.y };
    const copies = {
      strokes: copyStrokes(clip.strokes, all, offset),
      images: copyObjects(clip.images, all, offset),
      texts: copyObjects(clip.texts, all, offset),
    };
    onCommit(target.id, {
      strokes: [...target.strokes, ...copies.strokes],
      images: [...images, ...copies.images],
      texts: [...texts, ...copies.texts],
    });
    setTool('lasso');
    setSelection({
      pageId: target.id,
      ids: [...copies.strokes, ...copies.images, ...copies.texts].map((c) => c.id),
    });
  };

  /** Encre ou épaisseur : appliquée à la sélection s'il y en a une. */
  const restyle = (style: { color?: string; highlight?: string; size?: number }) => {
    const sel = selected();
    if (!sel) return;
    onCommit(sel.page.id, {
      strokes: restyleStrokes(sel.strokes, sel.ids, style),
      texts: restyleTexts(sel.texts, sel.ids, {
        color: style.color,
        size: style.size === undefined ? undefined : SIZES.indexOf(style.size),
      }),
    });
  };

  const chooseTool = (next: Tool) => {
    setTool(next);
    if (next !== 'lasso') setSelection(null);
  };

  const clearPage = async () => {
    if (!current.strokes?.length) return;
    const ok = await askConfirm({
      title: t('ink.clearConfirm.title'),
      message: t('ink.clearConfirm.message'),
      confirmLabel: t('ink.clearConfirm.confirm'),
      danger: true,
    });
    if (ok) onCommit(current.id, { strokes: [] });
  };

  /* ── Pages : aller, insérer, déplacer, supprimer, papier ─────────────── */

  /**
   * Haut d'une page dans le défilement, en pixels ; `null` si elle n'est plus dans le carnet. Lu
   * dans la table des positions : aller à une page ne multiplie pas son rang par une hauteur.
   */
  const pagePosition = useCallback(
    (id: string) => {
      const index = latest.current.pages.findIndex((p) => p.id === id);
      const el = scroller();
      const column = columnRef.current;
      if (index < 0 || !el || !column) return null;
      const top =
        column.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      return { el, top: top + pageTop(table, index, scale, GAP) };
    },
    [table, scale],
  );
  // Une page que l'on vient d'ajouter n'est dans la table qu'au rendu suivant : on y va par la
  // dernière version de la fonction, pas par celle du rendu où l'on a cliqué.
  const pagePositionRef = useRef(pagePosition);
  useLayoutEffect(() => {
    pagePositionRef.current = pagePosition;
  });

  /**
   * Va à une page (miniature, page ajoutée, PDF importé), par un défilement animé sauf si l'on a
   * demandé moins d'animations. Le haut de la page arrive **sous la barre collée du carnet**, pas
   * dessous : sur un écran étroit, la barre fait plusieurs lignes et couvrait presque toute une
   * page en paysage. La place de la barre une fois collée est calculée avant de partir (elle
   * peut ne pas être collée encore) : un seul mouvement, sans correction après coup. La page
   * d'arrivée est celle que la barre annonce dès le départ, où qu'elle finisse à l'écran.
   */
  const goTo = useCallback((id: string) => {
    const at = pagePositionRef.current(id);
    if (!at) return;
    const { el } = at;
    const bar = toolbarRef.current;
    const covered = bar
      ? stuckBarBottom(
          {
            inset: parseFloat(getComputedStyle(bar).top),
            height: bar.getBoundingClientRect().height,
          },
          // `position: sticky` compte depuis la boîte intérieure de la zone (`shell.css`).
          el.clientTop + (parseFloat(getComputedStyle(el).paddingTop) || 0),
        )
      : 0;
    const top = scrollTopUnderBar(at.top, covered, PAGE_MARGIN);
    // La cible que le navigateur atteindra vraiment : en bas du carnet, on ne défile pas assez.
    const max = el.scrollHeight - el.clientHeight;
    arrival.current = arrivalAt(id, Math.max(0, max > 0 ? Math.min(max, top) : top));
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
    // La page d'arrivée est annoncée tout de suite, même si rien n'a défilé (on y était déjà).
    measureRef.current();
  }, []);

  /* ── Liens du PDF (#562) : suivre, revenir ───────────────────────────── */

  // Page qui doit recevoir le focus dès qu'elle est montée (elle peut être loin de l'écran).
  const focusAfter = useRef<string | null>(null);
  const focusPage = useCallback((id: string) => {
    const section = columnRef.current?.querySelector<HTMLElement>(`[data-page-id="${id}"]`);
    if (!section) return false;
    section.focus({ preventScroll: true });
    return true;
  }, []);

  /**
   * Saut d'une page à l'autre, sans défilement animé : un lien peut mener 800 pages plus loin, et
   * les pages traversées n'ont pas à se dessiner. Le focus suit la page d'arrivée : le lien suivi
   * (ou le bouton de retour) disparaît de l'écran, le focus ne doit pas retomber sur <body>.
   * `focus` à faux : la page est montrée, le focus reste où il est (annuler depuis la barre).
   */
  const jumpTo = useCallback(
    (id: string, offset?: number, focus = true) => {
      const at = pagePosition(id);
      if (!at) return;
      // Un saut remplace une arrivée en cours : la barre annonce de nouveau la page regardée.
      arrival.current = null;
      at.el.scrollTo({
        top: at.top + (offset === undefined ? -PAGE_MARGIN : offset * scale),
        behavior: 'auto',
      });
      // La barre du carnet reste collée en haut : le haut de la page d'arrivée, où un planificateur
      // met ses onglets, ne doit pas finir dessous. Mesuré après le saut, une fois la barre collée.
      // Un retour rend la place exacte où l'on était, sans correction.
      const bar = toolbarRef.current;
      if (offset === undefined && bar) {
        const covered = bar.getBoundingClientRect().bottom - at.el.getBoundingClientRect().top;
        if (covered > 0) at.el.scrollTo({ top: at.el.scrollTop - covered, behavior: 'auto' });
      }
      if (focus) focusAfter.current = focusPage(id) ? null : id;
    },
    [pagePosition, focusPage, scale],
  );
  const jumpToRef = useRef(jumpTo);
  useLayoutEffect(() => {
    jumpToRef.current = jumpTo;
  });

  const [trail, setTrail] = useState<TrailEntry[]>([]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onFollowLink = useCallback(
    async (pageId: string, source: PdfBackground, link: PdfLink) => {
      if (link.target.kind === 'url') {
        // Un PDF vient d'ailleurs : rien ne s'ouvre hors d'Inkoi sans que l'on sache où. Le titre
        // d'une fenêtre tient sur une ligne et se coupe par la fin, sur un téléphone dès 30
        // caractères : il ne porte donc pas l'hôte, dont c'est la fin qui dit où l'on va. Le
        // message, qui passe à la ligne, le donne en entier en premier (ou les destinataires),
        // puis l'adresse complète.
        const { mail, place } = externalPlace(link.target.url);
        const ok = await askConfirm(
          mail
            ? {
                title: t('ink.links.open.mailTitle'),
                message: t('ink.links.open.mailMessage', { to: place }),
                confirmLabel: t('ink.links.open.confirm'),
              }
            : {
                title: t('ink.links.open.title'),
                message: t('ink.links.open.message', {
                  host: place,
                  url: shownUrl(link.target.url),
                }),
                confirmLabel: t('ink.links.open.confirm'),
              },
        );
        if (!ok) return;
        await openExternal(link.target.url).catch(() => toast(t('ink.links.open.failed'), 'error'));
        return;
      }
      const { pdfLinkPage } = await import('./pdfDocument');
      const pdfPage = await pdfLinkPage(source, link.target);
      // Le carnet a été fermé pendant la recherche : plus rien à dire ni à faire défiler.
      if (!mounted.current) return;
      if (pdfPage === null) return void toast(t('ink.links.unknown'), 'info');
      // Relu après l'attente : les pages ont pu changer entre-temps.
      const pages = latest.current.pages;
      const from = pages.findIndex((p) => p.id === pageId);
      const index = notebookPageOf(pages, source.ref, pdfPage, from);
      // La page visée a été retirée du carnet : on le dit, on ne mène pas ailleurs.
      if (index < 0) return void toast(t('ink.links.removed', { page: pdfPage }), 'info');
      const origin = pagePosition(pageId);
      if (origin && index !== from) {
        const offset = (origin.el.scrollTop - origin.top) / scale;
        setTrail((entries) => trailAfter(entries, { pageId, offset }));
      }
      jumpTo(pages[index].id);
    },
    [t, pagePosition, jumpTo, scale],
  );

  // Dernière page d'origine encore dans le carnet : une page supprimée depuis est passée.
  const back = useMemo(() => lastOrigin(trail, notebook.pages), [trail, notebook.pages]);
  const goBack = (to: NonNullable<typeof back>) => {
    setTrail((entries) => entries.slice(0, to.depth));
    jumpTo(to.entry.pageId, to.entry.offset);
  };

  const addPage = useCallback(
    (afterId: string) => {
      const [next, id] = insertPage(latest.current, afterId);
      setNotebook(next);
      persist(next, id);
      requestAnimationFrame(() => goTo(id));
    },
    [persist, goTo],
  );

  /**
   * Montre une page que l'on vient d'ajouter ou de retrouver, au rendu suivant (une page neuve
   * n'est dans la table des positions qu'alors, d'où la dernière version de `jumpTo`). Par un
   * saut, comme après un lien : la page voisine arrive sans animation, et son haut, où un
   * planificateur met ses onglets, ne finit pas sous la barre du carnet. `focus` : elle prend le
   * focus, tout de suite si elle est montée, sinon à son arrivée à l'écran.
   */
  const showPage = useCallback((id: string, focus: boolean) => {
    requestAnimationFrame(() => jumpToRef.current(id, undefined, focus));
  }, []);

  /**
   * Duplique une page (#666), entière ou vierge : la copie est placée juste après, affichée, et
   * reçoit le focus ; « Annuler » la retire. Elle part au cœur par l'enregistrement ordinaire,
   * avec ses tracés (page marquée modifiée).
   *
   * Le carnet ouvert est allégé : une page jamais affichée n'a pas ses tracés, seulement leur
   * nombre. Ils sont lus avant la copie ; s'ils ne peuvent pas l'être, rien n'est copié plutôt
   * qu'une page vide.
   */
  const duplicate = useCallback(
    async (id: string, mode: DuplicateMode) => {
      const source = latest.current.pages.find((p) => p.id === id);
      if (!source || lockedRef.current) return;
      let base = latest.current;
      if (mode === 'full' && !source.strokes) {
        const read = await backend.getNotebookPages(page.id, [id]).catch(() => null);
        // Carnet fermé, ou passé en lecture seule (#646), pendant la lecture.
        if (!mounted.current || lockedRef.current) return;
        const strokes = read?.[id];
        // Lecture en échec, ou page inconnue du cœur alors qu'elle annonce des tracés.
        if (!read || (!strokes && strokeCount(source) > 0))
          return void toast(t('ink.pages.duplicateFailed'), 'error');
        // Relu après l'attente : les pages ont pu changer entre-temps.
        base = withLoadedStrokes(latest.current, { [id]: strokes ?? [] });
      }
      const result = duplicatePage(base, id, mode);
      if ('refused' in result) {
        // Page retirée pendant la lecture (`missing`) : il n'y a plus rien à copier ni à dire.
        if (result.refused !== 'missing')
          toast(
            t(result.refused === 'size' ? 'ink.pages.duplicateSize' : 'ink.pages.duplicateFailed'),
            'error',
          );
        return;
      }
      latest.current = result.notebook;
      setNotebook(result.notebook);
      setHistory((h) => ({ undo: [...h.undo.slice(-99), { added: result.pageId }], redo: [] }));
      persist(result.notebook, result.pageId);
      showPage(result.pageId, true);
    },
    [page.id, persist, showPage, t],
  );

  /* ── Annuler, rétablir : une page modifiée, une page dupliquée ───────── */

  const restore = (from: 'undo' | 'redo') => {
    const entry = history[from].at(-1);
    if (!entry) return;
    const forget = () => setHistory((h) => ({ ...h, [from]: h[from].slice(0, -1) }));
    // L'étape passe d'une pile à l'autre, sous sa forme inverse.
    const swap = (back: HistoryEntry) =>
      setHistory((h) =>
        from === 'undo'
          ? { undo: h.undo.slice(0, -1), redo: [...h.redo, back] }
          : { undo: [...h.undo, back], redo: h.redo.slice(0, -1) },
      );
    if ('added' in entry) {
      // Duplication annulée (#666) : la copie est retirée, gardée entière pour être rétablie.
      // Page supprimée depuis, ou restée seule dans le carnet : l'étape est oubliée.
      const result = takePage(latest.current, entry.added);
      if (!result) return forget();
      // La page d'avant (celle d'origine, sauf déplacement) : on y revient, et le focus la suit
      // s'il était sur la copie, pour ne pas retomber sur <body>.
      const near = result.taken.after ?? result.notebook.pages[0].id;
      const held = document.activeElement?.closest(
        `[data-page-id="${entry.added}"], [data-thumb="${entry.added}"]`,
      );
      swap({ taken: result.taken });
      if (held) focusAfter.current = focusPage(near) ? null : near;
      if (selectionRef.current?.pageId === entry.added) setSelection(null);
      latest.current = result.notebook;
      setNotebook(result.notebook);
      dirty.current.delete(entry.added);
      persist(result.notebook);
      showPage(near, false);
      return;
    }
    if ('taken' in entry) {
      // Duplication rétablie : la même page, avec ses identifiants et ce qu'elle portait.
      const next = putPageBack(latest.current, entry.taken);
      if (!next) return forget();
      const id = entry.taken.page.id;
      swap({ added: id });
      latest.current = next;
      setNotebook(next);
      // Ses tracés repartent au cœur, qui n'a plus sa ligne.
      persist(next, id);
      // Le focus la suit s'il était dans les pages ; un bouton de la barre garde le sien.
      const inPages =
        document.activeElement === document.body ||
        !!columnRef.current?.contains(document.activeElement);
      showPage(id, inPages);
      return;
    }
    const target = latest.current.pages.find((p) => p.id === entry.pageId);
    // Page supprimée depuis : l'étape est oubliée.
    if (!target) return forget();
    swap(snapshot(target));
    const next = setPageObjects(
      setPageStrokes(latest.current, entry.pageId, entry.strokes),
      entry.pageId,
      {
        images: entry.images ?? [],
        texts: entry.texts ?? [],
      },
    );
    latest.current = next;
    setNotebook(next);
    persist(next, entry.pageId);
  };
  // Touches et modificateurs exacts : Ctrl+Maj+Z rétablit (avant, il annulait).
  useShortcut('undo', () => restore('undo'));
  useShortcut('redo', () => restore('redo'));

  const moveTo = useCallback(
    (id: string, to: number) => {
      const next = movePage(latest.current, id, to);
      if (next === latest.current) return;
      setNotebook(next);
      persist(next);
    },
    [persist],
  );

  const remove = useCallback(
    async (id: string) => {
      const target = latest.current.pages.find((p) => p.id === id);
      if (!target || latest.current.pages.length <= 1) return;
      if (strokeCount(target) > 0) {
        const ok = await askConfirm({
          title: t('ink.pages.removeConfirm.title'),
          message: t('ink.pages.removeConfirm.message', { count: strokeCount(target) }),
          confirmLabel: t('ink.pages.remove'),
          danger: true,
        });
        if (!ok) return;
      }
      const next = removePage(latest.current, id);
      setNotebook(next);
      dirty.current.delete(id);
      persist(next);
    },
    [persist, t],
  );

  const setPaper = (paper: PaperStyle, paperColor: PaperColor) => {
    const next = setPagePaper(notebook, current.id, paper, paperColor);
    setNotebook(next);
    persist(next);
  };

  /* ── Décorations (#91), par page ─────────────────────────────────────── */

  const onDecorations = useCallback(
    (pageId: string, next: Decoration[]) => {
      const updated = setPageDecorations(latest.current, pageId, next);
      setNotebook(updated);
      persist(updated);
    },
    [persist],
  );
  const currentRef = useRef(current.id);
  useEffect(() => {
    currentRef.current = current.id;
  });
  /**
   * Milieu de la partie visible d'une page, en unités de page (hauteur seulement), gardé dans la
   * page d'après sa hauteur : une décoration ou une image ne se pose pas sous le bas d'une page
   * en paysage.
   */
  const visibleMiddle = useCallback(
    (pageId: string) => {
      const paperEl = columnRef.current
        ?.querySelector(`[data-page-id="${pageId}"]`)
        ?.getBoundingClientRect();
      const view = visibleArea();
      const { height } = pageSize(latest.current.pages.find((p) => p.id === pageId));
      return paperEl
        ? Math.min(height - 60, Math.max(60, (view.top + view.height / 2 - paperEl.top) / scale))
        : height / 3;
    },
    [scale],
  );
  // Enregistré une fois : le sélecteur de décorations reste ouvert quand le carnet se redessine
  // (un nouvel enregistrement à chaque rendu le refermait aussitôt).
  const placeDecoration = useRef<(choice: DecorChoice) => void>(() => undefined);
  useEffect(() => {
    placeDecoration.current = (choice) => {
      const pageId = currentRef.current;
      const target = latest.current.pages.find((p) => p.id === pageId);
      if (!target) return;
      const list = readDecorations(target.decorations);
      // Au milieu de la partie visible de la page en cours.
      const y = visibleMiddle(pageId);
      const x = PAGE_WIDTH / 2 + ((list.length % 5) - 2) * 40;
      onDecorations(pageId, [
        ...list,
        createDecoration(choice.type, choice.ref, choice.tone, { x, y }),
      ]);
    };
  });
  useEffect(() => {
    return useDecor.getState().register((choice) => placeDecoration.current(choice));
  }, []);

  /* ── Images (#107) : choisies, collées ou déposées ───────────────────── */

  const imageInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const addImages = useCallback(
    async (files: File[], pageId = currentRef.current) => {
      if (!files.length) return;
      setImporting(true);
      try {
        const added: PageImage[] = [];
        for (const file of files) {
          const { ref, ratio } = await importPageImage(file);
          const y = visibleMiddle(pageId) + added.length * 30;
          added.push(createImage(ref, ratio, { x: PAGE_WIDTH / 2 + added.length * 30, y }));
        }
        const target = latest.current.pages.find((p) => p.id === pageId);
        if (!target) return;
        onCommit(pageId, { images: [...readImages(target.images), ...added] });
        // Les images posées restent sélectionnées : on les place tout de suite au lasso.
        if (target.strokes) {
          setTool('lasso');
          setSelection({ pageId, ids: added.map((i) => i.id) });
        }
      } catch {
        toast(t('ink.objects.importFailed'), 'error');
      } finally {
        setImporting(false);
      }
    },
    [visibleMiddle, onCommit, t],
  );

  /* ── PDF à annoter (#108) : une page du carnet par page du PDF ─────────── */

  const pdfInput = useRef<HTMLInputElement>(null);
  const [pdfProgress, setPdfProgress] = useState<{ done: number; total: number } | null>(null);
  const addPdf = useCallback(
    async (file: File, afterId = currentRef.current) => {
      setPdfProgress({ done: 0, total: 0 });
      try {
        // pdf.js n'est chargé qu'ici, au premier PDF.
        const { importPdf } = await import('./pdfDocument');
        const pages = await importPdf(file, (done, total) => setPdfProgress({ done, total }));
        const [next, first] = insertPdfPages(latest.current, pages, afterId);
        setNotebook(next);
        for (const page of next.pages) if (page.pdf) dirty.current.add(page.id);
        persist(next);
        toast(t('ink.pdf.imported', { count: pages.length }), 'success');
        if (first) requestAnimationFrame(() => goTo(first));
      } catch (e) {
        const { PdfTooLarge } = await import('./pdfDocument');
        toast(t(e instanceof PdfTooLarge ? 'ink.pdf.tooLarge' : 'ink.pdf.unreadable'), 'error');
      } finally {
        setPdfProgress(null);
      }
    },
    [persist, goTo, t],
  );

  // Coller : une image du presse-papiers du système, sinon ce qui a été copié au lasso. Hors des
  // champs de saisie (une zone de texte en cours d'écriture colle son texte).
  const pasteRef = useRef(paste);
  useEffect(() => {
    pasteRef.current = paste;
  });
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (lockedRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      // Une autre vue (dialogue, autre panneau) a le focus : le carnet ne prend rien.
      if (target && target !== document.body && !target.closest?.('.notebook')) return;
      const files = imageFiles(event.clipboardData?.files);
      if (files.length) {
        event.preventDefault();
        void addImages(files);
      } else if (clipboard.current) {
        event.preventDefault();
        pasteRef.current();
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [addImages]);

  const setFont = (next: string) => {
    const updated = { ...latest.current, font: next };
    latest.current = updated;
    setNotebook(updated);
    persist(updated);
  };

  const paperLabel = PAPERS.find((p) => p.id === currentPaper)?.label ?? t('ink.paper');
  // Page que son PDF remplit (ADR 0022 §6) : son papier ne se voit plus, il n'y a rien à choisir.
  // Le sélecteur ouvert sur une autre page se referme en arrivant sur celle-ci : il changerait
  // un papier que l'on ne voit pas, et avec lui l'encre par défaut de la page.
  const paperLocked = pdfFillsPage(current);
  const paperReason = useId();
  if (paperLocked && paperMenu.anchor) paperMenu.close();
  // Place des pages qui ne sont pas montées, au-dessus et au-dessous de celles qui le sont :
  // lue dans la table (chacune des deux valeurs compte l'intervalle qui la sépare des pages
  // montées, que la colonne ajoute déjà).
  const pagesBefore = pageTop(table, range[0], scale, GAP);
  const pagesAfter = Math.max(
    0,
    pagesHeight(table, scale, GAP) - pageTop(table, range[1] + 1, scale, GAP) + GAP,
  );
  const shown = useMemo(
    () => notebook.pages.slice(range[0], range[1] + 1),
    [notebook.pages, range],
  );
  // Page d'arrivée d'un saut (#562) : elle prend le focus quand elle arrive à l'écran.
  useEffect(() => {
    const id = focusAfter.current;
    if (id && focusPage(id)) focusAfter.current = null;
  }, [shown, focusPage]);

  return (
    <div
      className="notebook"
      onKeyDown={(e) => {
        // Retour à la page d'où l'on vient (#562), hors d'un champ de saisie (Alt + ← y déplace
        // le curseur). Écouté ici et non sur la fenêtre : dans l'arbre, la touche range une page.
        if (!back || !matchesShortcut(e.nativeEvent, 'notebookBack')) return;
        if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return;
        e.preventDefault();
        goBack(back);
      }}
      onDragOver={(e) => {
        if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault();
      }}
      onDrop={(e) => {
        // Un glisser parti de la fenêtre n'est pas un import : WebKit y met l'image tirée (une
        // vignette de papier, dans sa fenêtre en portail mais dans l'arbre React du carnet) en
        // type `Files`. Le dépôt est pris, pour que le moteur n'en fasse rien d'autre.
        // Lecture seule (#646) : le fichier n'est ni ajouté ni laissé au moteur.
        if (draggedFromApp() || lockedRef.current) {
          e.preventDefault();
          return;
        }
        // Sur la page où le fichier tombe, sinon la page en cours.
        const pageId = (e.target as HTMLElement).closest<HTMLElement>('[data-page-id]')?.dataset
          .pageId;
        const [pdf] = pdfFiles(e.dataTransfer.files);
        if (pdf) {
          e.preventDefault();
          if (!pdfProgress) void addPdf(pdf, pageId);
          return;
        }
        const files = imageFiles(e.dataTransfer.files);
        if (!files.length) return;
        e.preventDefault();
        void addImages(files, pageId);
      }}
    >
      {awaiting && (
        <AwaitingJournalNotice pageId={page.id} title={page.title} message={t('ink.awaiting')} />
      )}
      {/* Astuce React : `inert` (React 19) retire la zone des clics et du clavier, sans la cacher
          ni la redessiner : le carnet se lit, la page défile, rien ne s'y écrit. */}
      <div
        ref={toolbarRef}
        // Grisée seulement quand l'attente est confirmée : pendant la question au moteur
        // (`null`), elle est déjà éteinte mais garde son allure, sans clignoter à l'ouverture.
        className={`ink-toolbar${awaiting ? ' awaiting' : ''}`}
        role="toolbar"
        aria-label={t('ink.toolbar')}
        inert={locked}
      >
        <button
          className={`icon-btn${stripOpen ? ' active' : ''}`}
          title={t('ink.pages.toggle')}
          aria-label={t('ink.pages.toggle')}
          aria-pressed={stripOpen}
          onClick={() => setStripOpen((o) => !o)}
        >
          <PanelLeft size={16} />
        </button>
        <div className="segmented">
          {tools.map(([id, Icon]) => (
            <button
              key={id}
              title={t(`ink.tools.${id}`)}
              aria-label={t(`ink.tools.${id}`)}
              className={tool === id ? 'active' : ''}
              onClick={() => chooseTool(id)}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
        {tool === 'eraser' ? (
          <div className="segmented" role="group" aria-label={t('ink.eraser.mode')}>
            {ERASER_MODES.map((mode) => (
              <button
                key={mode}
                className={eraser === mode ? 'active' : ''}
                aria-pressed={eraser === mode}
                title={t(`ink.eraser.${mode}Hint`)}
                onClick={() => setEraser(mode)}
              >
                {t(`ink.eraser.${mode}`)}
              </button>
            ))}
          </div>
        ) : tool === 'highlighter' ? (
          <div className="swatches">
            {HIGHLIGHTERS.map((c, i) => (
              <button
                key={c}
                className={`swatch highlight${highlight === c ? ' active' : ''}`}
                style={{ background: c }}
                aria-pressed={highlight === c}
                aria-label={t('ink.highlightColor', {
                  name: t(`ink.highlights.${HIGHLIGHTER_NAMES[i]}`),
                })}
                onClick={() => {
                  setHighlight(c);
                  restyle({ highlight: c });
                }}
              />
            ))}
          </div>
        ) : (
          <div className="swatches">
            {[defaultInk, ...INKS].map((c) => (
              <button
                key={c}
                className={`swatch${ink === c ? ' active' : ''}`}
                style={{ background: c }}
                aria-label={t('ink.color', { name: inkName(c, defaultInk, t) })}
                onClick={() => {
                  setColor(c === defaultInk ? null : c);
                  restyle({ color: c });
                }}
              />
            ))}
          </div>
        )}
        <div className="segmented">
          {SIZES.map((s) => (
            <button
              key={s}
              className={size === s ? 'active' : ''}
              onClick={() => {
                setSize(s);
                restyle({ size: s });
              }}
              aria-label={t('ink.size', { size: s })}
            >
              <span className="size-dot" style={{ width: s + 2, height: s + 2 }} />
            </button>
          ))}
        </div>
        {/* `aria-disabled` plutôt que `disabled` : le bouton éteint reste dans le parcours de Tab,
            garde son info-bulle et dit pourquoi à un lecteur d'écran (`aria-describedby`). Au
            doigt et au stylet, où aucune info-bulle ne s'affiche, l'appui donne le motif. */}
        <button
          className="btn small"
          onClick={paperLocked ? () => toast(t('ink.paperLocked'), 'info') : paperMenu.toggle}
          title={paperLocked ? t('ink.paperLocked') : t('ink.choosePaper')}
          aria-disabled={paperLocked || undefined}
          aria-describedby={paperLocked ? paperReason : undefined}
        >
          <ScrollText size={14} aria-hidden /> {paperLabel}
        </button>
        {paperLocked && (
          <span id={paperReason} className="sr-only">
            {t('ink.paperLocked')}
          </span>
        )}
        <PaperPicker
          paper={currentPaper}
          color={currentColor}
          anchor={paperMenu.anchor}
          onClose={paperMenu.close}
          onChange={setPaper}
        />
        <button
          className={`btn small${penOnly ? ' primary' : ''}`}
          title={t('ink.penOnlyHint')}
          aria-pressed={penOnly}
          onClick={() => setPenOnly((v) => !v)}
        >
          <Hand size={14} /> {t('ink.penOnly')}
        </button>
        {tool === 'text' && (
          <Select
            aria-label={t('ink.objects.font')}
            title={t('ink.objects.font')}
            value={font}
            options={NOTEBOOK_FONTS.map((f) => ({ value: f, label: t(`ink.fonts.${f}`) }))}
            onChange={setFont}
          />
        )}
        <button
          className="btn small"
          onClick={() => imageInput.current?.click()}
          disabled={importing}
          title={t('ink.objects.addImageHint')}
        >
          <ImagePlus size={14} aria-hidden /> {t('ink.objects.addImage')}
        </button>
        <button
          className="btn small"
          onClick={() => pdfInput.current?.click()}
          disabled={!!pdfProgress}
          title={t('ink.pdf.importHint')}
        >
          <FileText size={14} aria-hidden /> {t('ink.pdf.import')}
        </button>
        <input
          ref={pdfInput}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const [file] = pdfFiles(e.currentTarget.files);
            if (file) void addPdf(file);
            e.currentTarget.value = '';
          }}
        />
        {pdfProgress && (
          <span className="ink-progress" role="status">
            {t('ink.pdf.importing', { done: pdfProgress.done, total: pdfProgress.total || '…' })}
          </span>
        )}
        <input
          ref={imageInput}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
          multiple
          hidden
          onChange={(e) => {
            void addImages(imageFiles(e.currentTarget.files));
            e.currentTarget.value = '';
          }}
        />
        <button
          className={`btn small${shapes ? ' primary' : ''}`}
          aria-pressed={shapes}
          title={t('ink.shapes.hint')}
          onClick={() => setShapes((v) => !v)}
        >
          <Shapes size={14} aria-hidden /> {t('ink.shapes.label')}
        </button>
        <button
          className="btn small"
          onClick={() => useDecor.getState().openPicker()}
          title={t('decor.menu')}
        >
          <Sticker size={14} aria-hidden /> {t('decor.title')}
        </button>
        {selection && (
          <div className="segmented" role="group" aria-label={t('ink.lasso.actions')}>
            <button
              title={t('ink.lasso.copy')}
              aria-label={t('ink.lasso.copy')}
              onClick={() => onSelectionAction('copy')}
            >
              <Copy size={15} />
            </button>
            <button
              title={t('ink.lasso.duplicate')}
              aria-label={t('ink.lasso.duplicate')}
              onClick={() => onSelectionAction('duplicate')}
            >
              <CopyPlus size={15} />
            </button>
            {inkChosen && (
              <button
                title={t('ink.lasso.straightenHint')}
                aria-label={t('ink.lasso.straighten')}
                onClick={straightenSelection}
              >
                <PencilRuler size={15} />
              </button>
            )}
            <button
              title={t('ink.lasso.delete')}
              aria-label={t('ink.lasso.delete')}
              onClick={() => onSelectionAction('delete')}
            >
              <Trash2 size={15} />
            </button>
            {/* Astuce React : une `key` qui change remonte l'élément ; dans une zone
                `aria-live`, c'est un nœud neuf, donc relu même si son texte est le même. */}
            <span className="sr-only" aria-live="polite">
              <span key={straightened.n}>{straightened.text}</span>
            </span>
          </div>
        )}
        {canPaste && (
          <button
            className="icon-btn"
            title={t('ink.lasso.paste')}
            aria-label={t('ink.lasso.paste')}
            onClick={paste}
          >
            <ClipboardPaste size={16} />
          </button>
        )}
        <span className="spacer" />
        <div className="segmented ink-zoom" role="group" aria-label={t('ink.zoom.label')}>
          <button
            title={t('ink.zoom.out')}
            aria-label={t('ink.zoom.out')}
            onClick={() => zoomStep(-1)}
          >
            <ZoomOut size={15} />
          </button>
          <button
            title={t('ink.zoom.reset')}
            aria-label={t('ink.zoom.reset')}
            onClick={() => zoomTo(1)}
          >
            {Math.round(zoom * 100)} %
          </button>
          <button
            title={t('ink.zoom.in', { keys: shortcutText('notebookZoom', t) })}
            aria-label={t('ink.zoom.in', { keys: shortcutText('notebookZoom', t) })}
            onClick={() => zoomStep(1)}
          >
            <ZoomIn size={15} />
          </button>
        </div>
        {back && (
          <button
            className="icon-btn"
            onClick={() => goBack(back)}
            title={t('ink.links.back', {
              index: back.index + 1,
              keys: shortcutText('notebookBack', t),
            })}
            aria-label={t('ink.links.back', {
              index: back.index + 1,
              keys: shortcutText('notebookBack', t),
            })}
          >
            <CornerUpLeft size={16} />
          </button>
        )}
        <span className="faint ink-page-number" aria-live="polite">
          {t('ink.pages.label', { index: currentIndex + 1, total: pageCount })}
        </span>
        <button
          className="icon-btn"
          onClick={() => addPage(current.id)}
          title={t('ink.pages.insertAfter')}
          aria-label={t('ink.pages.insertAfter')}
        >
          <Plus size={16} />
        </button>
        <span className="ink-history">
          <button
            className="icon-btn"
            onClick={() => restore('undo')}
            disabled={!history.undo.length}
            title={t('ink.undo')}
            aria-label={t('ink.undo')}
          >
            <Undo2 size={16} />
          </button>
          <button
            className="icon-btn"
            onClick={() => restore('redo')}
            disabled={!history.redo.length}
            title={t('ink.redo')}
            aria-label={t('ink.redo')}
          >
            <Redo2 size={16} />
          </button>
        </span>
        <button
          className="icon-btn"
          onClick={clearPage}
          disabled={!current.strokes?.length}
          title={t('ink.clearPage')}
          aria-label={t('ink.clearPage')}
        >
          <Trash2 size={16} />
        </button>
      </div>

      {latency.stats && (
        <p className="ink-latency" aria-live="off">
          {t('ink.latency', {
            median: latency.stats.median.toFixed(1),
            p95: latency.stats.p95.toFixed(1),
            max: latency.stats.max.toFixed(1),
            count: latency.stats.count,
          })}
          {latency.stats.p95 > LATENCY_TARGET && <strong> · {t('ink.latencySlow')}</strong>}
        </p>
      )}
      <div className={`notebook-body${stripOpen ? ' with-strip' : ''}`} inert={locked}>
        {stripOpen && (
          <PageStrip
            notebook={notebook}
            current={current.id}
            onGo={goTo}
            onInsert={addPage}
            onDuplicate={(id, mode) => void duplicate(id, mode)}
            onMove={moveTo}
            onRemove={(id) => void remove(id)}
            onNeed={need}
          />
        )}
        <div ref={zoneRef} className="paper-viewport">
          <div
            ref={columnRef}
            className="notebook-pages"
            style={{ gap: GAP }}
            onPointerDownCapture={onTouchDown}
            onPointerMoveCapture={onTouchMove}
            onPointerUpCapture={onTouchUp}
            onPointerCancelCapture={onTouchUp}
          >
            {pagesBefore > 0 && <div style={{ height: pagesBefore - GAP }} aria-hidden />}
            {shown.map((p, i) => {
              const { paper, paperColor } = pagePaper(notebook, p);
              return (
                <NotebookPageView
                  key={p.id}
                  page={p}
                  paper={paper}
                  paperColor={paperColor}
                  scale={scale}
                  resolution={resolution}
                  visible
                  index={range[0] + i}
                  total={pageCount}
                  tool={tool}
                  ink={ink}
                  highlight={highlight}
                  size={size}
                  textSize={textSize}
                  font={font}
                  eraser={eraser}
                  shapes={shapes}
                  penOnly={penOnly}
                  onPen={onPen}
                  pinching={pinching}
                  onCommit={onCommit}
                  onDecorations={onDecorations}
                  onStrokeTime={onStrokeTime}
                  selected={selection?.pageId === p.id ? selection.ids : null}
                  onSelect={onSelect}
                  onSelectionAction={onSelectionAction}
                  onFollowLink={onFollowLink}
                />
              );
            })}
            {pagesAfter > 0 && <div style={{ height: pagesAfter - GAP }} aria-hidden />}
            <button
              type="button"
              className="btn notebook-add-page"
              onClick={() => addPage(notebook.pages[pageCount - 1].id)}
            >
              <Plus size={15} aria-hidden /> {t('ink.pages.add')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
