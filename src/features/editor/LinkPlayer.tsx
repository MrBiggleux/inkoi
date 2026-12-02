import { Play } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/i18n';
import { playingSrc, type Embed } from '@/lib/embed';
import { domainOf, type LinkPreview } from '@/lib/links';
import { EmbedFrame } from './embed';

/**
 * Disposition « lecteur » d'un aperçu de lien : l'image de la vidéo, un bouton et le titre ; le
 * cadre du service (celui du bloc intégré) ne se charge qu'au clic, et démarre alors aussitôt.
 */
export function LinkPlayer({ preview, embed }: { preview: LinkPreview; embed: Embed }) {
  const t = useT();
  const [playing, setPlaying] = useState(false);
  const title = preview.title || domainOf(preview.url);
  const label = t('editor.links.play', { title, provider: embed.provider });
  return (
    <div
      className={`link-player${embed.video ? ' video' : ''}`}
      style={embed.video ? undefined : { height: embed.height }}
      contentEditable={false}
    >
      {playing ? (
        <EmbedFrame embed={embed} src={playingSrc(embed)} autoplay />
      ) : (
        <button
          type="button"
          className="link-player-poster"
          aria-label={label}
          title={label}
          onClick={() => setPlaying(true)}
        >
          {preview.image && <img src={preview.image} alt="" loading="lazy" />}
          <span className="play">
            <Play size={20} fill="currentColor" />
          </span>
          <span className="link-player-title">{title}</span>
        </button>
      )}
    </div>
  );
}
