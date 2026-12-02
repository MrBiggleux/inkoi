import { backend } from './backend';

/** Miroir de `inkoi_links::LinkPreview`. */
export interface LinkPreview {
  url: string;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  siteName?: string | null;
  favicon?: string | null;
  kind?: string | null;
}

/** Extensions de fichiers qu'on ne prend pas pour un domaine (`rapport.pdf`). */
const FILE_EXTENSIONS =
  /\.(txt|pdf|docx?|xlsx?|pptx?|csv|json|md|png|jpe?g|gif|svg|webp|zip|exe|mp3|mp4|mov|html?|js|ts|rs)$/i;

/**
 * Reconnaît une adresse web saisie ou collée (`https://…`, `www.…`, `exemple.fr/page`)
 * et la renvoie complète, ou `null` si le texte n'est pas un lien seul.
 */
export function toUrl(text: string): string | null {
  const value = text.trim();
  if (!value || /\s/.test(value)) return null;
  const candidate = /^https?:\/\//i.test(value)
    ? value
    : /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}([/?#].*)?$/i.test(value) &&
        !FILE_EXTENSIONS.test(value)
      ? `https://${value}`
      : null;
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Nom de domaine affiché, sans « www. ». */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const faviconOf = (url: string): string | null => {
  try {
    return new URL('/favicon.ico', url).toString();
  } catch {
    return null;
  }
};

/** Sites dont l'API oEmbed accepte les appels depuis le navigateur (CORS). */
const BROWSER_OEMBED: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'https://www.youtube.com/oembed?format=json&url='],
  [/(^|\.)vimeo\.com$/, 'https://vimeo.com/api/oembed.json?url='],
];

export function oembedEndpoint(url: string): string | null {
  const host = domainOf(url);
  const match = BROWSER_OEMBED.find(([pattern]) => pattern.test(host));
  return match ? match[1] + encodeURIComponent(url) : null;
}

/** Aperçu minimal, toujours disponible : domaine et icône du site. */
export const basicPreview = (url: string): LinkPreview => ({
  url,
  siteName: domainOf(url),
  favicon: faviconOf(url),
});

// Aperçus déjà demandés : une même adresse n'est récupérée qu'une fois par session.
const cache = new Map<string, Promise<LinkPreview>>();
// Échecs récents (hors ligne, site injoignable) : une adresse n'est pas redemandée avant une
// pause, quand une carte repasse à l'écran ; « Actualiser » passe outre.
const failures = new Map<string, number>();
export const FAILURE_PAUSE_MS = 30_000;

/** Le réseau revient (`online`) : la pause après un échec est levée. */
export const forgetLinkFailures = () => failures.clear();

// Adresses dont la réponse est en cache (une promesse déjà tenue).
const answered = new Set<string>();

/**
 * L'issue d'une demande d'aperçu est-elle déjà connue (réponse en cache, ou échec récent) ? Une
 * carte qui se monte n'a alors pas de squelette à montrer, même un instant.
 */
export const knownPreview = (url: string): boolean =>
  answered.has(url) || (failures.has(url) && Date.now() - failures.get(url)! < FAILURE_PAUSE_MS);

/** Nombre d'échecs retenus (essais). */
export const linkFailureCount = () => failures.size;

export function fetchLinkPreview(url: string, refresh = false): Promise<LinkPreview> {
  if (!refresh && cache.has(url)) return cache.get(url)!;
  const failedAt = failures.get(url);
  if (!refresh && failedAt !== undefined && Date.now() - failedAt < FAILURE_PAUSE_MS)
    return Promise.reject(new Error('linkPreview-recent-failure'));
  const request = backend.linkPreview(url).then(
    (preview) => {
      failures.delete(url);
      answered.add(url);
      return preview;
    },
    (error: unknown) => {
      cache.delete(url);
      answered.delete(url);
      // Bornée : les échecs plus vieux que la pause ne servent plus à rien.
      const now = Date.now();
      for (const [old, at] of failures) if (now - at >= FAILURE_PAUSE_MS) failures.delete(old);
      failures.set(url, now);
      throw error;
    },
  );
  cache.set(url, request);
  return request;
}

/** Ouvre un lien dans le navigateur du système (l'app) ou un nouvel onglet (web). */
export const openExternal = (url: string): Promise<void> => backend.openUrl(url);
