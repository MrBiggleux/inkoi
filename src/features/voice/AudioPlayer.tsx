import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import { SPEEDS, savedPosition, savePosition } from './playback';

/**
 * Lecteur d'un son joint (#321) : commandes du système, vitesse 1×, 1,5× ou 2×, et reprise
 * là où la lecture s'était arrêtée.
 */
export function AudioPlayer({ id, url, name }: { id: string; url: string; name: string }) {
  const t = useT();
  const locale = useLocale();
  const audio = useRef<HTMLAudioElement>(null);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    let fixing = false;
    const restore = () => {
      // WebM enregistré au fil de l'eau : sa durée n'est connue qu'après un saut à la fin.
      if (el.duration === Infinity) {
        fixing = true;
        el.currentTime = 1e101;
        return;
      }
      const at = savedPosition(id);
      if (at && at < el.duration - 1) el.currentTime = at;
    };
    const onTime = () => {
      if (fixing && el.duration !== Infinity) {
        fixing = false;
        const at = savedPosition(id);
        el.currentTime = at && at < el.duration - 1 ? at : 0;
      }
    };
    const remember = () => {
      if (!fixing) savePosition(id, el.ended ? 0 : el.currentTime);
    };
    el.addEventListener('loadedmetadata', restore);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('pause', remember);
    el.addEventListener('ended', remember);
    return () => {
      remember();
      el.removeEventListener('loadedmetadata', restore);
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('pause', remember);
      el.removeEventListener('ended', remember);
    };
  }, [id, url]);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  return (
    <div className="audio-player">
      <audio
        ref={audio}
        className="attachment-audio"
        src={url}
        controls
        preload="metadata"
        aria-label={name}
      />
      <div className="audio-speeds" role="group" aria-label={t('voice.player.speed')}>
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            className={`chip${s === speed ? ' on' : ''}`}
            aria-pressed={s === speed}
            onClick={() => setSpeed(s)}
          >
            {s.toLocaleString(locale)}×
          </button>
        ))}
      </div>
    </div>
  );
}
