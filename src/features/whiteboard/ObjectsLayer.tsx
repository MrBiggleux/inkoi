import { memo, type CSSProperties, type ReactNode } from 'react';
import '@/features/decor/decor.css';
import { BuiltinArt } from '@/features/decor/library';
import { TONE_VAR } from '@/features/decor/motifs';
import { linkPath } from '@/features/diagram/edgeGeometry';
import { compartments, shapeDef } from '@/features/diagram/library';
import { shapeGeometry } from '@/features/diagram/shapes';
import { FONT_STACKS, type FontStack } from '@/features/theme/tokens';
import { isAttachmentId } from '@/lib/attachmentId';
import { useAttachmentUrl } from '@/lib/useAttachmentUrl';
import { connectorAnchors, shownLabel, type Measure } from './connectors';
import {
  byStack,
  fontSizeOf,
  type BoardConnector,
  type BoardObject,
  type ConnectorEnd,
} from './model';
import { useConnectorName, useObjectName } from './objectName';
import { richCompartments } from './richText';
import { RichTextView } from './RichTextView';

/*
 * Objets d'un tableau blanc, montés seulement près de l'écran (ADR 0023 § 6) : post-its, formes,
 * textes, images, décorations, cadres, connecteurs, et la boîte en pointillés d'un objet inconnu (§ 3). Cette
 * couche les montre à leur place, sous l'encre, sans recevoir le pointeur : la sélection et ses
 * gestes sont au-dessus (`SelectionTools.tsx`), et l'objet en cours d'écriture y est monté à part
 * (`ObjectView` avec son champ). Chacun dit ce qu'il est à un lecteur d'écran.
 *
 * Formes (lot W1.4) : toute la bibliothèque des diagrammes (`diagram/library.ts`), avec la
 * disposition de texte de chaque forme (centré, sous la forme, en bandeau, en compartiments) et
 * son pictogramme. Un identifiant inconnu garde son repli : un rectangle.
 *
 * Connecteurs (lot W1.4) : le tracé des diagrammes (`linkPath`), entre les accroches de ses deux
 * objets tels qu'ils sont montrés (déplacés pendant un geste : le connecteur suit). Un bout dont
 * l'objet n'est pas lu ici va à son dernier point connu ; **disparu**, en pointillés (§ 3).
 *
 * Astuce React : chaque vue est en `memo` avec l'objet lu pour seule prop qui change (le même
 * objet tant que sa région n'est pas relue) ; un objet déjà monté ne se redessine pas quand
 * d'autres entrent à l'écran, ni quand un autre est déplacé. Un connecteur reçoit ses accroches en
 * nombres : seuls ceux de l'objet déplacé se redessinent.
 */

const hueStyle = (hue: string | null) =>
  (hue ? { '--wb-hue': `var(--hue-${hue})` } : {}) as CSSProperties;

const fontOf = (raw: unknown): string | undefined =>
  typeof raw === 'string' && Object.hasOwn(FONT_STACKS, raw)
    ? FONT_STACKS[raw as FontStack]
    : undefined;

function Picture({ id, bare }: { id: string; bare: boolean }) {
  // Seul un identifiant de pièce jointe est demandé au moteur (ADR 0020) ; autre chose : un aplat.
  const url = useAttachmentUrl(isAttachmentId(id) ? id : undefined);
  if (url)
    return <img src={url} className={bare ? 'decor-art' : undefined} alt="" draggable={false} />;
  // Sans plaque derrière elle, une image pas encore là ne laisserait rien voir : son contour.
  return bare ? <span className="decor-art decor-missing" /> : null;
}

export const ObjectView = memo(function ObjectView({
  object,
  label,
  editor,
}: {
  object: BoardObject;
  label: string;
  /** Champ de saisie du texte (ou du titre d'un cadre), à la place du texte affiché. */
  editor?: ReactNode;
}) {
  const { kind, rich } = object;
  // Sans mise en forme, un seul nœud de texte, comme avant (issue 703).
  const written = rich ? <RichTextView rich={rich} /> : object.text;
  const style: CSSProperties = {
    left: object.x,
    top: object.y,
    width: object.width,
    height: object.height ?? undefined,
    // Taille du contenu, en unités du plan (comme `style.fontSize` d'un diagramme).
    fontSize: fontSizeOf(object),
    fontFamily: kind === 'text' ? fontOf(object.raw.font) : undefined,
    transform: object.rotate ? `rotate(${object.rotate}deg)` : undefined,
    ...hueStyle(object.hue),
  };
  const classes = `wb-object ${kind}${object.hue ? ' tinted' : ''}${object.bold ? ' bold' : ''}${editor ? ' editing' : ''}`;
  const common = {
    className: classes,
    style,
    // L'objet en cours d'écriture est monté une seconde fois, au-dessus : un seul porte le nom.
    'data-id': editor ? undefined : object.id,
    tabIndex: editor ? undefined : -1,
    role: 'group',
    'aria-label': label,
  };
  if (kind === 'frame')
    return (
      <div {...common}>
        {editor ? (
          <span className="wb-frame-title">{editor}</span>
        ) : (
          object.text && <span className="wb-frame-title">{object.text}</span>
        )}
      </div>
    );
  if (kind === 'image')
    return (
      <div {...common} className={`${classes}${object.bare ? ' bare' : ''}`}>
        <Picture id={object.ref} bare={object.bare} />
      </div>
    );
  if (kind === 'decoration')
    // `decor-<genre>` : l'ombre du motif, réglée par `decor.css` comme sur une page de carnet.
    return (
      <div
        {...common}
        className={`${classes} decor-${object.decor}`}
        style={{ ...style, color: TONE_VAR[object.tone] }}
      >
        <BuiltinArt type={object.decor} motif={object.motif} />
      </div>
    );
  if (kind === 'shape' && object.height !== null) {
    // Forme de la bibliothèque des diagrammes : son contour, son pictogramme et la place de son
    // texte (`ShapeNode` fait de même pour un diagramme). Un identifiant inconnu : un rectangle.
    const def = shapeDef(object.shape);
    const geometry = shapeGeometry(object.shape, object.width, object.height);
    const Icon = def.layout === 'icon' ? def.icon : undefined;
    const pad = geometry.pad ?? {
      top: geometry.inset.y,
      right: geometry.inset.x,
      bottom: geometry.inset.y,
      left: geometry.inset.x,
    };
    const box = geometry.textBox;
    const outline = [
      'wb-outline',
      geometry.ghost && 'ghost',
      geometry.dashed && 'dashed',
      geometry.thick && 'thick',
      !object.fill && 'hollow',
    ]
      .filter(Boolean)
      .join(' ');
    const sections =
      def.layout !== 'compartments' || editor
        ? null
        : rich
          ? richCompartments(rich).map((part, n) => <RichTextView key={n} rich={part} />)
          : compartments(object.text);
    const content = sections ? (
      <span className="wb-compartments">
        {sections.map((section, n) => (
          <span key={n} className={`wb-compartment${n ? '' : ' title'}`}>
            {section}
          </span>
        ))}
      </span>
    ) : (
      (editor ?? written)
    );
    return (
      <div
        {...common}
        className={`${classes} layout-${def.layout}${def.underline ? ' underline' : ''}`}
        style={{ ...style, padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px` }}
      >
        <svg className="wb-shape" width={object.width} height={object.height} aria-hidden>
          <path className={outline} d={geometry.outline} />
          {geometry.solid && <path className="wb-solid" d={geometry.solid} />}
          {geometry.detail && <path className="wb-detail" d={geometry.detail} />}
        </svg>
        {Icon && (
          <Icon
            className="wb-pictogram"
            size={Math.max(16, Math.min(object.width, object.height) * 0.86)}
            strokeWidth={1.5}
            aria-hidden
          />
        )}
        {def.layout === 'below' || def.layout === 'icon' ? (
          <span className="wb-below">{content}</span>
        ) : box ? (
          <span
            className={`wb-slot${def.layout === 'band' ? ' vertical' : ''}`}
            style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
          >
            {content}
          </span>
        ) : sections ? (
          content
        ) : (
          <span className="wb-text">{content}</span>
        )}
      </div>
    );
  }
  // Post-it, texte, et la boîte en pointillés d'un objet inconnu.
  return <div {...common}>{kind === 'unknown' ? null : (editor ?? written)}</div>;
});

const ConnectorView = memo(function ConnectorView({
  connector,
  fx,
  fy,
  fdx,
  fdy,
  tx,
  ty,
  tdx,
  tdy,
  lost,
  label,
  editing,
}: {
  connector: BoardConnector;
  /** Accroches du tracé et leur direction, en nombres : des props stables pour `memo`. */
  fx: number;
  fy: number;
  fdx: number;
  fdy: number;
  tx: number;
  ty: number;
  tdx: number;
  tdy: number;
  /** Un bout a disparu (§ 3) : en pointillés, jusqu'à son dernier point connu. */
  lost: boolean;
  label: string;
  /** Son étiquette est en cours d'écriture, au-dessus de l'encre : elle n'est pas répétée ici. */
  editing: boolean;
}) {
  const link = linkPath(
    { x: fx, y: fy, dx: fdx, dy: fdy },
    { x: tx, y: ty, dx: tdx, dy: tdy },
    connector.path,
  );
  const marker = `wb-arrow-${connector.id}`;
  const start = connector.arrow === 'start' || connector.arrow === 'both';
  const end = connector.arrow === 'end' || connector.arrow === 'both';
  return (
    <svg
      className={`wb-connector${connector.dashed ? ' dashed' : ''}${lost ? ' lost' : ''}`}
      style={hueStyle(connector.hue)}
      role="img"
      aria-label={label}
      data-id={connector.id}
      tabIndex={-1}
    >
      {(start || end) && (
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
      )}
      <path
        d={link.d}
        markerStart={start ? `url(#${marker})` : undefined}
        markerEnd={end ? `url(#${marker})` : undefined}
      />
      {connector.label && !editing && (
        <text x={link.mid.x} y={link.mid.y} textAnchor="middle" dominantBaseline="central">
          {shownLabel(connector.label)}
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
  /** Hauteur affichée d'un texte : l'accroche de son côté du bas. */
  measure: Measure;
  /** Le bout n'a pas d'objet à suivre : il n'en vise aucun, ou le cœur dit qu'il a disparu. */
  loose: (end: ConnectorEnd) => boolean;
  /**
   * Objets montrés autrement qu'ils ne sont enregistrés, le temps d'un geste (déplacement,
   * redimensionnement, rotation) : rien n'est écrit avant sa fin.
   */
  moving?: ReadonlyMap<string, BoardObject> | null;
  /** Objet ou connecteur en cours d'écriture, monté au-dessus de l'encre : il n'est pas répété ici. */
  editing?: string | null;
}

export function ObjectsLayer({
  objects,
  connectors,
  find,
  measure,
  loose,
  moving,
  editing,
}: Props) {
  const name = useObjectName();
  const connectorName = useConnectorName();
  const shown = (object: BoardObject) => moving?.get(object.id) ?? object;
  const findShown = (id: string) => {
    const object = find(id);
    return object && shown(object);
  };
  const items = [
    ...objects
      .filter((object) => object.id !== editing)
      .map((object) => ({ object: shown(object), connector: null, z: object.z, id: object.id })),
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
        if (object) return <ObjectView key={object.id} object={object} label={name(object)} />;
        const anchors = connectorAnchors(connector, findShown, measure);
        // Un bout sans objet connu ni dernier point : rien à tracer.
        if (!anchors) return null;
        return (
          <ConnectorView
            key={connector.id}
            connector={connector}
            fx={anchors.from.x}
            fy={anchors.from.y}
            fdx={anchors.from.dx}
            fdy={anchors.from.dy}
            tx={anchors.to.x}
            ty={anchors.to.y}
            tdx={anchors.to.dx}
            tdy={anchors.to.dy}
            lost={loose(connector.from) || loose(connector.to)}
            label={connectorName(connector, findShown, loose)}
            editing={connector.id === editing}
          />
        );
      })}
    </>
  );
}
