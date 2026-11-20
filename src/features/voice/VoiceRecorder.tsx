import { Circle, Mic, Pause, Play, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { describeError, useLocale, useT } from '@/i18n';
import type { FinishedRecording } from '@/lib/recordings';
import { toast } from '@/store/toasts';
import {
  formatDuration,
  micError,
  microphones,
  startRecording,
  type MicError,
  type Session,
} from './recorder';
import './voice.css';

type State = 'idle' | 'starting' | 'recording' | 'paused' | 'saving';

/**
 * Enregistreur de note vocale (#321) : choix du micro, enregistrer, mettre en pause, arrêter ;
 * durée et niveau en direct. Le son est écrit au fil de l'eau : une fermeture ou un plantage ne
 * le perd pas (il se reprend au lancement suivant).
 */
export function VoiceRecorder({
  pageId,
  onDone,
  onCancel,
  autoFocus = false,
}: {
  pageId: string | null;
  onDone: (file: FinishedRecording) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const [state, setState] = useState<State>('idle');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [error, setError] = useState<MicError | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [meter, setMeter] = useState(0);
  const session = useRef<Session | null>(null);
  // Temps déjà enregistré avant la dernière reprise, et début de la séquence en cours.
  const clock = useRef({ before: 0, since: 0 });
  const startButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void microphones().then(setDevices);
    if (autoFocus) startButton.current?.focus();
  }, [autoFocus]);

  // Durée et niveau tant que l'on enregistre.
  useEffect(() => {
    if (state !== 'recording') return;
    let frame = 0;
    const tick = () => {
      const { before, since } = clock.current;
      setElapsed(before + Date.now() - since);
      setMeter(session.current?.level() ?? 0);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state]);

  // Bloc retiré ou page quittée pendant l'enregistrement : le son reste à reprendre.
  useEffect(() => {
    return () => {
      void session.current?.release();
      session.current = null;
    };
  }, []);

  const start = async () => {
    setError(null);
    setState('starting');
    try {
      session.current = await startRecording({
        deviceId: deviceId || undefined,
        pageId,
        onError: (e) => toast(describeError(e), 'error'),
      });
      clock.current = { before: 0, since: Date.now() };
      setElapsed(0);
      setState('recording');
      // Les noms des micros n'apparaissent qu'une fois l'accès accordé.
      void microphones().then(setDevices);
    } catch (e) {
      session.current = null;
      setState('idle');
      const reason = micError(e);
      setError(reason);
      if (reason === 'other') toast(describeError(e), 'error');
    }
  };

  const pause = () => {
    session.current?.pause();
    const { before, since } = clock.current;
    clock.current = { before: before + Date.now() - since, since: 0 };
    setState('paused');
  };

  const resume = () => {
    session.current?.resume();
    clock.current = { ...clock.current, since: Date.now() };
    setState('recording');
  };

  const stop = async () => {
    const current = session.current;
    if (!current) return;
    setState('saving');
    const date = new Date().toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
    try {
      const file = await current.stop(t('voice.defaultName', { date }));
      session.current = null;
      onDone(file);
    } catch (e) {
      // Pas de perte : l'enregistrement reste sur le disque, à reprendre au prochain lancement.
      session.current = null;
      setState('idle');
      toast(describeError(e), 'error');
    }
  };

  const cancel = async () => {
    const current = session.current;
    session.current = null;
    if (current) await current.cancel().catch(() => undefined);
    setState('idle');
    onCancel?.();
  };

  const active = state === 'recording' || state === 'paused';
  // En pause : le niveau retombe à zéro (rien n'est enregistré).
  const shown = state === 'recording' ? meter : 0;
  return (
    <div className={`voice-recorder state-${state}`} contentEditable={false}>
      <div className="voice-row">
        {!active ? (
          <button
            ref={startButton}
            type="button"
            className="btn primary voice-record"
            onClick={() => void start()}
            disabled={state !== 'idle'}
          >
            <Mic size={16} aria-hidden />
            {state === 'saving' ? t('voice.saving') : t('voice.record')}
          </button>
        ) : (
          <>
            <span className="voice-dot" aria-hidden>
              <Circle size={12} />
            </span>
            <span className="voice-time" aria-label={t('voice.elapsed')}>
              {formatDuration(elapsed)}
            </span>
            <span
              className="voice-meter"
              role="meter"
              aria-label={t('voice.level')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(shown * 100)}
            >
              <span style={{ transform: `scaleX(${shown})` }} />
            </span>
            {state === 'recording' ? (
              <button type="button" className="btn voice-btn" onClick={pause}>
                <Pause size={15} aria-hidden /> {t('voice.pause')}
              </button>
            ) : (
              <button type="button" className="btn voice-btn" onClick={resume}>
                <Play size={15} aria-hidden /> {t('voice.resume')}
              </button>
            )}
            <button type="button" className="btn primary voice-btn" onClick={() => void stop()}>
              <Square size={14} aria-hidden /> {t('voice.stop')}
            </button>
          </>
        )}
        {(active || onCancel) && state !== 'saving' && (
          <button
            type="button"
            className="btn ghost voice-btn"
            onClick={() => void cancel()}
            aria-label={t('voice.cancel')}
            title={t('voice.cancel')}
          >
            <X size={15} aria-hidden />
          </button>
        )}
        {!active && devices.length > 1 && (
          <Select
            className="voice-device"
            value={deviceId}
            aria-label={t('voice.microphone')}
            options={[
              { value: '', label: t('voice.defaultMicrophone') },
              ...devices.map((d, i) => ({
                value: d.deviceId,
                label: d.label || t('voice.microphoneN', { n: i + 1 }),
              })),
            ]}
            onChange={setDeviceId}
          />
        )}
      </div>
      {/* Annoncé aux lecteurs d'écran : début, pause et fin de l'enregistrement. */}
      <p className="voice-status" role="status" aria-live="polite">
        {state === 'recording'
          ? t('voice.recording')
          : state === 'paused'
            ? t('voice.paused')
            : state === 'saving'
              ? t('voice.saving')
              : ''}
      </p>
      {error && <p className="voice-error">{t(`voice.errors.${error}`)}</p>}
    </div>
  );
}
