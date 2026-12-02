import { toEmbed } from './embed';
import type { LinkPreview } from './links';

/*
 * Disposition et textes d'un bloc d'aperçu de lien (`linkPreview`), façon Craft :
 *
 * - `row` : une ligne, l'icône du site et le titre ;
 * - `small` : petite carte, le texte et une vignette à côté ;
 * - `card` : carte, l'image au-dessus du texte ;
 * - `player` : le lecteur du service (vidéo YouTube, Vimeo…, ou page intégrée), pour une adresse
 *   que `toEmbed` reconnaît.
 *
 * L'attribut `layout` vaut `null` pour un bloc d'avant ce choix : il garde l'allure qu'il avait (une
 * carte pour une vidéo, une petite carte sinon). Une valeur absente ou inconnue (retirée par une
 * version d'avant, écrite par une plus récente) s'affiche de même, sans que rien ne soit réécrit.
 *
 * Titre et description sont ceux du bloc, que l'utilisateur peut changer. `siteTitle` et
 * `siteDescription` notent la dernière valeur reçue du site : une actualisation ne remplace un
 * texte que s'il est vide ou encore égal à celle-ci. Une note absente (bloc d'avant, ou retirée
 * par une version d'avant) fait tenir le texte pour saisi : il n'est jamais écrasé.
 */

export const LINK_LAYOUTS = ['row', 'small', 'card', 'player'] as const;
export type LinkLayout = (typeof LINK_LAYOUTS)[number];

export type Attrs = Record<string, unknown>;

export const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

/** Le site présente-t-il une vidéo (`og:type` ou oEmbed) ? */
export const isVideoKind = (kind: unknown): boolean =>
  typeof kind === 'string' && kind.startsWith('video');

/** Disposition d'un bloc qui n'en a pas choisi : celle qu'il avait avant ce choix. */
export const defaultLayout = (attrs: Attrs): Exclude<LinkLayout, 'player'> =>
  isVideoKind(attrs.kind) ? 'card' : 'small';

/** Dispositions offertes pour une adresse : le lecteur seulement si le service est reconnu. */
export const layoutsFor = (url: string): readonly LinkLayout[] =>
  toEmbed(url) ? LINK_LAYOUTS : LINK_LAYOUTS.filter((layout) => layout !== 'player');

/** Disposition affichée : la choisie si elle est connue et possible, sinon celle par défaut. */
export function linkLayoutOf(attrs: Attrs): LinkLayout {
  const chosen = attrs.layout;
  const url = typeof attrs.url === 'string' ? attrs.url : '';
  if (
    (LINK_LAYOUTS as readonly unknown[]).includes(chosen) &&
    layoutsFor(url).includes(chosen as LinkLayout)
  )
    return chosen as LinkLayout;
  return defaultLayout(attrs);
}

export type LinkText = 'title' | 'description';
const SITE_KEY = { title: 'siteTitle', description: 'siteDescription' } as const;

/**
 * Bloc dont l'aperçu reste à charger. `pending` est celui qu'écrit cette version : une version
 * d'avant ne le connaît pas, ne recharge rien et garde le titre du bloc (elle remplaçait titre et
 * description par ceux du site pour tout bloc `loading`). `loading` reste lu, pour les blocs écrits
 * par une version d'avant ou par un import qui ne donne pas de titre (Notion, Keep, OneNote).
 * L'actualisation demandée par l'utilisateur, elle, est un état local de l'appareil.
 */
export const PREVIEW_PENDING = 'pending';
export const wantsPreview = (status: unknown): boolean =>
  status === 'loading' || status === PREVIEW_PENDING;

/**
 * Attributs d'un bloc après un aperçu reçu du site : image, icône, nom, type, et titre et
 * description du site dans `siteTitle` / `siteDescription`. Jamais `title` ni `description` : ils
 * ne tiennent que ce que l'utilisateur ou un import y a mis, et le site se montre quand ils sont
 * vides (`shownTexts`). Un réimport voit ainsi la page telle qu'importée, et une version d'avant
 * n'a rien à écraser. Un échec de lecture, lui, n'écrit rien (`LinkPreviewBlock.tsx`).
 */
export function withPreview(preview: LinkPreview): Attrs {
  const next: Attrs = {};
  for (const key of ['image', 'siteName', 'favicon', 'kind'] as const)
    next[key] = preview[key] ?? null;
  return { ...next, ...siteTexts(preview) };
}

/**
 * Titre et description du site, tout juste relus. Un texte que le site ne donne pas est noté `''` :
 * le site a été lu, inutile de le relire à chaque ouverture.
 */
export const siteTexts = (preview: LinkPreview): Attrs => ({
  siteTitle: text(preview.title) ?? '',
  siteDescription: text(preview.description) ?? '',
});

/** Le site a-t-il déjà été lu pour ce bloc (une note, même vide, de son titre ou de sa description) ? */
const siteKnown = (attrs: Attrs) =>
  typeof attrs.siteTitle === 'string' || typeof attrs.siteDescription === 'string';

/**
 * Carte prête qui n'a ni titre ni note du site : elle ne montrerait que le domaine. Cela arrive
 * quand une version d'avant a retouché la page autour d'elle (elle retire les notes, qu'elle ne
 * connaît pas). Elle relit son aperçu quand elle approche de l'écran, comme un bloc `pending`.
 * Un bloc d'avant ce lot dont le site n'avait pas de titre est relu de même, une fois.
 */
export const lostSiteTexts = (attrs: Attrs): boolean =>
  attrs.status === 'ready' && text(attrs.title) === null && !siteKnown(attrs);

/**
 * Le texte du bloc diffère-t-il de celui du site ? `title` d'un bloc d'avant ce lot (venu du site,
 * sans note) compte comme saisi : on ne sait pas d'où il vient.
 */
export const ownText = (attrs: Attrs, key: LinkText): boolean =>
  text(attrs[key]) !== null && attrs[key] !== attrs[SITE_KEY[key]];

/** Textes que l'utilisateur a changés (ou dont on ne sait pas s'ils viennent du site). */
export const hasOwnTexts = (attrs: Attrs): boolean =>
  ownText(attrs, 'title') || ownText(attrs, 'description');

/**
 * « Rétablir » a-t-il un sens pour ce texte ? Il le remplace par celui du site : jamais quand le
 * site, déjà lu, n'en a pas (ce serait effacer le texte saisi). Site jamais lu : il faudra le lire.
 */
export const canRestore = (attrs: Attrs, key: LinkText): boolean =>
  ownText(attrs, key) && (text(attrs[SITE_KEY[key]]) !== null || !siteKnown(attrs));

/** Le texte du site, s'il est noté ; `undefined` si le site n'a jamais été lu pour ce bloc. */
export const noteOf = (attrs: Attrs, key: LinkText): string | null | undefined =>
  siteKnown(attrs) ? text(attrs[SITE_KEY[key]]) : undefined;

/**
 * Titre et description montrés : ceux du bloc, ou ceux du site quand le champ a été vidé. La
 * disposition en ligne et le lecteur n'en montrent pas la description.
 */
export function shownTexts(attrs: Attrs): { title: string | null; description: string | null } {
  const layout = linkLayoutOf(attrs);
  return {
    title: text(attrs.title) ?? text(attrs.siteTitle),
    description:
      layout === 'row' || layout === 'player'
        ? null
        : (text(attrs.description) ?? text(attrs.siteDescription)),
  };
}
