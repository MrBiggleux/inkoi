import { useEffect, useState, useSyncExternalStore } from 'react';
import { attachmentUrl } from './attachments';

/*
 * Adresses des pièces jointes (`asset:` dans l'application, `blob:` en démo), résolues une fois par
 * séance : carnets, portfolio, bases et images des documents (ADR 0020) partagent ce cache. Une
 * adresse déjà connue est rendue dès le premier rendu, sans requête ni image vide entre deux.
 */
const known = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Adresse d'une pièce jointe ; une seule requête par identifiant et par séance. */
export function resolveAttachmentUrl(id: string): Promise<string> {
  const url = known.get(id);
  if (url !== undefined) return Promise.resolve(url);
  let wait = pending.get(id);
  if (!wait) {
    const request: Promise<string> = attachmentUrl(id).then(
      (resolved) => {
        // Une demande partie avant une arrivée de pièces jointes a pu être remplacée (plus bas) :
        // elle ne retire que la sienne.
        if (pending.get(id) === request) pending.delete(id);
        known.set(id, resolved);
        listeners.forEach((listener) => listener());
        return resolved;
      },
      (error: unknown) => {
        // Un échec n'est pas gardé : la pièce jointe peut arriver ensuite (synchronisation).
        if (pending.get(id) === request) pending.delete(id);
        throw error;
      },
    );
    pending.set(id, request);
    wait = request;
  }
  return wait;
}

/**
 * Pièces jointes reçues (synchronisation) : une adresse qui avait échoué est redemandée, et ceux
 * qui gardaient un échec (cartes d'une base) l'oublient. Un échec n'est jamais gardé ici.
 */
let arrivals = 0;
const arrivalListeners = new Set<() => void>();
export function attachmentsArrived() {
  arrivals += 1;
  // Une demande en cours a pu partir avant l'arrivée du fichier : les suivantes repartent.
  pending.clear();
  arrivalListeners.forEach((listener) => listener());
}
/** Être prévenu de l'arrivée de pièces jointes ; rend de quoi se désabonner. */
export function onAttachmentsArrived(listener: () => void): () => void {
  arrivalListeners.add(listener);
  return () => arrivalListeners.delete(listener);
}
const readArrivals = () => arrivals;
/** Rang de la dernière arrivée de pièces jointes : redessine quand il en arrive. */
export const useAttachmentArrivals = () =>
  useSyncExternalStore(onAttachmentsArrived, readArrivals, readArrivals);

export interface AttachmentAddress {
  /** Adresse affichable, `null` tant qu'elle n'est pas connue. */
  url: string | null;
  /** Le moteur n'a pas pu donner d'adresse (pièce jointe inconnue, identifiant refusé). */
  failed: boolean;
}

/**
 * Adresse d'une pièce jointe et son état.
 *
 * Astuce React : le cache vit hors de React. `useSyncExternalStore` le lit pendant le rendu et
 * redessine quand il change : un composant remonté affiche donc tout de suite une adresse déjà
 * résolue, sans passer par un état ni par un effet. Côté Angular, ce serait un `signal` partagé
 * lu par le gabarit.
 */
export function useAttachmentAddress(id: string | null | undefined): AttachmentAddress {
  const read = () => (id ? (known.get(id) ?? null) : null);
  const url = useSyncExternalStore(subscribe, read, read);
  // Identifiant dont la demande a échoué (pas l'adresse : elle, vient du cache), et à quelle
  // arrivée de pièces jointes : une arrivée suivante le redemande.
  const arrived = useSyncExternalStore(onAttachmentsArrived, readArrivals, readArrivals);
  const [failed, setFailed] = useState<{ id: string; arrived: number } | null>(null);
  useEffect(() => {
    if (!id || known.has(id)) return;
    let cancelled = false;
    resolveAttachmentUrl(id).catch(() => {
      if (!cancelled) setFailed({ id, arrived });
    });
    return () => {
      cancelled = true;
    };
  }, [id, arrived]);
  return { url, failed: !url && !!id && failed?.id === id && failed.arrived === arrived };
}

/** Adresse affichable d'une pièce jointe (`asset:` dans l'application, `blob:` en démo). */
export const useAttachmentUrl = (id: string | undefined): string | null =>
  useAttachmentAddress(id).url;
