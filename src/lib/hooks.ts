import { useEffect, useRef } from "react";

/**
 * Retarde l'appel de `fn` jusqu'à `delay` ms d'inactivité.
 * L'appel en attente est exécuté au démontage : rien n'est perdu en changeant de page.
 */
export function useDebouncedCallback<A extends unknown[]>(fn: (...args: A) => void, delay: number) {
  const fnRef = useRef(fn);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; args: A } | null>(null);
  fnRef.current = fn;

  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current.timer);
        fnRef.current(...pending.current.args);
      }
    },
    [],
  );

  return (...args: A) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      args,
      timer: setTimeout(() => {
        pending.current = null;
        fnRef.current(...args);
      }, delay),
    };
  };
}

/** Exécute `handler` sur un raccourci clavier global (Ctrl ou ⌘ + touche). */
export function useHotkey(key: string, handler: () => void) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === key) {
        event.preventDefault();
        handlerRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [key]);
}
