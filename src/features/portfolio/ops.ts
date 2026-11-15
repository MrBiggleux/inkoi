import { uid } from '@/lib/id';
import { toEmbed } from '@/lib/embed';
import {
  ITEM_KINDS,
  PORTFOLIO_SCHEMA,
  type ItemAttachment,
  type ItemKind,
  type PortfolioContent,
  type PortfolioItem,
  type PortfolioLayout,
  type PortfolioRead,
  type PortfolioSort,
} from './model';

const LAYOUTS: readonly PortfolioLayout[] = ['masonry', 'grid', 'list'];
const SORTS: readonly PortfolioSort[] = ['manual', 'recent', 'title', 'kind'];

export const emptyPortfolio = (): PortfolioContent => ({
  schema: PORTFOLIO_SCHEMA,
  layout: 'masonry',
  sort: 'manual',
  items: [],
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Étiquettes nettoyées : espaces, vides, 60 caractères, doublons sans tenir compte de la casse. */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  return tags
    .map((t) => t.split(/\s+/).filter(Boolean).join(' ').slice(0, 60))
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}

/**
 * Lit le contenu enregistré. `null` : portfolio vide. Une version plus récente ou un contenu
 * abîmé n'est jamais réécrit (l'appelant l'affiche en lecture seule ou signale l'erreur). Les
 * champs inconnus sont gardés.
 */
export function readPortfolio(content: unknown): PortfolioRead {
  if (content === null || content === undefined) return { ok: true, portfolio: emptyPortfolio() };
  if (!isObject(content) || typeof content.schema !== 'number' || !Array.isArray(content.items))
    return { ok: false, reason: 'invalid' };
  if (content.schema > PORTFOLIO_SCHEMA) return { ok: false, reason: 'newer' };
  const items = content.items.filter(
    (i): i is PortfolioItem =>
      isObject(i) && typeof i.id === 'string' && typeof i.kind === 'string',
  );
  if (items.length !== content.items.length) return { ok: false, reason: 'invalid' };
  return {
    ok: true,
    portfolio: {
      ...(content as unknown as PortfolioContent),
      schema: PORTFOLIO_SCHEMA,
      layout: LAYOUTS.includes(content.layout as PortfolioLayout)
        ? (content.layout as PortfolioLayout)
        : 'masonry',
      sort: SORTS.includes(content.sort as PortfolioSort)
        ? (content.sort as PortfolioSort)
        : 'manual',
      items: items.map((i) => ({
        ...i,
        title: typeof i.title === 'string' ? i.title : '',
        tags: Array.isArray(i.tags)
          ? normalizeTags(i.tags.filter((t) => typeof t === 'string'))
          : [],
        addedAt: typeof i.addedAt === 'string' ? i.addedAt : new Date(0).toISOString(),
      })),
    },
  };
}

/** Type d'élément d'un type inconnu (version plus récente) : affiché comme un lien. */
export const displayKind = (item: PortfolioItem): ItemKind =>
  ITEM_KINDS.includes(item.kind as ItemKind) ? (item.kind as ItemKind) : 'link';

const IMAGE_URL = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;

/** Nom lisible tiré d'une adresse : dernier segment du chemin, sinon le domaine. */
function titleOfUrl(url: URL): string {
  const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
  return last && !/^[\w-]{6,}$/.test(last)
    ? last.replace(/\.[a-z0-9]+$/i, '')
    : url.hostname.replace(/^www\./, '');
}

/** Élément pour une adresse collée : vidéo (lecteur connu), image en ligne ou lien. */
export function itemFromUrl(address: string, now = new Date()): PortfolioItem | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const embed = toEmbed(url.href);
  const kind: ItemKind =
    embed && /YouTube|Vimeo|Dailymotion|Loom/.test(embed.provider)
      ? 'video'
      : IMAGE_URL.test(url.pathname)
        ? 'image'
        : 'link';
  return {
    id: uid(),
    kind,
    title: kind === 'link' || kind === 'video' ? '' : titleOfUrl(url),
    tags: [],
    url: url.href,
    addedAt: now.toISOString(),
  };
}

/** Type d'élément pour un fichier local, d'après son type MIME. */
export function kindOfFile(mime: string): ItemKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return 'file';
}

/** Élément pour un fichier enregistré en pièce jointe. */
export function itemFromAttachment(
  attachment: ItemAttachment,
  extra: Partial<Pick<PortfolioItem, 'thumbnail' | 'ratio'>> = {},
  now = new Date(),
): PortfolioItem {
  return {
    id: uid(),
    kind: kindOfFile(attachment.mime),
    title: attachment.name.replace(/\.[a-z0-9]+$/i, ''),
    tags: [],
    attachment,
    ...extra,
    addedAt: now.toISOString(),
  };
}

export const noteItem = (text: string, now = new Date()): PortfolioItem => ({
  id: uid(),
  kind: 'note',
  title: '',
  text,
  tags: [],
  addedAt: now.toISOString(),
});

/** Ajoute des éléments en tête de collection (les plus récents d'abord en ordre manuel). */
export const addItems = (p: PortfolioContent, items: PortfolioItem[]): PortfolioContent =>
  items.length ? { ...p, items: [...items, ...p.items] } : p;

export function updateItem(
  p: PortfolioContent,
  id: string,
  patch: Partial<Omit<PortfolioItem, 'id'>>,
): PortfolioContent {
  return {
    ...p,
    items: p.items.map((i) =>
      i.id === id ? { ...i, ...patch, ...(patch.tags && { tags: normalizeTags(patch.tags) }) } : i,
    ),
  };
}

export function removeItems(p: PortfolioContent, ids: Iterable<string>): PortfolioContent {
  const set = new Set(ids);
  return { ...p, items: p.items.filter((i) => !set.has(i.id)) };
}

/** Déplace un élément à la place `index` (ordre manuel) ; repasse en ordre manuel. */
export function moveItem(p: PortfolioContent, id: string, index: number): PortfolioContent {
  const from = p.items.findIndex((i) => i.id === id);
  if (from < 0) return p;
  const items = [...p.items];
  const [item] = items.splice(from, 1);
  items.splice(Math.max(0, Math.min(index, items.length)), 0, item);
  return { ...p, sort: 'manual', items };
}

/** Toutes les étiquettes, sans doublon, triées. */
export const allTags = (items: readonly PortfolioItem[], locale?: string): string[] =>
  normalizeTags(items.flatMap((i) => i.tags)).sort((a, b) => a.localeCompare(b, locale));

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export interface PortfolioFilter {
  kind?: ItemKind | null;
  tag?: string | null;
  query?: string;
}

/** Éléments visibles : type, étiquette, recherche (titre, légende, note, adresse, étiquettes). */
export function visibleItems(
  p: PortfolioContent,
  filter: PortfolioFilter,
  locale?: string,
): PortfolioItem[] {
  const q = normalize(filter.query?.trim() ?? '');
  const tag = filter.tag?.toLowerCase();
  const items = p.items.filter(
    (i) =>
      (!filter.kind || displayKind(i) === filter.kind) &&
      (!tag || i.tags.some((t) => t.toLowerCase() === tag)) &&
      (!q ||
        normalize(
          [i.title, i.caption, i.text, i.url, i.attachment?.name, ...i.tags]
            .filter(Boolean)
            .join(' '),
        ).includes(q)),
  );
  switch (p.sort) {
    case 'recent':
      return items.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    case 'title':
      return items.sort((a, b) =>
        (a.title || a.url || '').localeCompare(b.title || b.url || '', locale),
      );
    case 'kind':
      return items.sort(
        (a, b) => ITEM_KINDS.indexOf(displayKind(a)) - ITEM_KINDS.indexOf(displayKind(b)),
      );
    default:
      return items;
  }
}

/** Pièces jointes utilisées (fichier et vignette) : pour l'export et le nettoyage. */
export const attachmentsOf = (p: PortfolioContent): string[] =>
  p.items.flatMap((i) => [i.attachment?.id, i.thumbnail].filter((id): id is string => !!id));
