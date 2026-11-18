import { create } from 'zustand';
import { reducedMotion } from '@/lib/motion';
import { useUiStore } from './ui';
import { useWorkspace } from './workspace';

/** Rectangle à l'écran (coordonnées de la fenêtre). */
export interface FlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Ouverture d'un carnet (#87) : la couverture cliquée « vole » jusqu'à la zone de la page et
 * s'ouvre ; au retour à la bibliothèque, la page se referme et rejoint son livre.
 */
export interface Flight {
  id: string;
  dir: 'open' | 'close';
  /** Couverture de départ (ouverture) ; au retour, le livre est cherché une fois l'étagère affichée. */
  from: FlightRect | null;
  /** Nouveau vol : l'animation repart même pour le même livre. */
  key: number;
}

interface FlightState {
  flight: Flight | null;
  land: (key: number) => void;
}

export const useFlight = create<FlightState>((set, get) => ({
  flight: null,
  land(key) {
    if (get().flight?.key === key) set({ flight: null });
  },
}));

let counter = 0;

/** Couverture d'un livre affiché dans la bibliothèque. */
export const bookCoverElement = (id: string) =>
  document.querySelector<HTMLElement>(`[data-book-id="${CSS.escape(id)}"] .book-cover`);

export const rectOf = (el: Element): FlightRect => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return { x, y, width, height };
};

/**
 * Lance un vol à chaque passage entre la bibliothèque et une page. Le changement de vue est vu
 * avant que React ne retire la bibliothèque : la couverture cliquée est encore à l'écran et se
 * mesure. Rien quand les animations sont coupées, ni pour un dossier.
 */
export function startBookFlights(): () => void {
  return useUiStore.subscribe((state, previous) => {
    if (state.view === previous.view) return;
    // Entre la bibliothèque et une page seulement (pas d'étagère sur l'accueil).
    if (![state.view, previous.view].includes('library')) return;
    const { currentId, pages } = useWorkspace.getState();
    const page = currentId ? pages.find((p) => p.id === currentId) : undefined;
    if (!page || page.kind === 'folder' || reducedMotion()) {
      useFlight.setState({ flight: null });
      return;
    }
    if (state.view === 'page') {
      const cover = bookCoverElement(page.id);
      useFlight.setState({
        flight: cover ? { id: page.id, dir: 'open', from: rectOf(cover), key: ++counter } : null,
      });
    } else {
      useFlight.setState({ flight: { id: page.id, dir: 'close', from: null, key: ++counter } });
    }
  });
}
