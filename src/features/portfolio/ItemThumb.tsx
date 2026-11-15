import { FileText, Globe, Play, StickyNote } from 'lucide-react';
import { memo } from 'react';
import { formatSize } from '@/lib/attachments';
import { toEmbed } from '@/lib/embed';
import { domainOf } from '@/lib/links';
import { useLinkPreview } from '@/lib/useLinkPreview';
import { useAttachmentUrl } from './media';
import type { PortfolioItem } from './model';
import { displayKind } from './ops';

/** Aperçu d'une page web ou d'une vidéo en ligne : image de l'aperçu, sinon le domaine. */
function WebThumb({ url, video }: { url: string; video: boolean }) {
  const { preview } = useLinkPreview(url);
  const provider = video ? toEmbed(url)?.provider : null;
  return (
    <div className={`pf-thumb pf-web${preview?.image ? '' : ' bare'}`}>
      {preview?.image ? (
        <img src={preview.image} alt="" loading="lazy" draggable={false} />
      ) : (
        <span className="pf-domain">
          {video ? (
            <span className="pf-play inline" aria-hidden>
              <Play size={18} fill="currentColor" />
            </span>
          ) : (
            <Globe size={22} aria-hidden />
          )}
          {provider ?? domainOf(url)}
        </span>
      )}
      {video && preview?.image && (
        <span className="pf-play" aria-hidden>
          <Play size={18} fill="currentColor" />
        </span>
      )}
    </div>
  );
}

/**
 * Vignette d'un élément, dans la carte et dans le bloc d'intégration. Images : la vignette
 * réduite (`thumbnail`) ; vidéos locales : la première image ; liens et vidéos en ligne : l'image
 * de l'aperçu, obtenue par le cœur (aucune requête directe depuis l'interface).
 */
export const ItemThumb = memo(function ItemThumb({ item }: { item: PortfolioItem }) {
  const kind = displayKind(item);
  const local = useAttachmentUrl(
    kind === 'image' ? (item.thumbnail ?? item.attachment?.id) : item.attachment?.id,
  );
  const style = item.ratio ? { aspectRatio: `1 / ${item.ratio}` } : undefined;

  if (kind === 'image')
    return (
      <div className="pf-thumb pf-image" style={style}>
        {(local ?? item.url) && (
          <img src={local ?? item.url} alt="" loading="lazy" draggable={false} />
        )}
      </div>
    );
  if (kind === 'video' && item.attachment)
    return (
      <div className="pf-thumb pf-video">
        {local && <video src={`${local}#t=0.1`} preload="metadata" muted playsInline />}
        <span className="pf-play" aria-hidden>
          <Play size={18} fill="currentColor" />
        </span>
      </div>
    );
  if ((kind === 'video' || kind === 'link') && item.url)
    return <WebThumb url={item.url} video={kind === 'video'} />;
  if (kind === 'note')
    return (
      <div className="pf-thumb pf-note">
        <StickyNote size={16} aria-hidden className="pf-note-icon" />
        <p>{item.text}</p>
      </div>
    );
  const extension = item.attachment?.name.split('.').pop()?.toUpperCase();
  return (
    <div className="pf-thumb pf-file">
      <FileText size={30} aria-hidden />
      {extension && <span className="pf-extension">{extension}</span>}
      {item.attachment && <span className="faint">{formatSize(item.attachment.size)}</span>}
    </div>
  );
});
