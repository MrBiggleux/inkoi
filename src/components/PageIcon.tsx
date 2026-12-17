import type { PageKind } from '@/lib/types';
import { isKnownKind } from '@/lib/pageKinds';
import { isImageIcon } from '@/lib/pageIcon';
import { EMOJI_BODY, EMOJI_FONT, emojiMetrics } from '@/lib/emojiMetrics';
import { kindInfo } from './kinds';

/** Part de la taille demandée que prend le dessin d'un émoji : celle des icônes de type à côté. */
const EMOJI_INK = 0.8;

/**
 * Émoji centré dans sa case, quelle que soit la police d'émojis du système : celle de Windows est
 * plus large et plus haute sur la ligne que celle de macOS, et venait toucher le titre dans
 * l'arborescence. Un texte SVG se pose sur une ligne de base exacte, que ni la police de
 * l'interface ni l'interligne ne déplacent.
 */
function EmojiIcon({ emoji, size }: { emoji: string; size: number }) {
  const { ink, x, y } = emojiMetrics();
  const box = size + 2;
  // Dessiné au corps de la mesure puis réduit par `viewBox` : sous macOS, l'avance et la ligne de
  // base d'un émoji changent avec son corps. `geometricPrecision` (base.css) garde ce corps.
  const side = (EMOJI_BODY * ink * box) / (size * EMOJI_INK);
  return (
    <svg
      className="page-emoji"
      viewBox={`0 0 ${side} ${side}`}
      style={{ width: box, height: box, fontFamily: EMOJI_FONT }}
    >
      <text
        x={side / 2 - x * EMOJI_BODY}
        y={side / 2 + y * EMOJI_BODY}
        fontSize={EMOJI_BODY}
        textAnchor="middle"
      >
        {emoji}
      </text>
    </svg>
  );
}

/** Image d'une icône (page, ou ligne de base dont l'image est une pièce jointe déjà résolue). */
export function IconImage({ src, size }: { src: string; size: number }) {
  return (
    <img
      className="page-icon-img"
      src={src}
      alt=""
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
    />
  );
}

/** Icône d'une page : son émoji ou son image s'il y en a une, sinon l'icône colorée de son type. */
export function PageIcon({
  kind,
  icon,
  size = 16,
}: {
  kind: PageKind;
  icon?: string | null;
  size?: number;
}) {
  if (isImageIcon(icon)) return <IconImage src={icon} size={size} />;
  if (icon) return <EmojiIcon emoji={icon} size={size} />;
  const Icon = kindInfo(kind).icon;
  return <Icon size={size} className={`kind-icon kind-${isKnownKind(kind) ? kind : 'unknown'}`} />;
}
