/** Vrai quand l'interface tourne dans l'app Tauri (desktop ou mobile). */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Moteur de démonstration (ADR 0002, `backend/demo.ts`) : `npm run dev` hors de Tauri, ou un
 * build publié avec `VITE_DEMO=1` (démo du site du Bestiaire). Tout est simulé, en mémoire.
 */
export const isDemo =
  !isTauri && (import.meta.env.MODE === 'development' || import.meta.env.VITE_DEMO === '1');

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Libellé de la touche de commande selon la plateforme (⌘ ou Ctrl). */
export const modKey = isMac ? '⌘' : 'Ctrl';
