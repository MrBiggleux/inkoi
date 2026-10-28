import { basicPreview, domainOf, oembedEndpoint, type LinkPreview } from '../links';

/**
 * Version navigateur : seules les API oEmbed ouvertes au CORS sont lisibles,
 * les autres sites donnent un aperçu minimal.
 */
export async function previewInBrowser(url: string): Promise<LinkPreview> {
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
