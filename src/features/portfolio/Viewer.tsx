import { ChevronLeft, ChevronRight, ExternalLink, Trash2 } from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { attachmentKind, openAttachment } from '@/lib/attachments';
import { toEmbed } from '@/lib/embed';
import { domainOf, openExternal } from '@/lib/links';
import { useLinkPreview } from '@/lib/useLinkPreview';
import { itemTitle } from './labels';
import { ItemThumb } from './ItemThumb';
import { useAttachmentUrl } from './media';
import type { PortfolioItem } from './model';
import { displayKind } from './ops';

/** Aperçu d'une page web en grand : image, titre, description, domaine. */
function LinkPreviewLarge({ url }: { url: string }) {
  const { preview } = useLinkPreview(url);
  return (
    <div className="pf-viewer-link">
      {preview?.image && <img src={preview.image} alt="" />}
      <strong>{preview?.title || domainOf(url)}</strong>
      {preview?.description && <p>{preview.description}</p>}
      <span className="faint">{domainOf(url)}</span>
    </div>
  );
}

/** Le média en grand, selon son type. */
function Media({ item }: { item: PortfolioItem }) {
  const kind = displayKind(item);
  const local = useAttachmentUrl(item.attachment?.id);
  if (kind === 'image')
    return (local ?? item.url) ? (
      <img className="pf-viewer-image" src={local ?? item.url} alt="" />
    ) : null;
  if (kind === 'video' && item.attachment)
    return local ? <video className="pf-viewer-video" src={local} controls playsInline /> : null;
  if (kind === 'video' && item.url) {
    const embed = toEmbed(item.url);
    return embed ? (
      <iframe
        className="pf-viewer-frame"
        src={embed.src}
        title={embed.provider}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
      />
    ) : (
      <LinkPreviewLarge url={item.url} />
    );
  }
  if (kind === 'link' && item.url) return <LinkPreviewLarge url={item.url} />;
  if (kind === 'file' && item.attachment && local) {
    const fileKind = attachmentKind(item.attachment.mime, item.attachment.name, item.attachment.id);
    if (fileKind === 'pdf')
      return <iframe className="pf-viewer-frame pdf" src={local} title={item.attachment.name} />;
    if (fileKind === 'audio') return <audio className="pf-viewer-audio" src={local} controls />;
  }
  if (kind === 'note') return null;
  return (
    <div className="pf-viewer-fallback">
      <ItemThumb item={item} />
    </div>
  );
}

interface ViewerProps {
  items: PortfolioItem[];
  index: number | null;
  readOnly: boolean;
  onIndex: (index: number | null) => void;
  onChange?: (id: string, patch: Partial<PortfolioItem>) => void;
  onDelete?: (id: string) => void;
}

/**
 * Visionneuse : un élément en grand, ses champs à droite. ← / → passent au précédent / suivant
 * (hors des champs de saisie), Échap ferme (Modal).
 */
export function Viewer({ items, index, readOnly, onIndex, onChange, onDelete }: ViewerProps) {
  const t = useT();
  const item = index !== null ? items[index] : undefined;

  const go = useCallback(
    (delta: number) => {
      if (index === null || !items.length) return;
      onIndex((index + delta + items.length) % items.length);
    },
    [index, items.length, onIndex],
  );
  // ← / → partout dans la visionneuse (le focus peut être sur « Fermer »), sauf dans un champ.
  useEffect(() => {
    if (index === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, iframe, [role="listbox"]')) return;
      if (event.key === 'ArrowLeft') go(-1);
      else if (event.key === 'ArrowRight') go(1);
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [index, go]);
  const field = (patch: Partial<PortfolioItem>) => item && onChange?.(item.id, patch);
  const kind = item ? displayKind(item) : null;

  return (
    <Modal
      open={!!item}
      onClose={() => onIndex(null)}
      title={item ? itemTitle(item, t('portfolio.untitled')) : ''}
      closeLabel={t('common.close')}
      className="pf-viewer"
      width={1100}
    >
      {item && (
        <div className="pf-viewer-body">
          <div className="pf-viewer-stage">
            <Media key={item.id} item={item} />
            {kind === 'note' && (
              <textarea
                className="input pf-viewer-note"
                aria-label={t('portfolio.noteText')}
                defaultValue={item.text ?? ''}
                readOnly={readOnly}
                key={`note-${item.id}`}
                onBlur={(e) =>
                  e.target.value !== (item.text ?? '') && field({ text: e.target.value })
                }
              />
            )}
            {items.length > 1 && (
              <>
                <button
                  type="button"
                  className="icon-btn pf-nav prev"
                  aria-label={t('portfolio.previous')}
                  title={`${t('portfolio.previous')} (←)`}
                  onClick={() => go(-1)}
                >
                  <ChevronLeft size={22} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-btn pf-nav next"
                  aria-label={t('portfolio.next')}
                  title={`${t('portfolio.next')} (→)`}
                  onClick={() => go(1)}
                >
                  <ChevronRight size={22} aria-hidden />
                </button>
              </>
            )}
          </div>
          <aside className="pf-viewer-side">
            <p className="faint" aria-live="polite">
              {t(`portfolio.kinds.${kind!}`)} ·{' '}
              {t('portfolio.position', { index: index! + 1, count: items.length })}
            </p>
            <label className="field">
              <span>{t('portfolio.title')}</span>
              <input
                key={`title-${item.id}`}
                className="input"
                defaultValue={item.title}
                readOnly={readOnly}
                onBlur={(e) => e.target.value !== item.title && field({ title: e.target.value })}
              />
            </label>
            <label className="field">
              <span>{t('portfolio.caption')}</span>
              <textarea
                key={`caption-${item.id}`}
                className="input"
                rows={3}
                defaultValue={item.caption ?? ''}
                readOnly={readOnly}
                onBlur={(e) =>
                  e.target.value !== (item.caption ?? '') && field({ caption: e.target.value })
                }
              />
            </label>
            <label className="field">
              <span>{t('portfolio.tags')}</span>
              <input
                key={`tags-${item.id}-${item.tags.join(',')}`}
                className="input"
                defaultValue={item.tags.join(', ')}
                readOnly={readOnly}
                placeholder={t('portfolio.tagsHint')}
                onBlur={(e) =>
                  e.target.value !== item.tags.join(', ') &&
                  field({ tags: e.target.value.split(',') })
                }
              />
            </label>
            <div className="pf-viewer-actions">
              {item.url && /^https?:/.test(item.url) && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void openExternal(item.url!)}
                >
                  <ExternalLink size={14} aria-hidden /> {t('portfolio.openExternal')}
                </button>
              )}
              {item.attachment && (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void openAttachment(item.attachment!)}
                >
                  <ExternalLink size={14} aria-hidden /> {t('portfolio.openFile')}
                </button>
              )}
              {!readOnly && onDelete && (
                <button
                  type="button"
                  className="btn small danger"
                  onClick={() => onDelete(item.id)}
                >
                  <Trash2 size={14} aria-hidden /> {t('portfolio.delete')}
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
    </Modal>
  );
}
