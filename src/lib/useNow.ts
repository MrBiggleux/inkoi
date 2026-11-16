import { useSyncExternalStore } from 'react';

/** Précision de l'heure partagée : assez pour « en retard » et « il y a 2 minutes ». */
const TICK_MS = 30_000;

let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  if (!listeners.size) {
    // Premier abonné après une pause : l'heure est remise à jour avant la première lecture.
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const notify of listeners) notify();
    }, TICK_MS);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) clearInterval(timer);
  };
}

const snapshot = () => now;

/**
 * Heure actuelle (ms), rafraîchie toutes les 30 secondes, pour un affichage qui en dépend
 * (échéance dépassée, « il y a 2 minutes »).
 *
 * Astuce React : `Date.now()` pendant le rendu n'est pas pur (React Compiler le refuse). L'heure
 * vient ici d'une source extérieure lue par `useSyncExternalStore`, avec une seule minuterie
 * partagée par tous les composants, au lieu d'un `setInterval` par cellule.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, snapshot);
}
