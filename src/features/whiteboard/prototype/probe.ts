import { latencyStats, type LatencyStats } from '@/features/ink/inkLatency';

/*
 * Instruments de mesure du prototype (#618), communs aux deux moteurs : intervalles entre deux
 * images, tâches longues, latence du trait vue de l'extérieur. Le script
 * `spikes/whiteboard/measure.mjs` les lit par `window.__inkoiWhiteboard`.
 */

/** Deux images : la première est celle où le DOM est prêt, la seconde suit sa peinture. */
export const nextPaint = () =>
  new Promise<number>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now()))),
  );

export interface FrameReport {
  frames: number;
  median: number;
  p95: number;
  max: number;
  /** Images de plus de 50 ms (et de plus de 20 ms : une image manquée à 60 Hz). */
  over50: number;
  over20: number;
  /** Tâches longues (> 50 ms) relevées par le navigateur ; `null` s'il ne les donne pas (WebKit). */
  longTasks: number[] | null;
}

const percentile = (sorted: number[], q: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : 0;

/** Tâches longues, gardées depuis le chargement (Chromium seulement). */
const longTasks: { start: number; duration: number }[] = [];
let longTasksSupported = false;
try {
  if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        longTasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: 'longtask', buffered: true });
    longTasksSupported = true;
  }
} catch {
  longTasksSupported = false;
}

export const tasksBetween = (from: number, to: number) =>
  longTasksSupported
    ? longTasks
        .filter((t) => t.start + t.duration >= from && t.start <= to)
        .map((t) => Math.round(t.duration))
    : null;

/** Relevé des images : de `start()` à `stop()`. */
export function frameRecorder() {
  let times: number[] = [];
  let running = false;
  let from = 0;
  const tick = (now: number) => {
    if (!running) return;
    times.push(now);
    requestAnimationFrame(tick);
  };
  return {
    start() {
      times = [];
      running = true;
      from = performance.now();
      requestAnimationFrame(tick);
    },
    stop(): FrameReport {
      running = false;
      const gaps = times.slice(1).map((t, i) => t - times[i]);
      const sorted = [...gaps].sort((a, b) => a - b);
      return {
        frames: gaps.length,
        median: percentile(sorted, 0.5),
        p95: percentile(sorted, 0.95),
        max: sorted[sorted.length - 1] ?? 0,
        over50: gaps.filter((g) => g > 50).length,
        over20: gaps.filter((g) => g > 20).length,
        longTasks: tasksBetween(from, performance.now()),
      };
    },
  };
}

/**
 * Latence du trait vue de l'extérieur, même définition que `inkLatency.ts` : un `pointermove`
 * bouton enfoncé est horodaté, puis mesuré au `requestAnimationFrame` qui suit. Sert aux deux
 * moteurs à l'identique ; le canevas maison a en plus sa propre mesure, branchée dans son code.
 * `work` : temps passé à traiter le point (du début de l'évènement à la fin de son traitement
 * par la page), ce que coûte le dessin du tracé en cours.
 */
export function strokeLatency() {
  let samples: number[] = [];
  let work: number[] = [];
  let began = 0;
  const onMove = (event: PointerEvent) => {
    if (!event.buttons) return;
    began = performance.now();
    const stamp = event.timeStamp;
    requestAnimationFrame(() => samples.push(performance.now() - stamp));
  };
  const onMoved = (event: PointerEvent) => {
    if (event.buttons && began) work.push(performance.now() - began);
    began = 0;
  };
  return {
    start() {
      samples = [];
      work = [];
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointermove', onMoved);
    },
    stop(): { latency: LatencyStats | null; work: LatencyStats | null } {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointermove', onMoved);
      return { latency: latencyStats(samples), work: latencyStats(work) };
    },
  };
}
