import { useEffect, useState } from 'react';
import { forgetLinkFailures } from '@/lib/links';

/*
 * Signal « réessayer » des aperçus de lien en échec. Le réseau revient (`online`) : la pause qui
 * suit un échec est levée, et chaque carte retente une fois. La fenêtre revient au premier plan
 * (`focus` : dans une fenêtre de bureau, `visibilitychange` ne part pas quand une autre application
 * passe devant) : les cartes retentent, mais en respectant cette pause, sans rafale hors ligne. Un
 * seul écouteur de chaque, posé avec le premier abonné et retiré avec le dernier.
 */
const subscribers = new Set<() => void>();

const notify = () => {
  for (const subscriber of [...subscribers]) subscriber();
};
const online = () => {
  forgetLinkFailures();
  notify();
};

function subscribe(callback: () => void): () => void {
  if (!subscribers.size) {
    window.addEventListener('online', online);
    window.addEventListener('focus', notify);
  }
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
    if (subscribers.size) return;
    window.removeEventListener('online', online);
    window.removeEventListener('focus', notify);
  };
}

/** Nombre d'écouteurs posés (essais) : 0 sans abonné, 1 sinon. */
export const retryListeners = () => (subscribers.size ? 1 : 0);

/** Compteur qui avance à chaque signal, tant que `active` le demande (carte en échec). */
export function useRetrySignal(active: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    return subscribe(() => setTick((n) => n + 1));
  }, [active]);
  return tick;
}
