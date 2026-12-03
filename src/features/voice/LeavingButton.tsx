import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { returnFocus } from '@/app/focus';

/**
 * Bouton qui disparaît avec ce qu'il commande (transcription finie, téléchargement terminé) : s'il
 * avait le focus, il va à `to`, sinon à la page, jamais à `<body>` (docs/UI.md §4).
 *
 * Astuce React : le nettoyage d'un effet de mise en page passe avant que l'élément ne quitte la
 * page ; on peut encore y lire qui a le focus.
 */
export function LeavingButton({
  onClick,
  to,
  className = 'btn small ghost',
  children,
}: {
  onClick: () => void;
  to?: () => Element | null;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const target = useRef(to);
  useLayoutEffect(() => {
    target.current = to;
  });
  useLayoutEffect(() => {
    const leaving = ref.current;
    return () => {
      if (leaving && leaving === document.activeElement)
        returnFocus(target.current?.() ?? null, leaving);
    };
  }, []);
  return (
    <button ref={ref} type="button" className={className} onClick={onClick}>
      {children}
    </button>
  );
}
