/** Vrai quand l'interface tourne dans l'app Tauri (desktop ou mobile). */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Libellé de la touche de commande selon la plateforme (⌘ ou Ctrl). */
export const modKey = isMac ? "⌘" : "Ctrl";
