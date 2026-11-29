import type { PageKind } from '@/lib/types';
import { isKnownKind } from '@/lib/pageKinds';
import { isImageIcon } from '@/lib/pageIcon';
import { isMac } from '@/lib/platform';
import { kindInfo } from './kinds';

/**
 * Taille de l'émoji par rapport à la case. Sous macOS, Apple Color Emoji avance d'environ 1,25 em :
 * à la taille du texte, l'émoji débordait de sa case et venait toucher le titre dans l'arborescence.
 * Réduit d'un cinquième, il y tient, comme l'émoji de Windows et de Linux à sa taille normale.
 */
const EMOJI_SCALE = isMac ? 0.8 : 1;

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
  if (icon) {
    const box = size + 2;
    return (
      <span
        className="page-emoji"
        style={{ fontSize: size * EMOJI_SCALE, width: box, height: box }}
      >
        {icon}
      </span>
    );
  }
  const Icon = kindInfo(kind).icon;
  return <Icon size={size} className={`kind-icon kind-${isKnownKind(kind) ? kind : 'unknown'}`} />;
}
