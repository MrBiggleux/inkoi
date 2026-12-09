import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { DecorLayer } from '@/features/decor/DecorLayer';
import { readDecorations, type Decoration } from '@/features/decor/model';
import { FONT_STACKS } from '@/features/theme/tokens';
import { useT } from '@/i18n';
import type {
  InkPoint,
  InkStroke,
  InkTool,
  PaperColor,
  PaperStyle,
  NotebookPage,
} from '@/lib/types';
import { eraseArea, type EraserMode } from './eraser';
import {
  selectionBounds,
  strokesInLasso,
  transformStrokes,
  type Point,
  type Transform,
} from './lasso';
import { paletteOf, paperDataUri } from './paper';
import {
  createText,
  objectAt,
  objectsBounds,
  objectsInLasso,
  readImages,
  readTexts,
  removeObjects,
  transformImages,
  transformTexts,
  unionBounds,
  type NotebookFont,
  type PageImage,
  type TextBox,
} from './pageObjects';
import { PageObjects } from './PageObjectsLayer';
import { SelectionBox, type SelectionAction } from './SelectionBox';
import { recognizeShape } from './shapes';
import { pageSize, PAGE_WIDTH } from './pageSize';
import { drawStroke, paintOrder, strokeHit } from './strokes';
import { readPdfBackground } from './pdfBackground';
import { PdfLayer } from './PdfLayer';
import type { PdfBackground } from './pdfBackground';
import type { PdfLink } from './pdfLinks';
import { PdfLinksLayer } from './PdfLinksLayer';
import { fontMeasure } from './textMeasure';

/** `links` (#562) : suivre les liens du PDF en fond ; rien ne s'écrit dans ce mode. */
export type Tool = InkTool | 'eraser' | 'lasso' | 'text' | 'links';

/** Changement d'une page : tracés, images ou zones de texte (#107). */
export interface PagePatch {
  strokes?: InkStroke[];
  images?: PageImage[];
  texts?: TextBox[];
}

const ERASER_RADIUS = 10;
/** Bouton « gomme » à l'arrière de nombreux stylets (Surface Pen, Wacom…). */
const PEN_ERASER_BUTTON = 32;
/** Maintien immobile qui transforme le tracé en forme nette (#106). */
const HOLD_MS = 550;
/** Bougé toléré pendant le maintien, en pixels à l'écran (la main tremble un peu). */
const HOLD_TOLERANCE = 4;
/** Boucle du lasso plus petite que ça (unités de page) : c'est un toucher, qui prend l'objet dessous. */
const TAP = 8;

export interface PageViewProps {
  page: NotebookPage;
  paper: PaperStyle;
  paperColor: PaperColor;
  scale: number;
  /**
   * Échelle à laquelle les canevas sont dessinés : celle de l'affichage, sauf pendant que la zone
   * des pages change de largeur. Les canevas sont alors étirés par leur style, puis redessinés une
   * fois la largeur stable (#628).
   */
  resolution: number;
  /** Proche de l'écran : canevas et décorations montés ; sinon, le papier seul. */
  visible: boolean;
  index: number;
  total: number;
  tool: Tool;
  ink: string;
  /** Couleur du surligneur (#106). */
  highlight: string;
  size: number;
  /** Taille des lettres d'une nouvelle zone de texte (#107). */
  textSize: number;
  /** Police des zones de texte du carnet (#107). */
  font: NotebookFont;
  /** Gomme par tracé entier ou par zone (#106). */
  eraser: EraserMode;
  /** Formes reconnues après un maintien (#106). */
  shapes: boolean;
  penOnly: boolean;
  /** Premier stylet vu : le carnet active le rejet de la paume (#106). */
  onPen: () => void;
  /** Vrai pendant un geste à deux doigts (zoom) : aucun tracé ne commence ni ne continue. */
  pinching: { current: boolean };
  /** Enregistre un changement de la page (une étape d'annulation). */
  onCommit: (pageId: string, patch: PagePatch) => void;
  onDecorations: (pageId: string, decorations: Decoration[]) => void;
  onStrokeTime?: (timeStamp: number) => void;
  /** Tracés, images et textes sélectionnés au lasso sur cette page (#3, #107), `null` sinon. */
  selected: readonly string[] | null;
  onSelect: (pageId: string, ids: string[]) => void;
  onSelectionAction: (action: SelectionAction) => void;
  /** Lien du PDF en fond suivi sur cette page, en mode « Liens » (#562). */
  onFollowLink: (pageId: string, bg: PdfBackground, link: PdfLink) => void;
}

/**
 * Une page de carnet (#2) : papier, tracés validés (canevas redessiné quand ils changent) et tracé
 * en cours (seul redessiné pendant l'écriture, ADR 0007). Hors de l'écran, seul le papier reste :
 * un carnet de 200 pages ne garde que quelques canevas.
 *
 * La page se dessine à sa taille (`pageSize`, ADR 0022 §5) : sa hauteur, celle de son papier et
 * celle de ses canevas en viennent. Sa largeur, l'échelle et la conversion du pointeur en unités
 * sont les mêmes pour toutes les pages.
 *
 * Astuce React : `memo` ne redessine une page que si ses props changent ; les rappels venus du
 * carnet sont stables (`useCallback` avec des mises à jour fonctionnelles), sinon chaque tracé
 * redessinerait toutes les pages.
 */
export const NotebookPageView = memo(function NotebookPageView(props: PageViewProps) {
  const { page, paper, paperColor, scale, visible, index, total, tool, onFollowLink } = props;
  const t = useT();
  // Le même objet tant que la page garde son `size` : il sert de dépendance sans `useMemo`.
  const size = pageSize(page);
  const width = size.width * scale;
  const height = size.height * scale;
  // Page d'un PDF importé (#108), dessinée sous l'encre.
  const pdf = useMemo(() => readPdfBackground(page.pdf), [page.pdf]);
  // Papier à la taille de la page : étiré, son motif changerait de pas d'une page à l'autre.
  const paperUri = useMemo(() => paperDataUri(paper, paperColor, size), [paper, paperColor, size]);
  return (
    <section
      className="notebook-page"
      data-page-id={page.id}
      aria-label={t('ink.pages.label', { index: index + 1, total })}
      // Reçoit le focus après un saut par un lien ou un retour (#562) : il ne retombe pas sur <body>.
      tabIndex={-1}
      style={{ width, height }}
    >
      <img className="paper-bg" src={paperUri} alt="" draggable={false} />
      {pdf && <PdfLayer bg={pdf} page={size} active={visible} zoom={scale} />}
      {visible && <PageInk {...props} />}
      {/* Liens du PDF (#562) : au-dessus de l'encre, et seulement quand l'outil est « Liens ». */}
      {pdf && visible && tool === 'links' && (
        <PdfLinksLayer
          bg={pdf}
          page={size}
          pageId={page.id}
          scale={scale}
          onFollow={onFollowLink}
        />
      )}
      {!page.strokes && visible && <span className="page-loading" aria-hidden />}
    </section>
  );
});

function PageInk({
  page,
  paperColor,
  scale,
  resolution,
  tool,
  ink,
  highlight,
  size,
  textSize,
  font,
  eraser,
  shapes,
  penOnly,
  onPen,
  pinching,
  onCommit,
  onDecorations,
  onStrokeTime,
  selected,
  onSelect,
  onSelectionAction,
}: PageViewProps) {
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  // Hauteur de la page, en unités : celle des deux canevas et de ce qu'on y efface.
  const pageHeight = pageSize(page).height;
  // Gomme en cours : tracés restants, affichés avant d'être validés au relâchement.
  const [erased, setErased] = useState<InkStroke[] | null>(null);
  const strokes = erased ?? page.strokes;
  const drawing = useRef<{
    pointerId: number;
    pointerType: string;
    stroke: InkStroke | null;
    erasing: boolean;
    before: InkStroke[];
    /** Boucle du lasso en cours (#3). */
    lasso?: Point[];
    /** Maintien (#106) : point de départ, minuterie, et forme déjà posée. */
    hold?: { anchor: Point; timer: number };
    shaped?: boolean;
  } | null>(null);
  // Images et zones de texte (#107), mesurées dans la police du carnet.
  const measure = fontMeasure(font);
  const defaultInk = paletteOf(paperColor).defaultInk;
  const images = useMemo(() => readImages(page.images), [page.images]);
  const texts = useMemo(() => readTexts(page.texts, defaultInk), [page.texts, defaultInk]);
  const [editing, setEditing] = useState<TextBox | null>(null);

  // Sélection au lasso : ensemble, cadre et aperçu d'un geste (déplacer, pivoter…).
  const selection = useMemo(() => (selected?.length ? new Set(selected) : null), [selected]);
  const bounds = useMemo(
    () =>
      selection && page.strokes
        ? unionBounds(
            selectionBounds(page.strokes, selection),
            objectsBounds({ images, texts }, selection, measure),
          )
        : null,
    [selection, page.strokes, images, texts, measure],
  );
  const [preview, setPreview] = useState<Transform | null>(null);
  const moving = preview !== null;
  // Pendant un geste, les objets choisis suivent l'aperçu.
  const shownImages = useMemo(
    () => (preview && selection ? transformImages(images, selection, preview) : images),
    [preview, selection, images],
  );
  const shownTexts = useMemo(
    () => (preview && selection ? transformTexts(texts, selection, preview, measure) : texts),
    [preview, selection, texts, measure],
  );

  const setupCanvas = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return null;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(PAGE_WIDTH * resolution * dpr);
      canvas.height = Math.round(pageHeight * resolution * dpr);
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(resolution * dpr, 0, 0, resolution * dpr, 0, 0);
      return ctx;
    },
    [resolution, pageHeight],
  );
  /** Efface un canevas de la page, en entier. */
  const clear = useCallback(
    (ctx: CanvasRenderingContext2D | null | undefined) =>
      ctx?.clearRect(0, 0, PAGE_WIDTH, pageHeight),
    [pageHeight],
  );

  // Redessine les tracés validés quand ils changent ou au zoom. Pendant un geste sur une
  // sélection, elle quitte ce canevas : seul son aperçu est redessiné, sur le canevas du dessus.
  useEffect(() => {
    const ctx = setupCanvas(inkRef.current);
    if (!ctx) return;
    clear(ctx);
    // Le surligneur d'abord : il passe sous l'encre (#106).
    for (const stroke of paintOrder(strokes ?? []))
      if (!(moving && selection?.has(stroke.id))) drawStroke(ctx, stroke);
    setupCanvas(liveRef.current);
  }, [strokes, setupCanvas, clear, moving, selection]);
  useEffect(() => {
    const ctx = liveRef.current?.getContext('2d');
    if (!ctx || !preview || !selection || !page.strokes) return;
    clear(ctx);
    const chosen = page.strokes.filter((s) => selection.has(s.id));
    for (const stroke of paintOrder(transformStrokes(chosen, selection, preview)))
      drawStroke(ctx, stroke);
    return () => void clear(ctx);
  }, [preview, selection, page.strokes, clear]);

  /** Boucle du lasso, en pointillés à l'accent du thème. */
  const drawLasso = (points: Point[]) => {
    const canvas = liveRef.current!;
    const ctx = canvas.getContext('2d')!;
    clear(ctx);
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--accent').trim();
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  const toPoint = (event: PointerEvent): InkPoint => {
    const rect = liveRef.current!.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale,
      p: event.pointerType === 'pen' ? event.pressure : 0.5,
    };
  };

  /** Cercle de la gomme, pour voir ce qu'elle va prendre. */
  const drawEraser = (point: InkPoint) => {
    const canvas = liveRef.current!;
    const ctx = canvas.getContext('2d')!;
    clear(ctx);
    ctx.save();
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--text-muted').trim();
    ctx.beginPath();
    ctx.arc(point.x, point.y, ERASER_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  const eraseAt = (point: InkPoint) => {
    const current = drawing.current!;
    const base = current.erasing ? (erasedRef.current ?? []) : (page.strokes ?? []);
    // Par zone, seule la partie touchée part ; par tracé, tout le tracé touché.
    const remaining =
      eraser === 'area'
        ? eraseArea(base, point, ERASER_RADIUS)
        : base.filter((s) => !strokeHit(s, point, ERASER_RADIUS));
    const changed = remaining.length !== base.length || remaining.some((s, i) => s !== base[i]);
    if (changed || !current.erasing) {
      current.erasing = true;
      erasedRef.current = remaining;
      setErased(remaining);
    }
  };
  const erasedRef = useRef<InkStroke[] | null>(null);

  const stopHold = () => {
    const hold = drawing.current?.hold;
    if (hold) window.clearTimeout(hold.timer);
    if (drawing.current) drawing.current.hold = undefined;
  };

  /** Tracé tenu immobile : s'il ressemble à une forme, il devient cette forme, nette. */
  const armHold = (point: Point) => {
    const current = drawing.current!;
    stopHold();
    current.hold = {
      anchor: point,
      timer: window.setTimeout(() => {
        const stroke = drawing.current?.stroke;
        if (!stroke || drawing.current !== current) return;
        const shape = recognizeShape(stroke.points);
        if (!shape) return;
        stroke.points = shape.points;
        current.shaped = true;
        const ctx = liveRef.current!.getContext('2d')!;
        clear(ctx);
        drawStroke(ctx, stroke);
      }, HOLD_MS),
    };
  };

  // Une page qui se démonte en plein maintien ne laisse pas de minuterie derrière elle.
  useEffect(() => {
    const current = drawing;
    return () => {
      const hold = current.current?.hold;
      if (hold) window.clearTimeout(hold.timer);
    };
  }, []);

  const cancel = () => {
    stopHold();
    drawing.current = null;
    erasedRef.current = null;
    setErased(null);
    clear(liveRef.current?.getContext('2d'));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pen = event.pointerType === 'pen';
    if (pen) onPen();
    // Mode « Liens » (#562) : on navigue, aucun tracé ne commence, même sur une page sans PDF.
    if (tool === 'links') return;
    // Page pas encore lue : rien ne s'écrit par-dessus des tracés absents.
    if (!page.strokes || pinching.current) return;
    if (penOnly && !pen) return;
    // Rejet de la paume (#106) : la paume posée avant le stylet a commencé un tracé, le stylet
    // le remplace ; sinon, un second contact pendant un tracé est ignoré.
    if (drawing.current) {
      if (!(pen && drawing.current.pointerType !== 'pen')) return;
      cancel();
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPoint(event.nativeEvent);
    const erasing = tool === 'eraser' || (event.buttons & PEN_ERASER_BUTTON) !== 0;
    drawing.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      stroke: null,
      erasing: false,
      before: page.strokes,
    };
    if (tool === 'lasso' && !erasing) {
      drawing.current.lasso = [point];
      return;
    }
    if (erasing) {
      eraseAt(point);
      drawEraser(point);
      return;
    }
    drawing.current.stroke = {
      id: crypto.randomUUID(),
      tool: tool as InkTool,
      color: tool === 'highlighter' ? highlight : ink,
      size: tool === 'highlighter' ? size * 3 : size,
      points: [point],
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = drawing.current;
    // Un stylet qui survole la page suffit à le détecter.
    if (!current && event.pointerType === 'pen') onPen();
    if (!current || current.pointerId !== event.pointerId) return;
    // Deux doigts : c'est un zoom, le tracé commencé est abandonné.
    if (pinching.current) return cancel();
    // Les événements regroupés donnent tous les points captés (120-240 Hz pour un stylet).
    const events = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    if (current.lasso) {
      for (const e of events) current.lasso.push(toPoint(e));
      drawLasso(current.lasso);
      return;
    }
    if (!current.stroke) {
      events.forEach((e) => eraseAt(toPoint(e)));
      drawEraser(toPoint(event.nativeEvent));
      return;
    }
    // Forme posée : elle ne bouge plus jusqu'au relâchement.
    if (current.shaped) return;
    const points = current.stroke.points;
    for (const e of events) {
      const point = toPoint(e);
      const last = points[points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= 0.5) points.push(point);
    }
    // Seul le tracé en cours est redessiné : la page entière reste intacte.
    const ctx = liveRef.current!.getContext('2d')!;
    clear(ctx);
    drawStroke(ctx, current.stroke, false);
    onStrokeTime?.(event.timeStamp);
    // Le maintien repart dès que le stylet bouge vraiment.
    if (shapes) {
      const last = points[points.length - 1];
      const hold = current.hold;
      if (
        !hold ||
        Math.hypot(last.x - hold.anchor.x, last.y - hold.anchor.y) * scale > HOLD_TOLERANCE
      )
        armHold(last);
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = drawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    stopHold();
    drawing.current = null;
    clear(liveRef.current?.getContext('2d'));
    if (current.lasso) {
      const loop = current.lasso;
      const xs = loop.map((p) => p.x);
      const ys = loop.map((p) => p.y);
      const tap =
        Math.max(...xs) - Math.min(...xs) < TAP && Math.max(...ys) - Math.min(...ys) < TAP;
      // Un toucher prend l'image ou le texte dessous ; une boucle, tout ce qu'elle entoure.
      const hit = tap ? objectAt({ images, texts }, loop[0], measure) : null;
      onSelect(
        page.id,
        tap
          ? hit
            ? [hit]
            : []
          : [
              ...strokesInLasso(page.strokes ?? [], loop),
              ...objectsInLasso({ images, texts }, loop, measure),
            ],
      );
      return;
    }
    if (current.stroke) onCommit(page.id, { strokes: [...current.before, current.stroke] });
    else if (current.erasing && erasedRef.current)
      onCommit(page.id, { strokes: erasedRef.current });
    erasedRef.current = null;
    setErased(null);
  };

  // Décorations (#91) : en unités de page (largeur `PAGE_WIDTH`, comme l'encre).
  const decorations = useMemo(() => readDecorations(page.decorations), [page.decorations]);

  /* ── Zones de texte et images (#107) ──────────────────────────────────── */

  const onTextDone = (box: TextBox, text: string) => {
    setEditing(null);
    const exists = texts.some((b) => b.id === box.id);
    const kept = text.replace(/\s+$/, '');
    if (!exists) {
      if (kept) onCommit(page.id, { texts: [...texts, { ...box, text: kept }] });
    } else if (!kept) onCommit(page.id, { texts: removeObjects(texts, new Set([box.id])) });
    else if (kept !== box.text)
      onCommit(page.id, { texts: texts.map((b) => (b.id === box.id ? { ...b, text: kept } : b)) });
  };

  /** Geste au clavier sur un objet : autour de son centre exact. */
  const onObjectTransform = (id: string, t: Transform) => {
    const one = new Set([id]);
    const frame = objectsBounds({ images, texts }, one, measure);
    if (!frame) return;
    const origin = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    const image = images.find((i) => i.id === id);
    const at = { ...t, origin: image ? { x: image.x, y: image.y } : origin };
    onCommit(page.id, {
      images: transformImages(images, one, at),
      texts: transformTexts(texts, one, at, measure),
    });
  };
  const onObjectRemove = (id: string) => {
    const one = new Set([id]);
    onCommit(page.id, { images: removeObjects(images, one), texts: removeObjects(texts, one) });
  };

  return (
    <>
      <PageObjects
        images={shownImages}
        texts={shownTexts}
        scale={scale}
        fontFamily={FONT_STACKS[font]}
        textTool={tool === 'text' && !!page.strokes}
        // Changer d'outil retire le champ, qui enregistre son texte en partant.
        editing={tool === 'text' ? editing : null}
        locked={tool === 'links'}
        onCreate={(at) => setEditing(createText(at, ink, textSize))}
        onEdit={setEditing}
        onTextDone={onTextDone}
        onTransform={onObjectTransform}
        onRemove={onObjectRemove}
      />
      <canvas ref={inkRef} className="ink-layer" />
      <canvas
        ref={liveRef}
        className="ink-layer ink-live"
        style={{
          touchAction: penOnly ? 'pan-x pan-y' : 'none',
          // Outil texte : les clics vont aux zones de texte, sous l'encre. Liens : le doigt fait
          // défiler la page.
          pointerEvents: tool === 'text' || tool === 'links' ? 'none' : undefined,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          if (drawing.current?.pointerId === e.pointerId) cancel();
        }}
      />
      <DecorLayer
        decorations={decorations}
        scale={scale}
        onChange={(next) => onDecorations(page.id, next)}
      />
      {selection && bounds && page.strokes && (
        <SelectionBox
          // Nouvelle sélection : nouveau cadre (et le focus le suit).
          key={selected!.join('|')}
          bounds={bounds}
          scale={scale}
          count={selection.size}
          onPreview={setPreview}
          onCommit={(t) =>
            onCommit(page.id, {
              strokes: transformStrokes(page.strokes!, selection, t),
              images: transformImages(images, selection, t),
              texts: transformTexts(texts, selection, t, measure),
            })
          }
          onAction={onSelectionAction}
        />
      )}
    </>
  );
}
