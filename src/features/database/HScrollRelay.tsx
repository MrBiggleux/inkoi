import type { RefObject } from 'react';

/**
 * Barre horizontale relais d'une vue qui défile en largeur (tableau, kanban), posée juste après
 * son conteneur ; `useStickyScrollbar` la mesure et la synchronise, `database.css` la colle au bas
 * de la zone visible (`.hscroll-relay`). Doublure de la barre native, à la souris seulement : ni
 * lue par un lecteur d'écran, ni atteinte par Tab ; le clavier fait défiler la vue elle-même.
 */
export function HScrollRelay({
  barRef,
  width,
}: {
  barRef: RefObject<HTMLDivElement | null>;
  /** Largeur à faire défiler ; 0 quand tout tient (la barre est alors cachée). */
  width: number;
}) {
  return (
    <div className="hscroll-relay" ref={barRef} aria-hidden tabIndex={-1} hidden={!width}>
      <div style={{ width }} />
    </div>
  );
}
