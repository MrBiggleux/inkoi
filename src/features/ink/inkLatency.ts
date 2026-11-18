import { useEffect, useRef, useState } from 'react';

/**
 * Latence du trait (ADR 0007, #93) : du pointeur à l'image suivante. Chaque `pointermove`
 * dessiné est horodaté (`event.timeStamp`, même origine que `performance.now()`), puis mesuré au
 * `requestAnimationFrame` qui suit, c'est-à-dire quand le tracé part à l'écran. Cible : < 16 ms
 * (une image à 60 Hz), < 9 ms visé à 120 Hz.
 */

export const LATENCY_SAMPLES = 240;
export const LATENCY_TARGET = 16;

export interface LatencyStats {
  count: number;
  median: number;
  p95: number;
  max: number;
}

/** Médiane, 95e centile et maximum d'une série (millisecondes). */
export function latencyStats(samples: readonly number[]): LatencyStats | null {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  return { count: sorted.length, median: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] };
}

/**
 * Mesure active seulement si `enabled` ; `record(timeStamp)` après chaque dessin du tracé en
 * cours. Les statistiques se rafraîchissent deux fois par seconde (pas un rendu par point).
 */
export function useInkLatency(enabled: boolean) {
  const samples = useRef<number[]>([]);
  const [stats, setStats] = useState<LatencyStats | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setStats(latencyStats(samples.current)), 500);
    return () => clearInterval(timer);
  }, [enabled]);
  const record = (timeStamp: number) => {
    if (!enabled) return;
    requestAnimationFrame(() => {
      const list = samples.current;
      list.push(performance.now() - timeStamp);
      if (list.length > LATENCY_SAMPLES) list.shift();
    });
  };
  const reset = () => {
    samples.current = [];
    setStats(null);
  };
  return { stats: enabled ? stats : null, record, reset };
}
