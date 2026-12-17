import { memo, type CSSProperties } from 'react';
import { shapeGeometry } from '@/features/diagram/shapes';
import { FONT_STACKS, type FontStack } from '@/features/theme/tokens';
import { useT } from '@/i18n';
import { isAttachmentId } from '@/lib/attachmentId';
import { useAttachmentUrl } from '@/lib/useAttachmentUrl';
import {
  byStack,
  DEFAULT_FONT_SIZE,
  objectBox,
  type BoardConnector,
  type BoardObject,
  type ConnectorEnd,
} from './model';

/*
 * Objets d'un tableau blanc, montés seulement près de l'écran (ADR 0023 § 6) : post-its, formes,
 * textes, images, cadres, connecteurs, et la boîte en pointillés d'un objet inconnu (§ 3). Ce lot
 * (W1.2) les affiche à leur place et ne les modifie pas : ils se créent et se changent au lot
 * W1.3. Tab passe de l'un à l'autre (§ 6), chacun dit ce qu'il est à un lecteur d'écran.
 *
 * Astuce React : chaque vue est en `memo` avec l'objet lu pour seule prop qui change (le même
 * objet tant que sa région n'est pas relue) ; un objet déjà monté ne se redessine pas quand
 * d'autres entrent à l'écran.
 */

/** Taille du texte d'un objet qui n'en porte pas, en unités du plan (14 : celle d'un diagramme). */
const FONT_SIZES: Record<BoardObject['kind'], number> = {
  note: 20,
  shape: 14,
  text: DEFAULT_FONT_SIZE,
  image: 14,
  frame: 16,
  unknown: 14,
};

const hueStyle = (hue: string | null) =>
  (hue ? { '--wb-hue': `var(--hue-${hue})` } : {}) as CSSProperties;

const fontOf = (raw: unknown): string | undefined =>
  typeof raw === 'string' && Object.hasOwn(FONT_STACKS, raw)
    ? FONT_STACKS[raw as FontStack]
    : undefined;

function Picture({ id }: { id: string }) {
  // Seul un identifiant de pièce jointe est demandé au moteur (ADR 0020) ; autre chose : un aplat.
  const url = useAttachmentUrl(isAttachmentId(id) ? id : undefined);
  return url ? <img src={url} alt="" draggable={false} /> : null;
}

const ObjectView = memo(function ObjectView({
  object,
  label,
}: {
  object: BoardObject;
  label: string;
}) {
  const { kind } = object;
  const style: CSSProperties = {
    left: object.x,
    top: object.y,
    width: object.width,
    height: object.height ?? undefined,
    // Taille du contenu, en unités du plan (comme `style.fontSize` d'un diagramme).
    fontSize: object.fontSize ?? FONT_SIZES[kind],
    fontFamily: kind === 'text' ? fontOf(object.raw.font) : undefined,
    transform: object.rotate ? `rotate(${object.rotate}deg)` : undefined,
    ...hueStyle(object.hue),
  };
  const classes = `wb-object ${kind}${object.hue ? ' tinted' : ''}${object.bold ? ' bold' : ''}`;
  const common = {
    className: classes,
    style,
    'data-id': object.id,
    tabIndex: -1,
    role: 'group',
    'aria-label': label,
  };
  if (kind === 'frame')
    return (
      <div {...common}>{object.text && <span className="wb-frame-title">{object.text}</span>}</div>
    );
  if (kind === 'image')
    return (
      <div {...common}>
        <Picture id={object.ref} />
      </div>
    );
  if (kind === 'shape' && object.height !== null) {
    const geometry = shapeGeometry(object.shape, object.width, object.height);
    const outline = [
      'wb-outline',
      geometry.ghost && 'ghost',
      geometry.dashed && 'dashed',
      !object.fill && 'hollow',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <div {...common}>
        <svg className="wb-shape" width={object.width} height={object.height} aria-hidden>
          <path className={outline} d={geometry.outline} />
          {geometry.solid && <path className="wb-solid" d={geometry.solid} />}
          {geometry.detail && <path className="wb-detail" d={geometry.detail} />}
        </svg>
        <span className="wb-text">{object.text}</span>
      </div>
    );
  }
  // Post-it, texte, et la boîte en pointillés d'un objet inconnu.
  return <div {...common}>{kind === 'unknown' ? null : object.text}</div>;
});

interface Anchor {
  x: number;
  y: number;
}

/** Bout d'un connecteur : le côté dit de l'objet s'il est lu ici, sinon son dernier point connu. */
function anchor(end: ConnectorEnd, find: (id: string) => BoardObject | null): Anchor | null {
  const object = end.item ? find(end.item) : null;
  if (!object) return end.point;
  const box = objectBox(object);
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  switch (end.side) {
    case 'top':
      return { x: cx, y: box.y0 };
    case 'bottom':
      return { x: cx, y: box.y1 };
    case 'left':
      return { x: box.x0, y: cy };
    case 'right':
      return { x: box.x1, y: cy };
    default:
      return end.point ?? { x: cx, y: cy };
  }
}

/** Direction d'un côté, pour courber ou couder le tracé en sortant de l'objet. */
const DIRECTION: Record<string, [number, number]> = {
  top: [0, -1],
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

function connectorPath(connector: BoardConnector, a: Anchor, b: Anchor): string {
  if (connector.path === 'straight') return `M${a.x},${a.y} L${b.x},${b.y}`;
  if (connector.path === 'step') {
    const mx = (a.x + b.x) / 2;
    return `M${a.x},${a.y} L${mx},${a.y} L${mx},${b.y} L${b.x},${b.y}`;
  }
  const reach = Math.max(24, Math.hypot(b.x - a.x, b.y - a.y) / 3);
  const [ax, ay] = DIRECTION[connector.from.side ?? ''] ?? [0, 0];
  const [bx, by] = DIRECTION[connector.to.side ?? ''] ?? [0, 0];
  return `M${a.x},${a.y} C${a.x + ax * reach},${a.y + ay * reach} ${b.x + bx * reach},${b.y + by * reach} ${b.x},${b.y}`;
}

const ConnectorView = memo(function ConnectorView({
  connector,
  fx,
  fy,
  tx,
  ty,
  label,
}: {
  connector: BoardConnector;
  /** Bouts du tracé, en nombres : des props stables pour `memo`. */
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  label: string;
}) {
  const from = { x: fx, y: fy };
  const to = { x: tx, y: ty };
  const marker = `wb-arrow-${connector.id}`;
  const start = connector.arrow === 'start' || connector.arrow === 'both';
  const end = connector.arrow === 'end' || connector.arrow === 'both';
  return (
    <svg
      className={`wb-connector${connector.dashed ? ' dashed' : ''}`}
      style={hueStyle(connector.hue)}
      role="img"
      aria-label={label}
    >
      <defs>
        <marker
          id={marker}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 Z" />
        </marker>
      </defs>
      <path
        d={connectorPath(connector, from, to)}
        markerStart={start ? `url(#${marker})` : undefined}
        markerEnd={end ? `url(#${marker})` : undefined}
      />
      {connector.label && (
        <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2} textAnchor="middle" dy="-6">
          {connector.label}
        </text>
      )}
    </svg>
  );
});

interface Props {
  objects: readonly BoardObject[];
  connectors: readonly BoardConnector[];
  /** Objet connu ici par son identifiant (bout d'un connecteur) ; `null` s'il n'est pas lu. */
  find: (id: string) => BoardObject | null;
}

export function ObjectsLayer({ objects, connectors, find }: Props) {
  const t = useT();
  /** Nom d'un objet pour un lecteur d'écran : son genre, suivi de son texte s'il en a un. */
  const named = (label: string, text: string) =>
    text ? t('whiteboard.objects.withText', { label, text }) : label;
  const items = [
    ...objects.map((object) => ({ object, connector: null, z: object.z, id: object.id })),
    ...connectors.map((connector) => ({
      object: null,
      connector,
      z: connector.z,
      id: connector.id,
    })),
  ].sort(byStack);
  return (
    <>
      {items.map(({ object, connector }) => {
        if (object)
          return (
            <ObjectView
              key={object.id}
              object={object}
              label={named(t(`whiteboard.objects.${object.kind}`), object.text)}
            />
          );
        const from = anchor(connector.from, find);
        const to = anchor(connector.to, find);
        // Un bout sans objet connu ni dernier point : rien à tracer.
        if (!from || !to) return null;
        return (
          <ConnectorView
            key={connector.id}
            connector={connector}
            fx={from.x}
            fy={from.y}
            tx={to.x}
            ty={to.y}
            label={named(t('whiteboard.objects.connector'), connector.label)}
          />
        );
      })}
    </>
  );
}
