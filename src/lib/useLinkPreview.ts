import { useEffect, useMemo, useState } from 'react';
import { basicPreview, fetchLinkPreview, type LinkPreview } from './links';

interface State {
  preview: LinkPreview | null;
  loading: boolean;
  failed: boolean;
}

/** Réponse reçue, avec l'adresse qu'elle concerne. */
interface Result {
  url: string;
  preview: LinkPreview;
  failed: boolean;
}

/**
 * Aperçu d'une adresse (mis en cache) ; en cas d'échec, l'aperçu minimal du domaine.
 *
 * Astuce React : rien n'est remis à zéro dans l'effet quand l'adresse change. Le résultat garde
 * son adresse, et l'état affiché en est dérivé pendant le rendu : une réponse pour une autre
 * adresse est simplement ignorée, l'aperçu minimal s'affiche en attendant.
 */
export function useLinkPreview(url: string | null): State {
  const [result, setResult] = useState<Result | null>(null);
  // Aperçu minimal du domaine, le même objet tant que l'adresse ne change pas : un composant qui
  // en dépend (position de la carte flottante) ne se relance pas à chaque rendu.
  const basic = useMemo(() => (url ? basicPreview(url) : null), [url]);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetchLinkPreview(url)
      .then((preview) => !cancelled && setResult({ url, preview, failed: false }))
      .catch(() => !cancelled && setResult({ url, preview: basicPreview(url), failed: true }));
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!url) return { preview: null, loading: false, failed: false };
  if (result?.url === url)
    return { preview: result.preview, loading: false, failed: result.failed };
  return { preview: basic, loading: true, failed: false };
}
