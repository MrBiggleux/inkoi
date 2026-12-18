/*
 * Travail long découpé en tranches (ADR 0023, lot W1.5) : un export du tableau entier rend
 * 20 000 tracés et 2 000 objets ; d'un seul tenant, il gèlerait l'interface plusieurs secondes.
 * La boucle demande à chaque pas s'il est temps de rendre la main (`due`), puis attend la tâche
 * suivante (`pause`). Rien d'autre ne marche pareil dans les trois WebView : un `OffscreenCanvas`
 * dans un worker n'a ni les polices chargées par la page ni le même support d'une WebView à
 * l'autre (WebKitGTK, WKWebView d'un macOS plus ancien).
 *
 * Une annulation (`signal`) est vue à chaque pause : l'appel est rejeté avec sa raison.
 */

/** Durée d'une tranche : sous les 50 ms d'une tâche longue, avec de la marge pour le navigateur. */
export const SLICE_MS = 12;

export interface Pace {
  /** Vrai quand la tranche en cours a assez duré. */
  due(): boolean;
  /** Rend la main au navigateur, puis vérifie l'annulation. */
  pause(): Promise<void>;
}

/** Une tâche à part, sans le délai minimal de `setTimeout` (4 ms après quelques imbrications). */
function nextTask(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((r) => setTimeout(r, 0));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

export function stopIfAborted(signal?: AbortSignal) {
  // La raison de l'annulation telle quelle (une `DOMException` n'est pas une `Error` partout).
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
}

export function pace(signal?: AbortSignal, slice = SLICE_MS): Pace {
  let start = performance.now();
  return {
    due: () => performance.now() - start >= slice,
    async pause() {
      stopIfAborted(signal);
      await nextTask();
      stopIfAborted(signal);
      start = performance.now();
    },
  };
}
