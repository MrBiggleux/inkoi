import {
  memo,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { useT } from '@/i18n';
import type { PageBox, PdfBackground } from './pdfBackground';
import { linkAt, shownUrl, type PdfLink } from './pdfLinks';

/** Zone de toucher visée au doigt et au stylet, en pixels à l'écran. */
const TOUCH_TARGET = 44;
/** Attente avant de lire les liens d'une page : une page qui ne fait que défiler n'est pas lue. */
const READ_DELAY = 120;

const pct = (n: number, of: number) => `${(n / of) * 100}%`;

/**
 * Liens du PDF d'une page de carnet (#562), en mode « Liens » seulement : hors de ce mode, la
 * couche n'existe pas, rien n'est lu et un tracé ne peut rien ouvrir. Elle couvre la page, donc
 * aucun tracé ne commence dessous. Les liens de cette page sont demandés à pdf.js (dans son
 * worker) une fois la page restée à l'écran, et oubliés quand elle le quitte.
 *
 * Clavier : un seul arrêt de tabulation par page (le lien courant), les flèches passent d'un lien
 * à l'autre dans l'ordre de lecture, Début et Fin vont aux extrémités, Entrée ou Espace suit le
 * lien. Un calendrier de 400 cases ne demande pas 400 tabulations pour être traversé.
 *
 * Astuce React : c'est le motif « roving tabindex ». L'index du lien courant est un état ; React
 * redonne `tabIndex={0}` au bon bouton à chaque rendu, là où Angular passerait par une directive
 * `FocusKeyManager`.
 */
export const PdfLinksLayer = memo(function PdfLinksLayer({
  bg,
  page,
  pageId,
  scale,
  onFollow,
}: {
  bg: PdfBackground;
  /** Taille de la page du carnet (`pageSize`) : les zones y sont placées comme le fond. */
  page: PageBox;
  pageId: string;
  scale: number;
  /** Lien suivi : la page du carnet, son fond PDF et le lien. */
  onFollow: (pageId: string, bg: PdfBackground, link: PdfLink) => void;
}) {
  const t = useT();
  const [links, setLinks] = useState<PdfLink[]>([]);
  const [active, setActive] = useState(0);
  // Dernier pointeur posé : la souris vise juste, le doigt et le stylet ont droit à une marge.
  const coarse = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      // Import paresseux : pdf.js n'est chargé qu'au premier PDF affiché.
      void import('./pdfDocument')
        .then(({ pdfPageLinks }) => pdfPageLinks(bg, page))
        // PDF absent ou abîmé : la page n'a pas de lien, et le fond le dit déjà (`PdfLayer`).
        .catch((): PdfLink[] => [])
        .then((found) => {
          if (!cancelled) setLinks(found);
        });
    }, READ_DELAY);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [bg, page]);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const hit = (event.target as HTMLElement).closest<HTMLElement>('[data-link]');
    let link: PdfLink | null;
    if (event.detail === 0 && hit) {
      // Entrée ou Espace sur un lien (un clic sans pointeur) : ce lien-là.
      link = links[Number(hit.dataset.link)] ?? null;
    } else {
      // Un pointeur : le point visé décide, pas le bouton du dessus. Deux zones peuvent se
      // recouvrir et la plus grande venir après dans l'ordre de lecture : la plus petite
      // l'emporte (`linkAt`). Au doigt et au stylet, à côté d'une zone, le lien le plus proche
      // dans la limite d'une zone de 44 px ; à la souris, la zone exacte.
      const box = event.currentTarget.getBoundingClientRect();
      link =
        linkAt(
          links,
          { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale },
          coarse.current ? TOUCH_TARGET / scale : 0,
        ) ??
        // Au bord d'une zone, le navigateur arrondit `clientX` / `clientY` à l'entier : un clic
        // reçu par un lien peut tomber un demi-pixel hors de sa zone. Le moteur a déjà dit que le
        // clic est sur ce lien : on le suit.
        (hit ? (links[Number(hit.dataset.link)] ?? null) : null);
    }
    if (link) onFollow(pageId, bg, link);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Avec un modificateur, la touche est à quelqu'un d'autre (Alt + ← : le retour du carnet).
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = Number((event.target as HTMLElement).dataset.link);
    const to =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? from + 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? from - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? links.length - 1
              : null;
    if (to === null) return;
    // Les flèches parcourent les liens : elles ne font pas défiler la page en plus. Au bout de
    // la page, il n'y a pas de lien suivant : le focus reste où il est.
    event.preventDefault();
    event.currentTarget.querySelector<HTMLElement>(`[data-link="${to}"]`)?.focus();
  };

  // Seuls les liens prennent le focus dans la couche : le lien atteint devient l'arrêt de Tab.
  const onFocus = (event: FocusEvent<HTMLDivElement>) =>
    setActive(Number((event.target as HTMLElement).dataset.link));
  // Les liens relus (le fond de la page a changé) peuvent être moins nombreux : l'arrêt de Tab
  // revient au premier plutôt que de disparaître.
  const current = active < links.length ? active : 0;

  return (
    <div
      className="pdf-links"
      role="group"
      aria-label={t('ink.links.group')}
      onPointerDown={(event) => {
        coarse.current = event.pointerType !== 'mouse';
      }}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      {links.map((link, index) => {
        // Le rang suffit : la page visée n'est connue qu'à l'appui, et 400 cases d'un calendrier
        // ne doivent pas s'annoncer 400 fois de la même façon.
        const rank = { index: index + 1, count: links.length };
        const label =
          link.target.kind === 'url'
            ? t('ink.links.external', { ...rank, url: shownUrl(link.target.url, 80) })
            : t('ink.links.internal', rank);
        return (
          <button
            key={link.id}
            type="button"
            role="link"
            className="pdf-link"
            data-link={index}
            tabIndex={index === current ? 0 : -1}
            aria-label={label}
            title={label}
            style={{
              left: pct(link.rect.x, page.width),
              top: pct(link.rect.y, page.height),
              width: pct(link.rect.width, page.width),
              height: pct(link.rect.height, page.height),
            }}
          />
        );
      })}
    </div>
  );
});
