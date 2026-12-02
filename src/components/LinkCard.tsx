import { Copy, ExternalLink, Globe, Play } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t as translate, useT } from '@/i18n';
import { domainOf, openExternal, type LinkPreview } from '@/lib/links';
import { useLinkPreview } from '@/lib/useLinkPreview';
import { toast } from '@/store/toasts';
import './link-card.css';

/** Icône du site ; à défaut (ou si elle ne charge pas), un globe. */
export function Favicon({ src, size = 14 }: { src?: string | null; size?: number }) {
  // Astuce React : l'échec retient l'adresse qui a échoué ; une nouvelle adresse repart d'elle-même
  // sans effet qui remette l'état à zéro (état dérivé).
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  if (!src || brokenSrc === src) return <Globe size={size} className="favicon-fallback" />;
  return (
    <img
      className="favicon"
      src={src}
      alt=""
      width={size}
      height={size}
      onError={() => setBrokenSrc(src)}
    />
  );
}

function Thumbnail({ src, video }: { src: string; video: boolean }) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  if (brokenSrc === src) return null;
  return (
    <div className={`link-thumb${video ? ' video' : ''}`}>
      <img src={src} alt="" loading="lazy" onError={() => setBrokenSrc(src)} />
      {video && (
        <span className="play">
          <Play size={20} fill="currentColor" />
        </span>
      )}
    </div>
  );
}

/** Allure d'un aperçu dans un document : une ligne, une petite carte ou une carte. */
export type LinkCardLook = 'row' | 'small' | 'card';

interface LinkCardProps {
  preview: LinkPreview;
  loading?: boolean;
  /** `block` : signet dans un document ; `compact` : carte de survol. */
  layout?: 'block' | 'compact';
  /**
   * Allure d'un signet (`block`). Par défaut, celle d'avant le choix de la disposition : une
   * carte pour une vidéo, une petite carte sinon.
   */
  look?: LinkCardLook;
  onOpen?: () => void;
}

/** Aperçu enrichi d'un lien : titre, description, image et site. */
export function LinkCard({
  preview,
  loading = false,
  layout = 'block',
  look,
  onOpen,
}: LinkCardProps) {
  const video = !!preview.kind?.startsWith('video');
  const shape: LinkCardLook | 'compact' =
    layout === 'compact' ? 'compact' : (look ?? (video ? 'card' : 'small'));
  const title = preview.title || domainOf(preview.url);
  const open = onOpen ?? (() => void openExternal(preview.url));
  const site = (
    <span className="link-site">
      <Favicon src={preview.favicon} />
      <span>{preview.siteName || domainOf(preview.url)}</span>
      <span className="link-url">{preview.url.replace(/^https?:\/\/(www\.)?/, '')}</span>
    </span>
  );
  return (
    <div
      className={`link-card ${layout} look-${shape}${video ? ' is-video' : ''}${loading ? ' loading' : ''}`}
      role="link"
      tabIndex={0}
      title={preview.url}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
    >
      {shape === 'row' ? (
        <>
          <Favicon src={preview.favicon} size={16} />
          {loading ? (
            <span className="skeleton title" />
          ) : (
            <strong className="link-title">{title}</strong>
          )}
          <span className="link-row-site">{preview.siteName || domainOf(preview.url)}</span>
        </>
      ) : (
        <>
          {shape === 'card' && preview.image && <Thumbnail src={preview.image} video={video} />}
          <div className="link-text">
            {loading ? (
              <>
                <span className="skeleton title" />
                <span className="skeleton" />
                <span className="skeleton short" />
              </>
            ) : (
              <>
                <strong className="link-title">{title}</strong>
                {preview.description && (
                  <span className="link-description">{preview.description}</span>
                )}
              </>
            )}
            {site}
          </div>
          {shape !== 'card' && preview.image && !loading && (
            <Thumbnail src={preview.image} video={false} />
          )}
        </>
      )}
    </div>
  );
}

export const copyLink = async (url: string) => {
  await navigator.clipboard.writeText(url);
  // Hors composant : `t` est lu au moment de la copie, dans la langue courante.
  toast(translate('shell.linkCard.copied'), 'success');
};

interface FloatingLinkCardProps {
  url: string;
  /** Rectangle de l'élément survolé (lien en ligne, cellule). */
  rect: DOMRect;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  /** Actions propres au contexte (modifier, retirer…), après Ouvrir et Copier. */
  actions?: ReactNode;
}

/** Carte flottante au survol d'un lien, placée sous lui (ou au-dessus faute de place). */
export function FloatingLinkCard({
  url,
  rect,
  onPointerEnter,
  onPointerLeave,
  actions,
}: FloatingLinkCardProps) {
  const t = useT();
  const { preview, loading } = useLinkPreview(url);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: rect.left, top: rect.bottom + 6 });

  useLayoutEffect(() => {
    const card = ref.current?.getBoundingClientRect();
    if (!card) return;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - card.width - 8);
    const below = rect.bottom + 6;
    const top = below + card.height > window.innerHeight - 8 ? rect.top - card.height - 6 : below;
    setPosition({ left, top });
  }, [rect, preview, loading]);

  return createPortal(
    <div
      ref={ref}
      className="floating-link"
      style={position}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {preview && <LinkCard preview={preview} loading={loading} layout="compact" />}
      <div className="floating-link-actions">
        <button className="btn small ghost" onClick={() => void openExternal(url)}>
          <ExternalLink size={13} /> {t('shell.linkCard.open')}
        </button>
        <button className="btn small ghost" onClick={() => void copyLink(url)}>
          <Copy size={13} /> {t('shell.linkCard.copy')}
        </button>
        {actions}
      </div>
    </div>,
    document.body,
  );
}

const SHOW_DELAY = 350;
const HIDE_DELAY = 200;

/** Gestion des délais d'apparition / disparition d'une carte de survol. */
export function useHoverCard<T>() {
  const [target, setTarget] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    return () => clearTimeout(timer.current);
  }, []);
  return {
    target,
    show: (next: T, delay = SHOW_DELAY) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setTarget(next), delay);
    },
    keep: () => clearTimeout(timer.current),
    hide: (delay = HIDE_DELAY) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setTarget(null), delay);
    },
    close: () => {
      clearTimeout(timer.current);
      setTarget(null);
    },
  };
}

/** Enveloppe un lien hors de l'éditeur (cellule de base de données) : aperçu au survol. */
export function LinkHover({ url, children }: { url: string; children: ReactNode }) {
  const card = useHoverCard<DOMRect>();
  return (
    <span
      className="link-hover"
      onPointerEnter={(e) =>
        e.pointerType === 'mouse' && card.show(e.currentTarget.getBoundingClientRect())
      }
      onPointerLeave={() => card.hide()}
    >
      {children}
      {card.target && (
        <FloatingLinkCard
          url={url}
          rect={card.target}
          onPointerEnter={card.keep}
          onPointerLeave={() => card.hide()}
        />
      )}
    </span>
  );
}
