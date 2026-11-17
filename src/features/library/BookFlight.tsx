import { useAnimate } from 'motion/react';
import { useEffect } from 'react';
import { useLibrary } from '@/store/library';
import { bookCoverElement, rectOf, useFlight, type Flight, type FlightRect } from '@/store/flight';
import { useThemeStore } from '@/store/theme';
import { useWorkspace } from '@/store/workspace';
import { CoverFace } from './CoverFace';
import { bookCover } from './model';
import { t } from '@/i18n';
import './library.css';

const EASE = [0.2, 0.8, 0.2, 1] as const;
/** Angle de la couverture ouverte, autour de la reliure. */
const OPEN = -112;

const box = ({ x, y, width, height }: FlightRect) => ({ left: x, top: y, width, height });

/** Zone de la page (là où le carnet s'ouvre). */
const pageArea = (): FlightRect => {
  const main = document.querySelector('main.main');
  return main ? rectOf(main) : { x: 0, y: 0, width: innerWidth, height: innerHeight };
};

/** Le livre apparaît après le rendu de l'étagère (chargée à la demande, virtualisée) : on l'attend un peu. */
function waitForBook(id: string, frames = 30): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const look = (left: number) => {
      const el = bookCoverElement(id);
      if (el || left === 0) resolve(el);
      else requestAnimationFrame(() => look(left - 1));
    };
    look(frames);
  });
}

/**
 * Carnet en vol (#87, maquette de la bibliothèque) : copie de la couverture posée au-dessus de
 * l'interface, qui va de son livre à la zone de la page puis s'ouvre comme un livre (rotation
 * autour de la reliure) sur une feuille de la couleur de la page ; au retour, la page se
 * referme et rejoint sa place sur l'étagère. Purement décoratif (`aria-hidden`, aucun clic
 * capté) ; jamais lancé quand les animations sont coupées (`store/flight.ts`).
 */
export default function BookFlight({ flight }: { flight: Flight }) {
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === flight.id));
  const appearance = useLibrary((s) => s.metas.get(flight.id)?.appearance);

  useEffect(() => {
    const speed = useThemeStore.getState().theme.motion.duration;
    const d = (seconds: number) => ({ duration: seconds * speed, ease: EASE });
    const root = scope.current;
    const cover = root.querySelector<HTMLElement>('.book-flight-cover')!;
    let cancelled = false;
    const run = async () => {
      if (flight.dir === 'open' && flight.from) {
        await animate(root, box(pageArea()), d(0.38));
        await animate(cover, { rotateY: OPEN }, d(0.36));
        await animate(root, { opacity: 0 }, d(0.16));
      } else {
        // La page se présente ouverte, puis se referme.
        await animate(cover, { rotateY: OPEN }, { duration: 0 });
        await animate(root, { opacity: 1 }, d(0.12));
        await animate(cover, { rotateY: 0 }, d(0.3));
        const book = await waitForBook(flight.id);
        if (cancelled) return;
        if (book) {
          await animate(root, box(rectOf(book)), d(0.38));
        } else {
          // Livre hors de la vue (filtre, défilement) : la couverture se range en s'effaçant.
          await animate(root, { opacity: 0, scale: 0.6 }, d(0.24));
        }
      }
      if (!cancelled) useFlight.getState().land(flight.key);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [animate, flight, scope]);

  if (!page) return null;
  const start = flight.dir === 'open' && flight.from ? flight.from : pageArea();
  const title = page.title || t('common.untitled');
  return (
    <div
      ref={scope}
      className="book-flight"
      aria-hidden
      style={{ ...box(start), opacity: flight.dir === 'open' ? 1 : 0 }}
    >
      <div className="book-flight-paper" />
      <div className="book-flight-cover">
        <CoverFace
          cover={bookCover(page.id, appearance)}
          title={title}
          kind={page.kind}
          icon={page.icon}
          pageId={page.id}
          updatedAt={page.updatedAt}
        />
      </div>
    </div>
  );
}
