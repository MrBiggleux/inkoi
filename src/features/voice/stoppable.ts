import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';

/** Délai entre deux demandes d'arrêt, tant que l'opération n'a pas rendu la main. */
const AGAIN_MS = 250;

/**
 * Téléchargement ou transcription du moteur, que `signal` arrête. Le moteur ignore l'arrêt d'une
 * opération qu'il ne connaît pas encore (son en route vers lui) : il est redemandé jusqu'à ce
 * qu'elle finisse. Arrêtée, elle rejette toujours avec `cancelled`, même si elle a abouti entre-temps.
 */
export async function stoppable<T>(
  signal: AbortSignal,
  run: (opId: string) => Promise<T>,
): Promise<T> {
  if (signal.aborted) throw new BackendError('cancelled');
  const opId = crypto.randomUUID();
  let timer: ReturnType<typeof setInterval> | undefined;
  const cancel = () => void backend.transcribeCancel(opId).catch(() => undefined);
  const stop = () => {
    timer = setInterval(cancel, AGAIN_MS);
    cancel();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const result = await run(opId);
    if (signal.aborted) throw new BackendError('cancelled');
    return result;
  } finally {
    signal.removeEventListener('abort', stop);
    clearInterval(timer);
  }
}

/** Attend `promise`, ou l'arrêt, qui rejette aussitôt avec `cancelled`. */
export async function orStopped<T>(signal: AbortSignal, promise: Promise<T>): Promise<T> {
  let stop = () => {};
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new BackendError('cancelled'));
  });
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop);
  try {
    return await Promise.race([stopped, promise]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
