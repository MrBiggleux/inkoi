import { useEffect, useState, type CSSProperties } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { backend } from '@/lib/backend';
import type { PageKind } from '@/lib/types';
import { COVER_HEIGHT, COVER_WIDTH, strokeD, type BookCover } from './model';
import { Thumbnail } from './Thumbnail';

/** Adresses des images de couverture déjà résolues (pièces jointes), pour la séance. */
const urls = new Map<string, string>();

function useAttachmentUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(id ? (urls.get(id) ?? null) : null);
  useEffect(() => {
    if (!id || urls.has(id)) return;
    let cancelled = false;
    backend
      .attachmentUrl(id)
      .then((value) => {
        urls.set(id, value);
        if (!cancelled) setUrl(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id]);
  return id ? (url ?? urls.get(id) ?? null) : null;
}

export interface CoverFaceProps {
  cover: BookCover;
  title: string;
  kind: PageKind;
  icon: string | null;
  /** Page du livre : sa dernière page sert de couverture (`style: 'page'`). */
  pageId: string;
  updatedAt: string;
  pinned?: boolean;
  /** Décoration de l'épingle (le livre la passe, l'aperçu de l'éditeur non). */
  pin?: React.ReactNode;
}

/**
 * Face d'une couverture (#84, #85) : teinte et motif, image, dessin au stylet ou miniature de la
 * dernière page ; tranche, étiquette au titre, élastique ou marque-page selon le type.
 * Partagée par le livre de la bibliothèque et l'aperçu de l'éditeur de couverture.
 */
export function CoverFace({ cover, title, kind, icon, pageId, updatedAt, pin }: CoverFaceProps) {
  const image = useAttachmentUrl(cover.style === 'image' ? cover.image : undefined);
  const style = {
    '--book': cover.base,
    '--book-shade': cover.shade,
    '--book-label': cover.label,
    '--book-ink': cover.ink,
    ...(image && { backgroundImage: `url("${image}")` }),
  } as CSSProperties;
  const face = cover.style === 'color' ? `pattern-${cover.pattern}` : `face-${cover.style}`;
  return (
    <span className={`book-cover ${face}`} style={style} aria-hidden>
      {cover.style === 'drawing' && cover.drawing && (
        <svg
          className="book-drawing"
          viewBox={`0 0 ${COVER_WIDTH} ${COVER_HEIGHT}`}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {cover.drawing.map((stroke, i) => (
            <path
              key={i}
              d={strokeD(stroke.points)}
              stroke={stroke.color}
              strokeWidth={stroke.width}
            />
          ))}
        </svg>
      )}
      {cover.style === 'page' && (
        <span className="book-page">
          <Thumbnail id={pageId} kind={kind} updatedAt={updatedAt} />
        </span>
      )}
      <span className="book-label">{title}</span>
      <span className="book-kind">
        <PageIcon kind={kind} icon={icon} size={14} />
      </span>
      {pin}
    </span>
  );
}
