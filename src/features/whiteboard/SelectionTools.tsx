import {
  AArrowDown,
  AArrowUp,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalJustifyCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowLeftFromLine,
  ArrowRightToLine,
  Ban,
  Bold,
  BringToFront,
  CircleDashed,
  CornerDownRight,
  Minus,
  MoveHorizontal,
  MoveLeft,
  MoveRight,
  Palette as PaletteIcon,
  PencilRuler,
  RotateCw,
  SendToBack,
  Slash,
  Spline,
  TextCursorInput,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Select } from '@/bestiaire/Select';
import { Popover, useAnchor } from '@/components/Popover';
import { TONES, type Tone } from '@/features/decor/model';
import { TONE_VAR } from '@/features/decor/motifs';
import type { DiagramHue } from '@/features/diagram/model';
import { IDENTITY } from '@/features/ink/lasso';
import type { SelectionAction } from '@/features/ink/SelectionBox';
import { useT } from '@/i18n';
import { isMac } from '@/lib/platform';
import { matchesShortcut } from '@/lib/shortcuts';
import type { ConnectorStyle, EndName } from './connectors';
import {
  fontSizeOf,
  LINE_HEIGHT,
  type BoardConnector,
  type BoardObject,
  type ConnectorArrow,
  type ConnectorPath,
} from './model';
import {
  centreOf,
  FONT_STEPS,
  FRAME_TITLE_GAP,
  hasText,
  heightOf,
  HUES,
  keepsRatio,
  resizeObject,
  STYLABLE,
  TEXT_FONTS,
  transformObject,
  type Alignment,
  type Handle,
  type ObjectStyle,
  type TextFont,
} from './objects';
import { richLinks, type RichLink } from './richText';
import { OpenLinks, TextTools } from './TextTools';
import { useTextTools } from './textSession';

/*
 * Ce qui se pose sur une sélection du tableau blanc (ADR 0023 § 7, lot W1.3) : le cadre d'un
 * objet seul, avec ses poignées, et la barre flottante. Une sélection de plusieurs choses garde
 * le cadre du lasso des carnets (`SelectionBox`), qui déplace, agrandit et tourne l'ensemble.
 *
 * Rien ne s'écrit pendant un geste : l'objet est montré déplacé (`onPreview`), et écrit une fois
 * à sa fin (`onCommit`).
 */

/** Marge autour de l'objet, en pixels à l'écran. */
const PAD = 4;
/** Pas du clavier, comme le cadre du lasso : déplacement (unités du plan), échelle, rotation. */
const STEP = 5;
const BIG_STEP = 20;
const SCALE_STEP = 1.1;
const TURN = Math.PI / 12;
/** En deçà (pixels), un geste sur l'objet est un toucher : il ouvre son texte. */
const TAP = 4;
/** Côté à l'écran (pixels) en deçà duquel les poignées du milieu de ce côté sont retirées. */
const CROWDED = 48;

const HANDLES: readonly (Handle & { name: string })[] = [
  { x: -1, y: -1, name: 'nw' },
  { x: 0, y: -1, name: 'n' },
  { x: 1, y: -1, name: 'ne' },
  { x: 1, y: 0, name: 'e' },
  { x: 1, y: 1, name: 'se' },
  { x: 0, y: 1, name: 's' },
  { x: -1, y: 1, name: 'sw' },
  { x: -1, y: 0, name: 'w' },
];

/** Poignées d'un type d'objet : toutes, les coins seuls (image, décoration), ou coins et côtés (texte). */
function handlesOf(object: BoardObject): readonly (Handle & { name: string })[] {
  if (object.kind === 'unknown') return [];
  if (keepsRatio(object.kind)) return HANDLES.filter((h) => h.x !== 0 && h.y !== 0);
  if (object.kind === 'text') return HANDLES.filter((h) => h.x !== 0);
  return HANDLES;
}

type Gesture =
  | { kind: 'move'; x: number; y: number; moved: boolean }
  | { kind: 'resize'; x: number; y: number; handle: Handle }
  | { kind: 'rotate'; angle: number };

interface ObjectBoxProps {
  object: BoardObject;
  /** Hauteur affichée d'un texte, en unités du plan ; `null` : celle que l'objet porte. */
  measured: number | null;
  /** Pixels à l'écran par unité du plan. */
  scale: number;
  label: string;
  /** Le texte de l'objet est en cours d'écriture : le focus est à son champ, pas au cadre. */
  writing: boolean;
  onPreview: (object: BoardObject | null) => void;
  onCommit: (object: BoardObject) => void;
  /** Ouvre le texte de l'objet (toucher, Entrée). */
  onEdit: () => void;
  /** Toucher sur une case à cocher ou un lien du texte ; vrai s'il a servi. */
  onTap: (event: ReactPointerEvent) => boolean;
  onAction: (action: SelectionAction) => void;
}

/**
 * Cadre d'un objet seul : glisser l'intérieur le déplace, un toucher ouvre son texte, les
 * poignées le redimensionnent (Maj : proportions gardées), celle du haut le fait pivoter (Maj :
 * par pas de 15°). Au clavier, une fois le cadre atteint (il prend le focus) : flèches pour
 * déplacer (Maj : grand pas), + et − pour la taille, [ et ] pour pivoter, Entrée pour écrire,
 * Suppr pour effacer, Échap pour désélectionner. Un objet inconnu (§ 3) ne se déplace ni ne se
 * modifie : seule sa boîte se supprime.
 */
export function ObjectBox({
  object,
  measured,
  scale,
  label,
  writing,
  onPreview,
  onCommit,
  onEdit,
  onTap,
  onAction,
}: ObjectBoxProps) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<BoardObject | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const fixed = object.kind === 'unknown';
  const now = shown ?? object;

  // La sélection prend le focus : le clavier agit tout de suite sur elle. Sauf quand on écrit
  // dans l'objet (il vient d'être posé) : le cadre prendrait le focus au champ, qui se fermerait.
  const quiet = useRef(writing);
  useEffect(() => {
    if (!quiet.current) box.current?.focus({ preventScroll: true });
  }, []);
  // Démonté en plein geste (outil changé, annulation) : l'aperçu s'arrête.
  useEffect(() => {
    return () => onPreview(null);
  }, [onPreview]);

  const centre = () => {
    const rect = box.current!.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };
  const begin = (event: ReactPointerEvent, next: Gesture) => {
    if (fixed || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    // Sur l'élément touché : le cadre d'un cadre ne reçoit pas le pointeur lui-même (son
    // intérieur le laisse passer), ses bords et ses poignées si.
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    gesture.current = next;
  };
  const preview = (next: BoardObject) => {
    setShown(next);
    onPreview(next);
  };

  const onMove = (event: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'rotate') {
      const c = centre();
      let angle = Math.atan2(event.clientY - c.y, event.clientX - c.x) - g.angle;
      if (event.shiftKey) angle = Math.round(angle / TURN) * TURN;
      preview(
        transformObject(
          object,
          { ...IDENTITY, angle, origin: centreOf(object, measured) },
          measured,
        ),
      );
      return;
    }
    const dx = (event.clientX - g.x) / scale;
    const dy = (event.clientY - g.y) / scale;
    if (g.kind === 'resize')
      return preview(resizeObject(object, g.handle, dx, dy, measured, event.shiftKey));
    if (!g.moved && Math.hypot(event.clientX - g.x, event.clientY - g.y) < TAP) return;
    g.moved = true;
    preview(transformObject(object, { ...IDENTITY, dx, dy }, measured));
  };

  const onUp = (event: ReactPointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    const done = shown;
    setShown(null);
    if (done) onCommit(done);
    onPreview(null);
    // Un toucher sans déplacement, sur l'objet déjà choisi : on écrit dedans.
    if (g.kind !== 'move' || g.moved || !hasText(object.kind)) return;
    if (event.type !== 'pointerup' || !onTap(event)) onEdit();
  };

  const origin = centreOf(object, measured);
  const move = (dx: number, dy: number) =>
    onCommit(transformObject(object, { ...IDENTITY, dx, dy }, measured));

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const mod = isMac ? event.metaKey : event.ctrlKey;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    let handled = true;
    if (event.key === 'Escape') onAction('clear');
    else if (event.key === 'Delete' || event.key === 'Backspace') onAction('delete');
    else if (fixed) handled = false;
    // Comme le cadre du lasso : ⌘/Ctrl + D duplique l'objet choisi.
    else if (matchesShortcut(event, 'duplicate')) onAction('duplicate');
    else if (arrows[event.key] && !event.altKey && !mod) move(...arrows[event.key]);
    else if (mod || event.altKey) handled = false;
    else if (event.key === 'Enter' || event.key === 'F2') {
      if (hasText(object.kind)) onEdit();
    } else if (event.key === '+' || event.key === '=')
      onCommit(transformObject(object, { ...IDENTITY, scale: SCALE_STEP, origin }, measured));
    else if (event.key === '-')
      onCommit(transformObject(object, { ...IDENTITY, scale: 1 / SCALE_STEP, origin }, measured));
    else if (event.key === ']')
      onCommit(transformObject(object, { ...IDENTITY, angle: TURN, origin }, measured));
    else if (event.key === '[')
      onCommit(transformObject(object, { ...IDENTITY, angle: -TURN, origin }, measured));
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const height = heightOf(now, measured);
  // Objet petit à l'écran : les poignées des côtés se confondraient avec celles des coins.
  const narrow = now.width * scale < CROWDED;
  const flat = height * scale < CROWDED;
  // Un cadre se prend par son bord ou son titre : son cadre de sélection suit son trait, sans
  // marge, et laisse passer le pointeur vers ce qu'il contient.
  const hollow = object.kind === 'frame';
  const pad = hollow ? 0 : PAD;
  const style: CSSProperties = {
    left: now.x * scale - pad,
    top: now.y * scale - pad,
    width: now.width * scale + pad * 2,
    height: height * scale + pad * 2,
    transform: now.rotate ? `rotate(${now.rotate}deg)` : undefined,
  };
  const titleHeight = (fontSizeOf(now) * LINE_HEIGHT + FRAME_TITLE_GAP) * scale;
  return (
    <div
      ref={box}
      className={`lasso-box wb-object-box${fixed ? ' fixed' : ''}${narrow ? ' narrow' : ''}${flat ? ' flat' : ''}${hollow ? ' hollow' : ''}`}
      style={style}
      role="group"
      tabIndex={0}
      aria-label={label}
      aria-describedby="wb-box-help"
      data-selected={object.id}
      onPointerDown={(e) => begin(e, { kind: 'move', x: e.clientX, y: e.clientY, moved: false })}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={onKeyDown}
    >
      <span id="wb-box-help" className="sr-only">
        {fixed ? t('whiteboard.selection.unknownHelp') : t('whiteboard.selection.keyboard')}
      </span>
      {hollow && (
        // Ce qui prend le pointeur sur un cadre : ses quatre bords et son titre, pas son intérieur.
        <>
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <span key={side} className={`wb-edge ${side}`} aria-hidden />
          ))}
          <span className="wb-edge title" style={{ height: titleHeight }} aria-hidden />
        </>
      )}
      {!fixed && object.kind !== 'frame' && (
        <span
          className="lasso-handle lasso-rotate"
          aria-hidden
          onPointerDown={(e) => {
            const c = centre();
            begin(e, { kind: 'rotate', angle: Math.atan2(e.clientY - c.y, e.clientX - c.x) });
          }}
        >
          <RotateCw size={12} />
        </span>
      )}
      {handlesOf(object).map((handle) => (
        <span
          key={handle.name}
          className={`lasso-handle wb-handle ${handle.name}`}
          aria-hidden
          onPointerDown={(e) => begin(e, { kind: 'resize', x: e.clientX, y: e.clientY, handle })}
        />
      ))}
    </div>
  );
}

const ALIGNMENTS: readonly [Alignment, LucideIcon][] = [
  ['left', AlignStartVertical],
  ['centre', AlignCenterVertical],
  ['right', AlignEndVertical],
  ['top', AlignStartHorizontal],
  ['middle', AlignCenterHorizontal],
  ['bottom', AlignEndHorizontal],
];

const PATHS: readonly [ConnectorPath, LucideIcon][] = [
  ['straight', Slash],
  ['step', CornerDownRight],
  ['curve', Spline],
];
const ARROWS: readonly [ConnectorArrow, LucideIcon][] = [
  ['none', Minus],
  ['start', MoveLeft],
  ['end', MoveRight],
  ['both', MoveHorizontal],
];
const END_ICONS: readonly [EndName, LucideIcon][] = [
  ['from', ArrowLeftFromLine],
  ['to', ArrowRightToLine],
];

export interface SelectionBarProps {
  /** Le texte d'un objet s'écrit : ses commandes remplacent celles de l'objet entier. */
  writing?: boolean;
  onOpenLink: (link: RichLink) => void;
  /** Objets choisis (les tracés n'ont pas de style à régler ici). */
  objects: readonly BoardObject[];
  /** Connecteurs choisis : tracé, flèche, pointillés, teinte. */
  connectors: readonly BoardConnector[];
  /** Nombre de choses à aligner (tracés et objets) : aligner en demande au moins deux. */
  count: number;
  onStyle: (style: ObjectStyle) => void;
  onConnector: (style: ConnectorStyle) => void;
  /** Un connecteur seul : écrire son étiquette, rattacher un bout à un autre objet. */
  onLabel?: () => void;
  onRelink?: (end: EndName) => void;
  onAlign: (how: Alignment) => void;
  /** Un tracé au moins est choisi : en faire la forme nette à laquelle il ressemble (#702). */
  onStraighten?: () => void;
  onStack: (at: 'front' | 'back') => void;
  onDelete: () => void;
}

/**
 * Barre flottante de la sélection (§ 7) : teinte (d'une décoration : un jeton du thème), contour
 * ou remplissage, police, taille, gras, aligner, redresser, devant ou derrière, supprimer. Chaque
 * commande n'apparaît que si un objet choisi a le champ qu'elle règle ; « Redresser » (#702), que
 * si un tracé est choisi. « Devant » et « Derrière » ne jouent qu'entre objets : l'encre se
 * dessine toujours au-dessus d'eux, et leurs noms le disent.
 *
 * Connecteurs (lot W1.4) : tracé (droit, à angles droits, courbe), flèche (aucune, au départ, à
 * l'arrivée, les deux), pointillés et teinte dès qu'un connecteur est choisi ; son étiquette et
 * ses deux bouts quand il est choisi seul.
 *
 * Pendant l'écriture d'un texte (issue 703), les commandes du texte (`TextTools`) prennent la place
 * de celles de l'objet entier ; sa teinte, sa police et sa taille restent.
 *
 * Une seule étape de tabulation pour toute la barre : les flèches passent d'une commande à
 * l'autre (motif « barre d'outils »).
 */
export function SelectionBar({
  writing = false,
  onOpenLink,
  objects,
  connectors,
  count,
  onStyle,
  onConnector,
  onLabel,
  onRelink,
  onAlign,
  onStraighten,
  onStack,
  onDelete,
}: SelectionBarProps) {
  const t = useT();
  const hues = useAnchor();
  const tones = useAnchor();
  const align = useAnchor();
  const bar = useRef<HTMLDivElement>(null);
  const known = objects.filter((o) => o.kind !== 'unknown');
  const can = (field: keyof ObjectStyle) => known.filter((o) => STYLABLE[o.kind].includes(field));
  const tinted = can('hue');
  const toned = can('tone');
  const shapes = writing ? [] : can('fill');
  const sized = can('fontSize');
  const bolds = writing ? [] : can('bold');
  const links = !writing && objects.length === 1 ? richLinks(objects[0].rich) : [];
  const fonts = can('font');
  const linked = connectors[0];
  const hue = (tinted[0] ?? linked)?.hue ?? null;
  const size = sized.length ? fontSizeOf(sized[0]) : 0;
  const stepSize = (by: 1 | -1) => {
    const next =
      by > 0 ? FONT_STEPS.find((s) => s > size) : [...FONT_STEPS].reverse().find((s) => s < size);
    if (next) onStyle({ fontSize: next });
  };
  const font = fonts[0]?.raw.font;
  const pickHue = (next: DiagramHue | null) => {
    onStyle({ hue: next });
    hues.close();
  };
  const pickTone = (next: Tone) => {
    onStyle({ tone: next });
    tones.close();
  };

  // Flèches : d'une commande à l'autre, sans sortir de la barre.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Texte en cours d'écriture : Échap y ramène, sans le fermer.
    if (writing && event.key === 'Escape' && !(event.target as Element).closest('.popover')) {
      event.preventDefault();
      event.stopPropagation();
      useTextTools.getState().handle?.focus();
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea')) return;
    // Dans l'ordre du document : un bouton de la barre, ou celui d'un groupe (`.segmented`).
    const items = [...(bar.current?.querySelectorAll<HTMLElement>('button') ?? [])].filter(
      (el) =>
        !(el as HTMLButtonElement).disabled &&
        (el.parentElement === bar.current || el.parentElement?.parentElement === bar.current),
    );
    const index = items.indexOf(target.closest('button') as HTMLElement);
    const next = items[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (index < 0 || !next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  };

  return (
    <div
      ref={bar}
      className="wb-bar"
      role="toolbar"
      aria-label={t('whiteboard.bar.label')}
      onKeyDown={onKeyDown}
      // La barre ne dessine pas : un clic sur elle ne commence aucun geste du canevas.
      onPointerDown={(event) => event.stopPropagation()}
      // Le texte en cours d'écriture garde le focus et sa sélection : un clic sur la barre ou dans
      // une de ses fenêtres (React y fait remonter l'évènement) ne le lui prend pas, sauf un champ.
      onMouseDown={(event) => {
        if (writing && !(event.target as Element).closest('input')) event.preventDefault();
      }}
    >
      {(tinted.length > 0 || linked) && (
        <>
          <button
            type="button"
            className={`icon-btn${hues.anchor ? ' active' : ''}`}
            title={t('whiteboard.bar.hue')}
            aria-label={t('whiteboard.bar.hue')}
            aria-haspopup="dialog"
            aria-expanded={!!hues.anchor}
            onClick={hues.toggle}
          >
            {hue ? (
              <span
                className="wb-hue-dot"
                style={{ '--wb-hue': `var(--hue-${hue})` } as CSSProperties}
                aria-hidden
              />
            ) : (
              <PaletteIcon size={16} aria-hidden />
            )}
          </button>
          <Popover anchor={hues.anchor} onClose={hues.close} placement="top-start">
            <div className="wb-hues" role="group" aria-label={t('whiteboard.bar.hue')}>
              <button
                type="button"
                className={`wb-hue none${hue === null ? ' active' : ''}`}
                title={t('whiteboard.hues.none')}
                aria-label={t('whiteboard.hues.none')}
                aria-pressed={hue === null}
                onClick={() => pickHue(null)}
              >
                <Ban size={14} aria-hidden />
              </button>
              {HUES.map((h) => (
                <button
                  key={h}
                  type="button"
                  className={`wb-hue${hue === h ? ' active' : ''}`}
                  style={{ '--wb-hue': `var(--hue-${h})` } as CSSProperties}
                  title={t(`whiteboard.hues.${h}`)}
                  aria-label={t(`whiteboard.hues.${h}`)}
                  aria-pressed={hue === h}
                  onClick={() => pickHue(h)}
                >
                  {/* Contraste élevé : les teintes s'effacent, leur nom reste (CSS). */}
                  <span className="wb-hue-name">{t(`whiteboard.hues.${h}`)}</span>
                </button>
              ))}
            </div>
          </Popover>
        </>
      )}
      {toned.length > 0 && (
        <>
          <button
            type="button"
            className={`icon-btn${tones.anchor ? ' active' : ''}`}
            title={t('whiteboard.bar.tone')}
            aria-label={t('whiteboard.bar.tone')}
            aria-haspopup="dialog"
            aria-expanded={!!tones.anchor}
            onClick={tones.toggle}
          >
            <span
              className="wb-hue-dot wb-tone"
              style={{ '--wb-hue': TONE_VAR[toned[0].tone] } as CSSProperties}
              aria-hidden
            />
          </button>
          <Popover anchor={tones.anchor} onClose={tones.close} placement="top-start">
            <div className="wb-hues" role="group" aria-label={t('whiteboard.bar.tone')}>
              {TONES.map((tone) => (
                <button
                  key={tone}
                  type="button"
                  className={`wb-hue wb-tone${toned[0].tone === tone ? ' active' : ''}`}
                  style={{ '--wb-hue': TONE_VAR[tone] } as CSSProperties}
                  title={t(`decor.tones.${tone}`)}
                  aria-label={t(`decor.tones.${tone}`)}
                  aria-pressed={toned[0].tone === tone}
                  onClick={() => pickTone(tone)}
                >
                  <span className="wb-hue-name">{t(`decor.tones.${tone}`)}</span>
                </button>
              ))}
            </div>
          </Popover>
        </>
      )}
      {linked && (
        <>
          <div className="segmented" role="group" aria-label={t('whiteboard.bar.path')}>
            {PATHS.map(([path, Icon]) => (
              <button
                key={path}
                type="button"
                className={linked.path === path ? 'active' : ''}
                title={t(`whiteboard.paths.${path}`)}
                aria-label={t(`whiteboard.paths.${path}`)}
                aria-pressed={linked.path === path}
                onClick={() => onConnector({ path })}
              >
                <Icon size={16} aria-hidden />
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label={t('whiteboard.bar.arrow')}>
            {ARROWS.map(([arrow, Icon]) => (
              <button
                key={arrow}
                type="button"
                className={linked.arrow === arrow ? 'active' : ''}
                title={t(`whiteboard.arrows.${arrow}`)}
                aria-label={t(`whiteboard.arrows.${arrow}`)}
                aria-pressed={linked.arrow === arrow}
                onClick={() => onConnector({ arrow })}
              >
                <Icon size={16} aria-hidden />
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`icon-btn${linked.dashed ? ' active' : ''}`}
            title={t('whiteboard.bar.dashed')}
            aria-label={t('whiteboard.bar.dashed')}
            aria-pressed={linked.dashed}
            onClick={() => onConnector({ dashed: !linked.dashed })}
          >
            <CircleDashed size={16} aria-hidden />
          </button>
        </>
      )}
      {onLabel && (
        <button
          type="button"
          className="icon-btn"
          title={t('whiteboard.bar.connectorLabel')}
          aria-label={t('whiteboard.bar.connectorLabel')}
          onClick={onLabel}
        >
          <TextCursorInput size={16} aria-hidden />
        </button>
      )}
      {onRelink &&
        END_ICONS.map(([end, Icon]) => (
          <button
            key={end}
            type="button"
            className="icon-btn"
            title={t(`whiteboard.bar.relink.${end}`)}
            aria-label={t(`whiteboard.bar.relink.${end}`)}
            onClick={() => onRelink(end)}
          >
            <Icon size={16} aria-hidden />
          </button>
        ))}
      {shapes.length > 0 && (
        <div className="segmented" role="group" aria-label={t('whiteboard.bar.fill')}>
          {([false, true] as const).map((fill) => (
            <button
              key={String(fill)}
              type="button"
              className={shapes[0].fill === fill ? 'active' : ''}
              aria-pressed={shapes[0].fill === fill}
              onClick={() => onStyle({ fill })}
            >
              {t(fill ? 'whiteboard.bar.filled' : 'whiteboard.bar.outline')}
            </button>
          ))}
        </div>
      )}
      {fonts.length > 0 && (
        <Select<TextFont>
          className="wb-bar-font"
          value={TEXT_FONTS.includes(font as TextFont) ? (font as TextFont) : 'inter'}
          options={TEXT_FONTS.map((f) => ({ value: f, label: t(`ink.fonts.${f}`) }))}
          title={t('whiteboard.bar.font')}
          onChange={(next) => onStyle({ font: next })}
        />
      )}
      {sized.length > 0 && (
        <>
          <button
            type="button"
            className="icon-btn"
            title={t('whiteboard.bar.smaller')}
            aria-label={t('whiteboard.bar.smaller')}
            disabled={size <= FONT_STEPS[0]}
            onClick={() => stepSize(-1)}
          >
            <AArrowDown size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t('whiteboard.bar.larger')}
            aria-label={t('whiteboard.bar.larger')}
            disabled={size >= FONT_STEPS[FONT_STEPS.length - 1]}
            onClick={() => stepSize(1)}
          >
            <AArrowUp size={16} aria-hidden />
          </button>
        </>
      )}
      {bolds.length > 0 && (
        <button
          type="button"
          className={`icon-btn${bolds[0].bold ? ' active' : ''}`}
          title={t('whiteboard.bar.bold')}
          aria-label={t('whiteboard.bar.bold')}
          aria-pressed={bolds[0].bold}
          onClick={() => onStyle({ bold: !bolds[0].bold })}
        >
          <Bold size={16} aria-hidden />
        </button>
      )}
      {writing && <TextTools onOpenLink={onOpenLink} />}
      {links.length > 0 && <OpenLinks links={links} onOpen={onOpenLink} />}
      {count > 1 && (
        <>
          <button
            type="button"
            className={`icon-btn${align.anchor ? ' active' : ''}`}
            title={t('whiteboard.bar.align')}
            aria-label={t('whiteboard.bar.align')}
            aria-haspopup="dialog"
            aria-expanded={!!align.anchor}
            onClick={align.toggle}
          >
            <AlignHorizontalJustifyCenter size={16} aria-hidden />
          </button>
          <Popover anchor={align.anchor} onClose={align.close} placement="top-start">
            <div className="wb-aligns" role="group" aria-label={t('whiteboard.bar.align')}>
              {ALIGNMENTS.map(([how, Icon]) => (
                <button
                  key={how}
                  type="button"
                  className="icon-btn"
                  title={t(`whiteboard.align.${how}`)}
                  aria-label={t(`whiteboard.align.${how}`)}
                  onClick={() => onAlign(how)}
                >
                  <Icon size={16} aria-hidden />
                </button>
              ))}
            </div>
          </Popover>
        </>
      )}
      {onStraighten && (
        <button
          type="button"
          className="icon-btn"
          title={t('ink.lasso.straightenHint')}
          aria-label={t('ink.lasso.straighten')}
          onClick={onStraighten}
        >
          <PencilRuler size={16} aria-hidden />
        </button>
      )}
      {!writing && (known.length > 0 || linked) && (
        <>
          <button
            type="button"
            className="icon-btn"
            title={t('whiteboard.bar.front')}
            aria-label={t('whiteboard.bar.front')}
            onClick={() => onStack('front')}
          >
            <BringToFront size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t('whiteboard.bar.back')}
            aria-label={t('whiteboard.bar.back')}
            onClick={() => onStack('back')}
          >
            <SendToBack size={16} aria-hidden />
          </button>
        </>
      )}
      {!writing && (
        <button
          type="button"
          className="icon-btn"
          title={t('whiteboard.bar.delete')}
          aria-label={t('whiteboard.bar.delete')}
          onClick={onDelete}
        >
          <Trash2 size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}
