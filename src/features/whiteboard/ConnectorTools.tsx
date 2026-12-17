import {
  useEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { linkPath, type Anchor, type Link } from '@/features/diagram/edgeGeometry';
import type { SelectionAction } from '@/features/ink/SelectionBox';
import { useT } from '@/i18n';
import { isMac } from '@/lib/platform';
import { matchesShortcut } from '@/lib/shortcuts';
import { endReach, ENDS, sideAnchor, type EndName } from './connectors';
import { SIDES, type BoardConnector, type BoardObject, type Side } from './model';
import { heightOf } from './objects';

/*
 * Ce qui se pose sur un connecteur du tableau blanc (ADR 0023 § 3 et § 7, lot W1.4), au-dessus de
 * l'encre : le cadre d'un connecteur choisi (son tracé souligné, une poignée par bout, son
 * étiquette en cours d'écriture) et le lien en train de se faire (`LinkGhost`).
 *
 * Rien ne s'écrit pendant un geste : un bout tiré se montre (`onEndDrag`), et le connecteur est
 * écrit une fois, quand le bout est lâché sur un objet. Lâché dans le vide, il revient.
 */

/** Pas du clavier pour un bout sans objet, comme le cadre d'un objet (unités du plan). */
const STEP = 5;
const BIG_STEP = 20;
/** En deçà (pixels), un appui sur une poignée de bout n'est pas un glisser : rien ne change. */
const TAP = 4;

export type EndDrag = 'move' | 'end' | 'cancel';

interface ConnectorBoxProps {
  connector: BoardConnector;
  /** Accroches du connecteur tel qu'il est montré, en unités du plan. */
  anchors: { from: Anchor; to: Anchor };
  /** Pixels à l'écran par unité du plan. */
  scale: number;
  label: string;
  /** Son étiquette est en cours d'écriture : le focus est à son champ, pas au cadre. */
  writing: boolean;
  /** Champ de l'étiquette, posé au milieu du tracé. */
  editor?: ReactNode;
  /** Un bout sans objet se déplace avec les flèches ; sinon le connecteur suit ses objets. */
  movable: boolean;
  onNudge: (dx: number, dy: number) => void;
  /** Ouvre l'étiquette (Entrée, F2). */
  onEdit: () => void;
  onAction: (action: SelectionAction) => void;
  /** Poignée d'un bout tirée, lâchée ou abandonnée ; `at` : le pointeur. */
  onEndDrag: (
    end: EndName,
    phase: EndDrag,
    at: { clientX: number; clientY: number } | null,
  ) => void;
  /**
   * Un appui sur une poignée, sans glisser : il est pour ce qui est dessous. Au doigt, la zone
   * d'une poignée (44 px) couvre une partie de l'objet relié ; elle ne doit pas le rendre
   * impossible à toucher.
   */
  onTapThrough: (at: { clientX: number; clientY: number; pointerType: string }) => void;
  /**
   * Un bout est tiré : le lien en cours montre où il va. Le cadre reste monté (la poignée garde le
   * pointeur jusqu'au relâchement), mais ne se voit plus.
   */
  dragging?: boolean;
}

/**
 * Cadre d'un connecteur choisi. Il n'a pas de boîte : son tracé est souligné, et chaque bout a
 * sa poignée, que l'on tire vers un autre objet. Seules les poignées et l'étiquette prennent le
 * pointeur : ce qui est sous le tracé reste à portée.
 *
 * Au clavier, une fois le cadre atteint (il prend le focus) : Entrée pour écrire l'étiquette,
 * Suppr pour effacer, Échap pour désélectionner, ⌘/Ctrl + D pour dupliquer ; les flèches
 * déplacent un bout sans objet. Tracé, flèche et bouts se règlent dans la barre de la sélection.
 */
export function ConnectorBox({
  connector,
  anchors,
  scale,
  label,
  writing,
  editor,
  movable,
  onNudge,
  onEdit,
  onAction,
  onEndDrag,
  onTapThrough,
  dragging = false,
}: ConnectorBoxProps) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ end: EndName; x: number; y: number; moved: boolean } | null>(null);
  // La sélection prend le focus, sauf quand on écrit l'étiquette : le cadre le prendrait au champ.
  const quiet = useRef(writing);
  useEffect(() => {
    if (!quiet.current) box.current?.focus({ preventScroll: true });
  }, []);

  const link = linkPath(anchors.from, anchors.to, connector.path);
  // Connecteur court à l'écran : les zones de toucher des deux bouts ne se recouvrent pas.
  const reach = endReach(
    Math.hypot(anchors.to.x - anchors.from.x, anchors.to.y - anchors.from.y) * scale,
  );

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Une touche tapée dans l'étiquette est du texte : ni Entrée, ni Suppr, ni Retour arrière ne
    // sont des commandes du connecteur (le champ est posé dans ce cadre).
    if ((event.target as HTMLElement).closest('input, textarea')) return;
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
    else if (matchesShortcut(event, 'duplicate')) onAction('duplicate');
    else if (arrows[event.key] && !event.altKey && !mod) {
      // Sans bout libre, rien ne bouge ; la touche est prise quand même, pour que la vue ne
      // parte pas sous un connecteur choisi.
      if (movable) onNudge(...arrows[event.key]);
    } else if (mod || event.altKey) handled = false;
    else if (event.key === 'Enter' || event.key === 'F2') onEdit();
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const handle = (end: EndName) => {
    const at = anchors[end];
    const begin = (event: ReactPointerEvent) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
      drag.current = { end, x: event.clientX, y: event.clientY, moved: false };
    };
    const move = (event: ReactPointerEvent) => {
      const d = drag.current;
      if (!d || d.end !== end) return;
      if (!d.moved && Math.hypot(event.clientX - d.x, event.clientY - d.y) < TAP) return;
      d.moved = true;
      onEndDrag(end, 'move', event);
    };
    const finish = (event: ReactPointerEvent, phase: EndDrag) => {
      const d = drag.current;
      if (!d || d.end !== end) return;
      drag.current = null;
      // Un simple appui ne change rien au connecteur : il passe à ce qui est dessous.
      if (d.moved) onEndDrag(end, phase, phase === 'end' ? event : null);
      else if (phase === 'end') onTapThrough(event);
    };
    return (
      <span
        key={end}
        className={`lasso-handle wb-end ${end}`}
        style={
          {
            left: at.x * scale,
            top: at.y * scale,
            '--wb-end-reach': `${reach}px`,
          } as CSSProperties
        }
        aria-hidden
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={(event) => finish(event, 'end')}
        onPointerCancel={(event) => finish(event, 'cancel')}
      />
    );
  };

  return (
    <div
      ref={box}
      className={`wb-connector-box${dragging ? ' dragging' : ''}`}
      role="group"
      tabIndex={0}
      aria-label={label}
      aria-describedby="wb-connector-help"
      data-selected={connector.id}
      onKeyDown={onKeyDown}
    >
      <span id="wb-connector-help" className="sr-only">
        {t('whiteboard.connector.keyboard')}
      </span>
      <svg className="wb-connector-trace" aria-hidden>
        <g transform={`scale(${scale})`}>
          <path d={link.d} />
        </g>
      </svg>
      {ENDS.map(handle)}
      {editor && (
        <div
          className="wb-label-edit"
          style={{ left: link.mid.x * scale, top: link.mid.y * scale }}
        >
          {editor}
        </div>
      )}
    </div>
  );
}

interface LinkGhostProps {
  /** Tracé du lien en cours ; `null` : pas encore de bout à montrer. */
  link: Link | null;
  /** Objets reliés : celui d'où part le lien, et celui qu'il vise s'il y en a un. */
  source: BoardObject | null;
  target: BoardObject | null;
  /** Côté choisi sur l'objet visé ; `null` : celui qui fait face. */
  side: Side | null;
  measure: (object: BoardObject) => number | null;
  scale: number;
}

/**
 * Lien en train de se faire (outil Connecteur, bout tiré, ou choix au clavier) : son tracé, le
 * contour de l'objet d'où il part et de celui qu'il vise, et les quatre accroches de ce dernier.
 * Lâcher le bout sur une accroche choisit ce côté ; ailleurs sur l'objet, le côté suivra l'autre
 * bout.
 */
export function LinkGhost({ link, source, target, side, measure, scale }: LinkGhostProps) {
  const outline = (object: BoardObject, kind: string) => {
    const height = heightOf(object, measure(object));
    return (
      <span
        key={kind}
        className={`wb-link-object ${kind}`}
        style={{
          left: object.x * scale,
          top: object.y * scale,
          width: object.width * scale,
          height: height * scale,
          transform: object.rotate ? `rotate(${object.rotate}deg)` : undefined,
        }}
      />
    );
  };
  return (
    <div className="wb-link-ghost" aria-hidden>
      {source && outline(source, 'source')}
      {target && outline(target, 'target')}
      {link && (
        <svg className="wb-connector-trace">
          <g transform={`scale(${scale})`}>
            <path d={link.d} />
          </g>
        </svg>
      )}
      {target &&
        SIDES.map((name) => {
          const at = sideAnchor(target, name, measure(target));
          return (
            <span
              key={name}
              className={`wb-link-dot${side === name ? ' active' : ''}`}
              style={{ left: at.x * scale, top: at.y * scale }}
            />
          );
        })}
    </div>
  );
}
