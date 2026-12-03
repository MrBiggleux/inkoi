import { Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AttachmentRef } from '@/lib/attachments';
import { thumbKindOf } from '@/lib/attachmentLayout';
import { knownPdfThumbnail, pdfThumbnail } from '@/lib/pdfThumbnail';
import { useAttachmentAddress } from '@/lib/useAttachmentUrl';
import { useOnScreen } from './useOnScreen';

/** Première page d'un PDF joint, dessinée quand `visible`. */
function usePdfThumbnail(file: AttachmentRef | null, visible: boolean) {
  const id = file?.id ?? '';
  const [drawn, setDrawn] = useState<{ id: string; image: string | null } | null>(null);
  const image = drawn?.id === id ? drawn.image : knownPdfThumbnail(id);
  const wait = visible && !!file && !image && drawn?.id !== id;
  useEffect(() => {
    if (!wait) return;
    let wanted = true;
    pdfThumbnail(id, () => wanted)
      .then((found) => wanted && setDrawn({ id, image: found }))
      .catch(() => wanted && setDrawn({ id, image: null }));
    return () => {
      wanted = false;
    };
  }, [id, wait]);
  return { image, failed: drawn?.id === id && !drawn.image };
}

/**
 * Vignette d'une pièce jointe en carte : première page d'un PDF, image d'une vidéo, image elle-même.
 * Le fichier n'est lu que quand la carte arrive à l'écran. `onFail` : rien à montrer (fichier absent
 * ou illisible), la carte reprend son icône.
 */
export function AttachmentThumb({ file, onFail }: { file: AttachmentRef; onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const kind = thumbKindOf(file);
  const [loaded, setLoaded] = useState(false);
  const visible = useOnScreen(box, !loaded);
  // Adresse demandée au premier passage à l'écran, gardée ensuite : l'image ne s'efface pas en
  // défilant. Astuce React : `seen` s'ajuste pendant le rendu, sans effet ni rendu vide.
  const [seen, setSeen] = useState(false);
  if (visible && !seen) setSeen(true);
  const address = useAttachmentAddress(seen && kind !== 'pdf' ? file.id : null);
  const pdf = usePdfThumbnail(kind === 'pdf' ? file : null, visible);
  const failed = address.failed || pdf.failed;
  useEffect(() => {
    if (failed) onFail();
  }, [failed, onFail]);

  const image = kind === 'pdf' ? pdf.image : kind === 'image' ? address.url : null;
  return (
    <div
      ref={box}
      className={`link-thumb attachment-thumb thumb-${kind}${kind === 'video' ? ' video' : ''}`}
      aria-hidden
    >
      {image && (
        <img src={image} alt="" draggable={false} onLoad={() => setLoaded(true)} onError={onFail} />
      )}
      {kind === 'video' && address.url && (
        // `#t` : sans lui, WebKit ne montre aucune image tant que la lecture n'a pas commencé.
        <video
          src={`${address.url}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          tabIndex={-1}
          onLoadedData={() => setLoaded(true)}
          onError={onFail}
        />
      )}
      {kind === 'video' && (
        <span className="play">
          <Play size={20} fill="currentColor" />
        </span>
      )}
    </div>
  );
}
