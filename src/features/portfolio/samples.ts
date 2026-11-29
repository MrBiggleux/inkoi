import { t, type Messages } from '@/i18n';
import { TEXT_COLORS } from '@/features/theme/contentColors';
import type { PortfolioContent, PortfolioItem } from './model';
import { emptyPortfolio } from './ops';

/** Couleur de contenu par son identifiant stable (le nom visible dépend de la langue). */
export const ink = (id: (typeof TEXT_COLORS)[number]['id']) =>
  TEXT_COLORS.find((c) => c.id === id)!.color;

/**
 * Illustration abstraite pour la démo, en SVG (aucun fichier ni ressource extérieure) : un
 * dégradé et quelques formes aux couleurs de contenu d’Inkoi.
 */
export function artworkSvg(
  from: string,
  to: string,
  width: number,
  height: number,
  motif: 'sun' | 'waves' | 'grid',
): string {
  const shapes =
    motif === 'sun'
      ? `<circle cx="${width * 0.7}" cy="${height * 0.35}" r="${width * 0.18}" fill="${to}" opacity=".85"/><rect y="${height * 0.72}" width="${width}" height="${height * 0.28}" fill="${from}" opacity=".6"/>`
      : motif === 'waves'
        ? [0, 1, 2, 3]
            .map(
              (i) =>
                `<path d="M0 ${height * (0.35 + i * 0.16)} Q ${width / 4} ${height * (0.25 + i * 0.16)} ${width / 2} ${height * (0.35 + i * 0.16)} T ${width} ${height * (0.35 + i * 0.16)}" stroke="${to}" stroke-width="${height * 0.04}" fill="none" opacity="${0.4 + i * 0.15}"/>`,
            )
            .join('')
        : Array.from({ length: 16 }, (_, i) => {
            const x = (i % 4) * (width / 4);
            const y = Math.floor(i / 4) * (height / 4);
            return `<rect x="${x + 6}" y="${y + 6}" width="${width / 4 - 12}" height="${height / 4 - 12}" rx="10" fill="${i % 3 ? to : from}" opacity="${0.35 + (i % 4) * 0.15}"/>`;
          }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}" stop-opacity=".55"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/>${shapes}</svg>`;
}

/** La même illustration en adresse `data:`, pour un `<img>` sans fichier. */
export const svgDataUrl = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const artwork = (...args: Parameters<typeof artworkSvg>) => svgDataUrl(artworkSvg(...args));

/**
 * Portfolio d'exemple de la démo : images, vidéo, liens et note, avec des étiquettes, écrits dans
 * la langue de l'interface au moment de la création.
 */
export function inspirationSample(): PortfolioContent {
  const tag = (key: keyof Messages['samples']['inspiration']['tags']) =>
    t(`samples.inspiration.tags.${key}`);
  const day = (n: number) => new Date(Date.UTC(2026, 10, n, 9)).toISOString();
  const image = (
    id: string,
    title: string,
    url: string,
    ratio: number,
    tags: string[],
    n: number,
    caption?: string,
  ): PortfolioItem => ({
    id,
    kind: 'image',
    title,
    url,
    ratio,
    tags,
    addedAt: day(n),
    ...(caption && { caption }),
  });
  const items: PortfolioItem[] = [
    image(
      'affiche',
      t('samples.inspiration.poster'),
      artwork(ink('orange'), ink('yellow'), 600, 800, 'sun'),
      800 / 600,
      [tag('posters'), tag('colors')],
      12,
      t('samples.inspiration.posterCaption'),
    ),
    {
      id: 'video',
      kind: 'video',
      title: 'Big Buck Bunny (Blender Foundation)',
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      tags: [tag('animation')],
      addedAt: day(11),
    },
    image(
      'vagues',
      t('samples.inspiration.waves'),
      artwork(ink('blue'), ink('green'), 800, 500, 'waves'),
      500 / 800,
      [tag('patterns')],
      10,
    ),
    {
      id: 'note',
      kind: 'note',
      title: '',
      text: t('samples.inspiration.note'),
      tags: [tag('ideas')],
      addedAt: day(9),
    },
    image(
      'grille',
      t('samples.inspiration.grid'),
      artwork(ink('purple'), ink('pink'), 640, 640, 'grid'),
      1,
      [tag('colors'), tag('patterns')],
      8,
    ),
    {
      id: 'art-nouveau',
      kind: 'link',
      title: t('samples.inspiration.artNouveau'),
      url: t('samples.inspiration.artNouveauUrl'),
      caption: t('samples.inspiration.artNouveauCaption'),
      tags: [tag('references')],
      addedAt: day(7),
    },
    image(
      'soleil',
      t('samples.inspiration.summer'),
      artwork(ink('red'), ink('orange'), 800, 600, 'sun'),
      600 / 800,
      [tag('posters')],
      6,
    ),
    {
      id: 'blender',
      kind: 'link',
      title: 'Blender',
      url: 'https://www.blender.org',
      tags: [tag('tools')],
      addedAt: day(5),
    },
  ];
  return { ...emptyPortfolio(), items };
}
