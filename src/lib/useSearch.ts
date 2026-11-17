import { useEffect, useEffectEvent, useState } from 'react';
import { describeError } from '@/i18n';

/**
 * Liste vide partagée : toujours le même tableau, pour qu'un composant puisse comparer les
 * résultats d'un rendu à l'autre (`!==`) sans boucle de rendus.
 */
const NONE: never[] = [];

/** Résultats reçus, avec la requête qu'ils concernent. */
interface Found<T> {
  key: string;
  items: T[];
  error: string | null;
}

export interface SearchState<T> {
  /** Résultats de la requête ; les précédents restent affichés pendant une nouvelle recherche. */
  items: T[];
  error: string | null;
  searching: boolean;
}

/**
 * Recherche retardée (`delay` ms après la dernière frappe) : `key` résume la requête (texte,
 * site…) et `null` n'en lance aucune. Seule la réponse à la requête du moment compte.
 *
 * Astuce React : aucun `setState` au début de l'effet. Les résultats gardent leur requête, et
 * « recherche en cours » en est dérivé pendant le rendu (les résultats ne sont pas ceux de la
 * requête affichée). `useEffectEvent` lit la dernière version de `run` sans relancer l'effet.
 */
export function useSearch<T>(
  key: string | null,
  run: () => Promise<T[]>,
  delay = 250,
): SearchState<T> {
  const [found, setFound] = useState<Found<T> | null>(null);
  const search = useEffectEvent(run);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      search()
        .then((items) => !cancelled && setFound({ key, items, error: null }))
        .catch((e) => !cancelled && setFound({ key, items: [], error: describeError(e) }));
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, delay]);

  if (key === null) return { items: NONE, error: null, searching: false };
  const current = found?.key === key ? found : null;
  return {
    items: current?.items ?? found?.items ?? NONE,
    error: current?.error ?? null,
    searching: !current,
  };
}
