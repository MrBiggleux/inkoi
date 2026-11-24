import { useEffect } from 'react';

/**
 * Écran maintenu allumé tant que `active` (mode « en cuisine », D7.6), par l'API Screen Wake
 * Lock quand la WebView la connaît (WebView2, WebKitGTK et WKWebView récents) ; sinon rien. Le
 * verrou tombe quand la fenêtre est cachée : il est repris à son retour.
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    const api = (
      navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinel> } }
    ).wakeLock;
    if (!active || !api) return;
    let sentinel: WakeLockSentinel | null = null;
    let alive = true;
    const take = () => {
      if (document.visibilityState !== 'visible') return;
      api
        .request('screen')
        .then((s) => {
          if (alive) sentinel = s;
          else void s.release();
        })
        // Refusé (économie d'énergie, autorisation) : l'écran suivra son réglage habituel.
        .catch(() => {});
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', take);
      void sentinel?.release().catch(() => {});
    };
  }, [active]);
}
