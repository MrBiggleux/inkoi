import { useLayoutEffect, useRef, useState } from 'react';

/** Taille de la zone d'un widget, suivie au redimensionnement. */
export function useHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(160);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setHeight(Math.max(120, Math.floor(entry.contentRect.height))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, height] as const;
}
