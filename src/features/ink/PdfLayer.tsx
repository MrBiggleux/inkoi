import { memo, useEffect, useRef, useState } from 'react';
import { PAPER_PALETTES } from '@/features/theme/contentColors';
import { useT } from '@/i18n';
import { pdfFrame, type PageBox, type PdfBackground } from './pdfBackground';

const pct = (n: number, of: number) => `${(n / of) * 100}%`;

/**
 * Page PDF en fond d'une page de carnet (#108), sous l'encre. Placée par `pdfFrame` dans la page
 * qui la porte, à sa taille (`page`, ADR 0022 §5), et en pourcentages : la même vue sert à la
 * page et à sa miniature. Le rendu (pdf.js, dans son worker) n'a lieu qu'à
 * l'écran : `active` pour une page du carnet (déjà virtualisée), sinon quand la miniature entre
 * dans la vue. Il suit la taille affichée (`zoom`), après un court délai pendant un zoom continu.
 *
 * Astuce React : la fonction rendue par `useEffect` annule le rendu en cours ; React l'appelle
 * avant l'effet suivant et au démontage, comme un `ngOnDestroy` limité à cet effet.
 */
export const PdfLayer = memo(function PdfLayer({
  bg,
  page,
  active,
  zoom = 1,
}: {
  bg: PdfBackground;
  /** Taille de la page du carnet (`pageSize`) : le même objet d'un rendu à l'autre. */
  page: PageBox;
  /** Page à l'écran ; absent : décidé par la position de la miniature. */
  active?: boolean;
  /** Échelle d'affichage, pour redessiner à la bonne résolution. */
  zoom?: number;
}) {
  const t = useT();
  const ref = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState(false);
  const shown = active ?? seen;

  useEffect(() => {
    if (active !== undefined) return;
    const canvas = ref.current!;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), {
      rootMargin: '200px',
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    const canvas = ref.current!;
    if (!shown) {
      // Hors de l'écran : l'image est libérée (une page A4 nette pèse plusieurs Mo).
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    let cancel = () => {};
    const timer = window.setTimeout(() => {
      // Import paresseux : pdf.js n'est chargé qu'au premier PDF affiché.
      void import('./pdfDocument').then(({ renderPdfPage }) => {
        cancel = renderPdfPage(bg, canvas, canvas.clientWidth || 200, (ok) => setFailed(!ok));
      });
    }, 80);
    return () => {
      window.clearTimeout(timer);
      cancel();
    };
  }, [bg, shown, zoom]);

  const frame = pdfFrame(bg, page);
  return (
    <div
      className={`pdf-layer${failed ? ' failed' : ''}`}
      style={{
        left: pct(frame.x, page.width),
        top: pct(frame.y, page.height),
        width: pct(frame.width, page.width),
        height: pct(frame.height, page.height),
        // Feuille blanche (couleur de contenu) tant que la page se dessine.
        background: failed ? undefined : PAPER_PALETTES.white.background,
      }}
    >
      <canvas ref={ref} aria-hidden />
      {failed && <span className="pdf-missing">{t('ink.pdf.missing')}</span>}
    </div>
  );
});
