import { memo } from 'react';
import { IconImage, PageIcon } from '@/components/PageIcon';
import { useAttachmentUrl } from '@/features/portfolio/media';
import { isImageIcon } from '@/lib/pageIcon';
import { rowIconImage } from './rowLook';
import './rowIcon.css';

/**
 * Image d'une icône de ligne : une adresse s'affiche telle quelle, une pièce jointe est résolue
 * par le moteur. En attendant, la case garde sa place : le titre ne saute pas.
 *
 * Astuce React : composant à part pour que seule une icône image s'abonne à cette résolution ;
 * un emoji, le cas courant, ne monte aucun effet.
 */
export function RowIconImage({ image, size }: { image: string; size: number }) {
  const address = isImageIcon(image) ? image : undefined;
  const resolved = useAttachmentUrl(address ? undefined : image);
  const url = address ?? resolved;
  if (!url) return <span className="row-icon-wait" style={{ width: size, height: size }} />;
  return <IconImage src={url} size={size} />;
}

/**
 * Icône d'une ligne devant son titre (ADR 0021), dans toutes les vues. Sans icône : rien du tout,
 * aucune place réservée, et la ligne s'affiche comme avant.
 */
export const RowIcon = memo(function RowIcon({
  icon,
  size = 16,
}: {
  icon: string | null | undefined;
  size?: number;
}) {
  if (typeof icon !== 'string' || !icon) return null;
  const image = rowIconImage(icon);
  return (
    <span className="row-icon" aria-hidden>
      {image ? (
        <RowIconImage image={image} size={size} />
      ) : (
        <PageIcon kind="database" icon={icon} size={size} />
      )}
    </span>
  );
});
