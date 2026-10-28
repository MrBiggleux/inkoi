import { ImageUp, Link2, Move, Palette, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { imageToDataUrl, pickImageFile } from '@/lib/files';
import type { PageCover as Cover } from '@/lib/types';
import { toast } from '@/store/toasts';
import { COVER_COLORS, coverStyle, GRADIENTS, isSafeImage } from './covers';
import './cover.css';

type Tab = 'gallery' | 'upload' | 'link';

interface CoverPickerProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  onPick: (cover: Cover | null) => void;
  current: Cover | null;
}

/** Choix d'une couverture : dégradés et couleurs, image importée ou lien vers une image. */
export function CoverPicker({ anchor, onClose, onPick, current }: CoverPickerProps) {
  const [tab, setTab] = useState<Tab>('gallery');
  const [url, setUrl] = useState(
    current?.type === 'image' && current.value.startsWith('https:') ? current.value : '',
  );
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const pick = (cover: Cover | null) => {
    onPick(cover);
    onClose();
  };

  const importImage = async (file: Blob | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast("Ce fichier n'est pas une image.", 'error');
    setBusy(true);
    try {
      pick({ type: 'image', value: await imageToDataUrl(file), y: 50 });
    } catch {
      toast('Impossible de lire cette image.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void importImage(event.dataTransfer.files[0] ?? null);
  };

  const submitLink = () => {
    const value = url.trim();
    if (!isSafeImage(value)) return toast("Indiquez l'adresse https:// d'une image.", 'error');
    pick({ type: 'image', value, y: 50 });
  };

  const isCurrent = (type: Cover['type'], value: string) =>
    current?.type === type && current.value === value;

  return (
    <Popover anchor={anchor} onClose={onClose} className="cover-picker" placement="bottom-end">
      <div className="cover-tabs" role="tablist">
        {(
          [
            ['gallery', 'Galerie', Palette],
            ['upload', 'Importer', ImageUp],
            ['link', 'Lien', Link2],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'active' : ''}
            onClick={() => setTab(id)}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
        <span className="spacer" />
        {current && (
          <button className="cover-remove" onClick={() => pick(null)}>
            Retirer
          </button>
        )}
      </div>

      {tab === 'gallery' && (
        <div className="cover-gallery">
          <p className="cover-label">Dégradés</p>
          <div className="cover-grid">
            {GRADIENTS.map((g) => (
              <button
                key={g.id}
                className={`cover-tile${isCurrent('gradient', g.id) ? ' active' : ''}`}
                style={{ background: g.css }}
                title={g.name}
                aria-label={`Dégradé ${g.name}`}
                onClick={() => pick({ type: 'gradient', value: g.id })}
              />
            ))}
          </div>
          <p className="cover-label">Couleurs</p>
          <div className="cover-grid colors">
            {COVER_COLORS.map((c) => (
              <button
                key={c}
                className={`cover-tile${isCurrent('color', c) ? ' active' : ''}`}
                style={{ background: c }}
                aria-label={`Couleur ${c}`}
                onClick={() => pick({ type: 'color', value: c })}
              />
            ))}
          </div>
        </div>
      )}

      {tab === 'upload' && (
        <div
          className={`cover-drop${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <ImageUp size={26} />
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => void importImage(await pickImageFile())}
          >
            {busy ? 'Préparation…' : 'Choisir une image…'}
          </button>
          <p className="faint">
            ou glissez-la ici. Elle est réduite puis enregistrée avec la page, et reste disponible
            hors ligne.
          </p>
        </div>
      )}

      {tab === 'link' && (
        <form
          className="cover-link"
          onSubmit={(e) => {
            e.preventDefault();
            submitLink();
          }}
        >
          <input
            className="input"
            autoFocus
            placeholder="https://…/photo.jpg"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button className="btn primary" type="submit">
            Valider
          </button>
          <p className="faint">
            Fonctionne avec n'importe quelle image publique (Unsplash, Wikimedia…). Elle sera
            rechargée depuis le web.
          </p>
        </form>
      )}
    </Popover>
  );
}

/** Bandeau de couverture en haut de la page, avec changement et repositionnement. */
export function PageCover({
  cover,
  onChange,
}: {
  cover: Cover;
  onChange: (cover: Cover | null) => void;
}) {
  const picker = useAnchor();
  const banner = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; from: number } | null>(null);
  // Position en cours d'ajustement ; `null` hors repositionnement.
  const [draftY, setDraftY] = useState<number | null>(null);
  const repositioning = draftY !== null;

  const onPointerDown = (event: PointerEvent) => {
    if (!repositioning) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, from: draftY };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current || !banner.current) return;
    // Glisser vers le bas fait descendre l'image, donc montre davantage son haut.
    const delta = ((event.clientY - drag.current.startY) / banner.current.clientHeight) * 100;
    setDraftY(Math.min(100, Math.max(0, drag.current.from - delta)));
  };

  return (
    <motion.div
      ref={banner}
      className={`page-cover${repositioning ? ' repositioning' : ''}`}
      style={coverStyle(repositioning ? { ...cover, y: draftY } : cover)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
    >
      {repositioning ? (
        <>
          <span className="cover-hint">
            <Move size={14} /> Faites glisser l'image pour la repositionner
          </span>
          <div className="cover-actions visible">
            <button
              onClick={() => {
                onChange({ ...cover, y: Math.round(draftY) });
                setDraftY(null);
              }}
            >
              Enregistrer
            </button>
            <button onClick={() => setDraftY(null)}>Annuler</button>
          </div>
        </>
      ) : (
        <div className={`cover-actions${picker.anchor ? ' visible' : ''}`}>
          <button onClick={picker.toggle}>Changer la couverture</button>
          {cover.type === 'image' && (
            <button onClick={() => setDraftY(cover.y ?? 50)}>Repositionner</button>
          )}
          <button
            title="Retirer la couverture"
            aria-label="Retirer la couverture"
            onClick={() => onChange(null)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
      <CoverPicker
        anchor={picker.anchor}
        onClose={picker.close}
        onPick={onChange}
        current={cover}
      />
    </motion.div>
  );
}
