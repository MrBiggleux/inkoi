import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './platform';

/** Miroir de `notylus_links::LinkPreview`. */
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

/**
 * Version navigateur : seules les API oEmbed ouvertes au CORS sont lisibles,
 * les autres sites donnent un aperçu minimal.
 */
async function previewInBrowser(url: string): Promise<LinkPreview> {
  const endpoint = oembedEndpoint(url);
  if (!endpoint) return basicPreview(url);
  // Réseau coupé ou API indisponible : on se contente de l'aperçu minimal.
  const response = await fetch(endpoint).catch(() => null);
  if (!response?.ok) return basicPreview(url);
  const data = await response.json();
  return {
    ...basicPreview(url),
    title: data.title ?? null,
    description: data.author_name ? `par ${data.author_name}` : null,
    image: data.thumbnail_url ?? null,
    siteName: data.provider_name ?? domainOf(url),
    kind: data.type ?? null,
  };
}

// Aperçus déjà demandés : une même adresse n'est récupérée qu'une fois par session.
const cache = new Map<string, Promise<LinkPreview>>();

export function fetchLinkPreview(url: string, refresh = false): Promise<LinkPreview> {
  if (!refresh && cache.has(url)) return cache.get(url)!;
  const request = (
    isTauri ? invoke<LinkPreview>('link_preview', { url }) : previewInBrowser(url)
  ).catch((error) => {
    cache.delete(url);
    throw error;
  });
  cache.set(url, request);
  return request;
}

/** Ouvre un lien dans le navigateur du système (l'app) ou un nouvel onglet (web). */
export async function openExternal(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
