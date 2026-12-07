import {
  ArrowDownToLine,
  ImageUp,
  LayoutPanelTop,
  Link2,
  Move,
  Palette,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Select } from '@/bestiaire/Select';
import { Popover, useAnchor } from '@/components/Popover';
import { Switch } from '@/components/ui';
import { useT } from '@/i18n';
import { imageToDataUrl, pickImageFile } from '@/lib/files';
import { droppedFiles } from '@/lib/dragOrigin';
import type { PageCover as Cover } from '@/lib/types';
import { toast } from '@/store/toasts';
import {
  COVER_COLORS,
  COVER_HEIGHTS,
  coverHeight,
  coverStyle,
  GRADIENTS,
  gradientName,
  isSafeImage,
} from './covers';
import './cover.css';

type Tab = 'gallery' | 'upload' | 'link';

interface CoverPickerProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  onPick: (cover: Cover | null) => void;
  current: Cover | null;
  /**
   * Range l'image importée et rend ce que la couverture en garde. Par défaut, une `data:` réduite,
   * gardée avec la page ; une ligne de base l'enregistre en pièce jointe (ADR 0020 et 0021).
   */
  saveImage?: (file: Blob) => Promise<string>;
}

/** Choix d'une couverture : dégradés et couleurs, image importée ou lien vers une image. */
export function CoverPicker({
  anchor,
  onClose,
  onPick,
  current,
  saveImage = imageToDataUrl,
}: CoverPickerProps) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('gallery');
  const [url, setUrl] = useState(
    current?.type === 'image' && current.value.startsWith('https:') ? current.value : '',
  );
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Changer d'image ou de couleur garde la disposition choisie (hauteur, titre).
  const layout = current ? { height: current.height, title: current.title } : {};
  const pick = (cover: Cover | null) => {
    onPick(cover && { ...cover, ...layout });
    onClose();
  };

  const importImage = async (file: Blob | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast(t('cover.notAnImage'), 'error');
    setBusy(true);
    try {
      pick({ type: 'image', value: await saveImage(file), y: 50 });
    } catch {
      toast(t('cover.unreadable'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    // Fichier venu d'ailleurs seulement : une image tirée dans la fenêtre n'en est pas un.
    void importImage(droppedFiles(event.dataTransfer)[0] ?? null);
  };

  const submitLink = () => {
    const value = url.trim();
    if (!isSafeImage(value)) return toast(t('cover.needHttps'), 'error');
    pick({ type: 'image', value, y: 50 });
  };

  const isCurrent = (type: Cover['type'], value: string) =>
    current?.type === type && current.value === value;

  return (
    <Popover anchor={anchor} onClose={onClose} className="cover-picker" placement="bottom-end">
      <div className="cover-tabs" role="tablist">
        {(
          [
            ['gallery', Palette],
            ['upload', ImageUp],
            ['link', Link2],
          ] as const
        ).map(([id, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'active' : ''}
            onClick={() => setTab(id)}
          >
            <Icon size={14} /> {t(`cover.tabs.${id}`)}
          </button>
        ))}
        <span className="spacer" />
        {current && (
          <button className="cover-remove" onClick={() => pick(null)}>
            {t('cover.removeShort')}
          </button>
        )}
      </div>

      {tab === 'gallery' && (
        <div className="cover-gallery">
          <p className="cover-label">{t('cover.gradients')}</p>
          <div className="cover-grid">
            {GRADIENTS.map((g) => (
              <button
                key={g.id}
                className={`cover-tile${isCurrent('gradient', g.id) ? ' active' : ''}`}
                style={{ background: g.css }}
                title={gradientName(t, g)}
                aria-label={t('cover.gradient', { name: gradientName(t, g) })}
                onClick={() => pick({ type: 'gradient', value: g.id })}
              />
            ))}
          </div>
          <p className="cover-label">{t('cover.colors')}</p>
          <div className="cover-grid colors">
            {COVER_COLORS.map((c) => (
              <button
                key={c}
                className={`cover-tile${isCurrent('color', c) ? ' active' : ''}`}
                style={{ background: c }}
                aria-label={t('cover.color', { value: c })}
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
            {busy ? t('cover.preparing') : t('cover.chooseImage')}
          </button>
          <p className="faint">{t('cover.dropHint')}</p>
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
            {t('cover.validate')}
          </button>
          <p className="faint">{t('cover.linkHint')}</p>
        </form>
      )}
    </Popover>
  );
}

/** Disposition de la couverture : hauteur du bandeau et titre posé dessus. */
function CoverLayout({
  anchor,
  onClose,
  cover,
  onChange,
  titleOption,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  cover: Cover;
  onChange: (cover: Cover) => void;
  titleOption: boolean;
}) {
  const t = useT();
  return (
    <Popover anchor={anchor} onClose={onClose} className="cover-layout" placement="bottom-end">
      <div className="cover-layout-row">
        <span>{t('cover.height')}</span>
        <Select
          aria-label={t('cover.height')}
          value={coverHeight(cover)}
          options={COVER_HEIGHTS.map((height) => ({
            value: height,
            label: t(`cover.heights.${height}`),
            hint: t(`cover.heightHints.${height}`),
          }))}
          onChange={(height) => onChange({ ...cover, height })}
        />
      </div>
      {titleOption && (
        <div className="cover-layout-row">
          <span>
            {t('cover.titleOn')}
            <small className="faint">{t('cover.titleOnHint')}</small>
          </span>
          <Switch
            on={!!cover.title}
            label={t('cover.titleOn')}
            onChange={(title) => onChange({ ...cover, title })}
          />
        </div>
      )}
    </Popover>
  );
}

/**
 * Bandeau de couverture en haut de la page, avec changement, repositionnement et disposition.
 * `children` : l'en-tête de la page quand le titre est posé sur la couverture. Sert aussi à la
 * fiche d'une ligne de base (ADR 0021), dont l'image est une pièce jointe.
 */
export function PageCover({
  cover,
  onChange,
  children,
  wide = false,
  imageUrl,
  saveImage,
  titleOption = true,
  onMoveToContent,
}: {
  cover: Cover;
  onChange: (cover: Cover | null) => void;
  children?: ReactNode;
  /** Page pleine largeur (base, tableur, dossier) : l'en-tête posé dessus suit cette largeur. */
  wide?: boolean;
  /** Adresse résolue de l'image (pièce jointe), `null` en attendant ; absente : `cover.value`. */
  imageUrl?: string | null;
  /** Rangement d'une image importée (`CoverPicker`). */
  saveImage?: (file: Blob) => Promise<string>;
  /** Proposer « Titre sur la couverture » ; la fiche d'une ligne ne l'a pas. */
  titleOption?: boolean;
  /**
   * « Déplacer dans le contenu » : l'image de la couverture passe en tête du contenu, et la
   * couverture est retirée. Absent : pas d'entrée (couverture d'une page, dégradé, couleur).
   */
  onMoveToContent?: () => void;
}) {
  const t = useT();
  const picker = useAnchor();
  const layout = useAnchor();
  const banner = useRef<HTMLDivElement>(null);
  const repositionButton = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ startY: number; from: number } | null>(null);
  // Position en cours d'ajustement ; `null` hors repositionnement.
  const [draftY, setDraftY] = useState<number | null>(null);
  const repositioning = draftY !== null;
  const titleOn = !!cover.title && !!children;

  const clamp = (y: number) => Math.min(100, Math.max(0, y));
  const onActions = (target: EventTarget) => !!(target as Element).closest?.('.cover-actions');
  const stop = () => {
    drag.current = null;
    setDraftY(null);
  };
  // Un choix fermé rend le focus au bouton qui l'a ouvert, au lieu de le laisser sur <body>.
  const closing = (popover: typeof picker) => () => {
    const button = popover.anchor;
    popover.close();
    button?.focus();
  };

  // Échap annule où que soit le focus (docs/UI.md §4).
  useEffect(() => {
    if (!repositioning) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      drag.current = null;
      setDraftY(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [repositioning]);

  // En sortant du repositionnement, ses deux boutons disparaissent : le focus revient sur
  // « Repositionner » au lieu de retomber sur <body>.
  // Astuce React : un effet lit `repositionButton.current` après le rendu, quand le bouton existe.
  const wasRepositioning = useRef(false);
  useEffect(() => {
    if (wasRepositioning.current && !repositioning) repositionButton.current?.focus();
    wasRepositioning.current = repositioning;
  }, [repositioning]);

  const onPointerDown = (event: PointerEvent) => {
    if (!repositioning || event.button !== 0) return;
    // Un appui sur « Enregistrer » ou « Annuler » n'est pas un glissement : capturer le pointeur
    // ici enverrait leur clic au bandeau, et aucun des deux ne répondrait.
    if (onActions(event.target)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, from: draftY };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current || !banner.current) return;
    // Glisser vers le bas fait descendre l'image, donc montre davantage son haut.
    const delta = ((event.clientY - drag.current.startY) / banner.current.clientHeight) * 100;
    setDraftY(clamp(drag.current.from - delta));
  };
  const endDrag = () => {
    drag.current = null;
  };
  // Glisser l'image ne retire pas le focus du bouton « Enregistrer ».
  const onMouseDown = (event: MouseEvent) => {
    if (repositioning && !onActions(event.target)) event.preventDefault();
  };
  // Au clavier, depuis les boutons : les flèches déplacent l'image, comme le glissement.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!repositioning) return;
    const step = event.key === 'ArrowDown' ? -5 : event.key === 'ArrowUp' ? 5 : 0;
    if (!step) return;
    event.preventDefault();
    setDraftY(clamp(draftY + step));
  };

  return (
    <motion.div
      ref={banner}
      className={`page-cover height-${coverHeight(cover)}${titleOn ? ' title-on' : ''}${wide ? ' wide' : ''}${repositioning ? ' repositioning' : ''}`}
      style={coverStyle(repositioning ? { ...cover, y: draftY } : cover, imageUrl)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onMouseDown={onMouseDown}
      onKeyDown={onKeyDown}
    >
      {/* Le titre posé sur la couverture s'efface pendant le repositionnement de l'image. */}
      {titleOn && !repositioning && <div className="cover-overlay">{children}</div>}
      {repositioning ? (
        <>
          <span className="cover-hint">
            <Move size={14} /> {t('cover.repositionHint')}
          </span>
          <div className="cover-actions visible">
            <button
              autoFocus
              onClick={() => {
                onChange({ ...cover, y: Math.round(draftY) });
                stop();
              }}
            >
              {t('cover.save')}
            </button>
            <button onClick={stop}>{t('cover.cancel')}</button>
          </div>
        </>
      ) : (
        <div className={`cover-actions${picker.anchor || layout.anchor ? ' visible' : ''}`}>
          {/* Couverture étroite : le libellé court, la barre garde ses cinq boutons sur une ligne. */}
          <button onClick={picker.toggle} aria-label={t('cover.change')}>
            <span className="cover-action-long">{t('cover.change')}</span>
            <span className="cover-action-short">{t('cover.changeShort')}</span>
          </button>
          {cover.type === 'image' && (
            <button ref={repositionButton} onClick={() => setDraftY(cover.y ?? 50)}>
              {t('cover.reposition')}
            </button>
          )}
          <button
            title={t('cover.layout')}
            aria-label={t('cover.layout')}
            aria-expanded={!!layout.anchor}
            onClick={layout.toggle}
          >
            <LayoutPanelTop size={13} />
          </button>
          {onMoveToContent && (
            <button
              className="cover-to-content"
              title={t('cover.toContent')}
              aria-label={t('cover.toContent')}
              // Explicite : sans lui, Tab saute les boutons dans WebKit (WKWebView de macOS).
              tabIndex={0}
              onClick={onMoveToContent}
            >
              {/* Le geste inverse de « Mettre en couverture » : nommé, une flèche seule ne se
                  devinait pas. Couverture étroite : l'icône seule (cover.css). */}
              <ArrowDownToLine size={13} aria-hidden />
              <span className="cover-action-label">{t('cover.toContent')}</span>
            </button>
          )}
          <button
            title={t('cover.remove')}
            aria-label={t('cover.remove')}
            onClick={() => onChange(null)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
      <CoverPicker
        anchor={picker.anchor}
        onClose={closing(picker)}
        onPick={onChange}
        current={cover}
        saveImage={saveImage}
      />
      <CoverLayout
        anchor={layout.anchor}
        onClose={closing(layout)}
        cover={cover}
        onChange={onChange}
        titleOption={titleOption}
      />
    </motion.div>
  );
}
