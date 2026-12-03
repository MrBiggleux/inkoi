import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import { SPEEDS, savedPosition, savePosition } from './playback';
import { addPlayer, pauseOthers, soundAt } from './soundPlayers';

/**
 * Lecteur d'un son joint (#321) : commandes du système, vitesse 1×, 1,5× ou 2×, et reprise
 * là où la lecture s'était arrêtée.
 *
 * `quiet` : pièce jointe en ligne ou en carte. Rien n'est lu ni montré tant que le son n'est pas
 * joué, depuis sa transcription ; le lecteur paraît alors, pour pouvoir l'arrêter.
 */
export function AudioPlayer({
  id,
  url,
  name,
  quiet = false,
}: {
  id: string;
  url: string;
  name: string;
  quiet?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const audio = useRef<HTMLAudioElement>(null);
  const [speed, setSpeed] = useState(1);
  const [played, setPlayed] = useState(false);

  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    let fixing = false;
    let began = false;
    // Instant demandé avant que le son ne soit chargé : il passe devant la position gardée.
    let wanted: number | null = null;
    const seek = () => {
      const saved = savedPosition(id);
      el.currentTime = wanted ?? (saved && saved < el.duration - 1 ? saved : 0);
    };
    const restore = () => {
      // WebM enregistré au fil de l'eau : sa durée n'est connue qu'après un saut à la fin.
      if (el.duration === Infinity) {
        fixing = true;
        el.currentTime = 1e101;
        return;
      }
      seek();
      wanted = null;
    };
    const onTime = () => {
      if (fixing && el.duration !== Infinity) {
        fixing = false;
        seek();
        // Le saut à la fin a arrêté la lecture demandée.
        if (wanted !== null) void el.play().catch(() => undefined);
        wanted = null;
        // Au repos au début, aucune phrase de la transcription n'est en cours.
      } else if (!fixing && (began || el.currentTime)) soundAt(id, el.currentTime);
    };
    const onPlay = () => {
      began = true;
      setPlayed(true);
      pauseOthers(id, el);
    };
    const removePlayer = addPlayer(id, {
      audio: el,
      playFrom: (seconds) => {
        if (el.readyState === 0 || fixing) wanted = seconds;
        else el.currentTime = seconds;
        void el.play().catch(() => undefined);
      },
    });
    const remember = () => {
      if (!fixing) savePosition(id, el.ended ? 0 : el.currentTime);
    };
    el.addEventListener('loadedmetadata', restore);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', remember);
    el.addEventListener('ended', remember);
    return () => {
      remember();
      removePlayer();
      el.removeEventListener('play', onPlay);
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
    <div className="audio-player" hidden={quiet && !played}>
      <audio
        ref={audio}
        className="attachment-audio"
        // Avant `src`, qui lance sinon le chargement.
        preload={quiet ? 'none' : 'metadata'}
        src={url}
        controls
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
