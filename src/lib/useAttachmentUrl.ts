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
    wait = attachmentUrl(id).then(
      (resolved) => {
        pending.delete(id);
        known.set(id, resolved);
        listeners.forEach((listener) => listener());
        return resolved;
      },
      (error: unknown) => {
        // Un échec n'est pas gardé : la pièce jointe peut arriver ensuite (synchronisation).
        pending.delete(id);
        throw error;
      },
    );
    pending.set(id, wait);
  }
  return wait;
}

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
  // Identifiant dont la demande a échoué (pas l'adresse : elle, vient du cache).
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!id || known.has(id)) return;
    let cancelled = false;
    resolveAttachmentUrl(id).catch(() => {
      if (!cancelled) setFailed(id);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);
  return { url, failed: !url && !!id && failed === id };
}

/** Adresse affichable d'une pièce jointe (`asset:` dans l'application, `blob:` en démo). */
export const useAttachmentUrl = (id: string | undefined): string | null =>
  useAttachmentAddress(id).url;
