/**
 * Enregistrement d'une note vocale (#321) : micro → `MediaRecorder` → morceaux écrits par le
 * moteur au fil de l'eau (un par seconde). Le niveau du micro est lu par un `AnalyserNode`.
 *
 * Aucun son ne quitte l'appareil : les morceaux ne vont qu'au moteur local.
 */
import { backend } from '@/lib/backend';
import type { FinishedRecording } from '@/lib/recordings';
import { recordingType } from '@/lib/recordings';

/** Intervalle entre deux morceaux écrits (ms) : au plus une seconde perdue en cas de plantage. */
export const CHUNK_MS = 1000;

export type MicError = 'denied' | 'missing' | 'unsupported' | 'other';

/** Raison d'un échec d'accès au micro, pour un message clair. */
export function micError(error: unknown): MicError {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotSupportedError' || name === 'TypeError') return 'unsupported';
  return 'other';
}

/** « 1:05 », « 12:30 », « 1:02:03 ». */
export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Micros disponibles (leurs noms n'apparaissent qu'une fois l'accès accordé). */
export async function microphones(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput');
}

/** Niveau (0 à 1) d'un signal : moyenne quadratique, un peu amplifiée pour la voix. */
export function level(samples: Uint8Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const s of samples) {
    const v = (s - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3);
}

export interface Session {
  readonly id: string;
  pause(): void;
  resume(): void;
  /** Lit le niveau actuel du micro (0 à 1). */
  level(): number;
  /** Arrête et attend l'écriture du dernier morceau : le son devient une pièce jointe. */
  stop(name: string): Promise<FinishedRecording>;
  /** Arrête et jette l'enregistrement. */
  cancel(): Promise<void>;
  /**
   * Arrête sans terminer (bloc retiré, page quittée) : l'enregistrement reste sur le disque et
   * se reprend comme un enregistrement interrompu.
   */
  release(): Promise<void>;
}

/** Évènement : un enregistrement vient d'être laissé à reprendre (`release`). */
export const RECORDINGS_CHANGED = 'inkoi:recordings';

/** Enregistrements en cours dans cette fenêtre : ils ne sont pas « interrompus ». */
export const activeRecordings = new Set<string>();

/** Enregistrements en cours : de quoi envoyer leur dernier morceau avant de quitter. */
const drains = new Set<() => Promise<unknown>>();

/**
 * Avant de quitter (`app/beforeQuit.ts`) : le dernier morceau de chaque enregistrement en cours
 * est demandé et écrit. Rend la fin de ces écritures.
 */
export function drainRecordings(): Promise<void> {
  return Promise.allSettled([...drains].map((drain) => drain())).then(() => undefined);
}

/**
 * Commence un enregistrement. Lève l'erreur d'accès au micro telle quelle (voir `micError`).
 * `onError` signale un morceau impossible à écrire (disque plein…).
 */
export async function startRecording(options: {
  deviceId?: string;
  pageId: string | null;
  onError?: (error: unknown) => void;
}): Promise<Session> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
    throw new DOMException('MediaRecorder', 'NotSupportedError');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: options.deviceId ? { deviceId: { exact: options.deviceId } } : true,
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  let recorder: MediaRecorder;
  try {
    const mime = recordingType();
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  } catch (error) {
    release();
    throw error;
  }
  const recording = await backend
    .recordingStart({ mime: recorder.mimeType || 'audio/webm', pageId: options.pageId })
    .catch((error: unknown) => {
      release();
      throw error;
    });

  // Morceaux écrits dans l'ordre, l'un après l'autre.
  let writing: Promise<unknown> = Promise.resolve();
  recorder.ondataavailable = (event) => {
    if (!event.data.size) return;
    writing = writing
      .then(() => backend.recordingAppend(recording.id, event.data))
      .catch((error: unknown) => options.onError?.(error));
  };

  // Niveau du micro.
  const AudioCtx = window.AudioContext as typeof AudioContext | undefined;
  const context = AudioCtx ? new AudioCtx() : null;
  const analyser = context?.createAnalyser();
  if (context && analyser) {
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
  }
  const samples = new Uint8Array(analyser?.fftSize ?? 0);

  recorder.start(CHUNK_MS);
  activeRecordings.add(recording.id);
  // Avant de quitter : le morceau commencé depuis le dernier envoi part aussi, et l'on attend
  // qu'il soit écrit. L'enregistrement reste en attente, retrouvé au lancement suivant.
  const drain = () =>
    new Promise<void>((resolve) => {
      if (recorder.state === 'inactive') return resolve();
      // Après le gestionnaire `ondataavailable`, posé avant : `writing` porte déjà ce morceau.
      recorder.addEventListener('dataavailable', () => resolve(), { once: true });
      recorder.requestData();
    }).then(() => writing);
  drains.add(drain);
  const ended = () =>
    new Promise<void>((resolve) => {
      if (recorder.state === 'inactive') return resolve();
      recorder.addEventListener('stop', () => resolve(), { once: true });
      recorder.stop();
    });
  const close = async () => {
    drains.delete(drain);
    await ended();
    activeRecordings.delete(recording.id);
    release();
    void context?.close();
    await writing;
  };

  return {
    id: recording.id,
    pause: () => recorder.state === 'recording' && recorder.pause(),
    resume: () => recorder.state === 'paused' && recorder.resume(),
    level() {
      if (!analyser || recorder.state !== 'recording') return 0;
      analyser.getByteTimeDomainData(samples);
      return level(samples);
    },
    async stop(name) {
      await close();
      return backend.recordingFinish(recording.id, name);
    },
    async cancel() {
      await close();
      await backend.recordingDiscard(recording.id);
    },
    async release() {
      await close();
      window.dispatchEvent(new Event(RECORDINGS_CHANGED));
    },
  };
}
