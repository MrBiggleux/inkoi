import { useEffect, useState } from 'react';
import { basicPreview, fetchLinkPreview, type LinkPreview } from './links';

interface State {
  preview: LinkPreview | null;
  loading: boolean;
  failed: boolean;
}

/** Aperçu d'une adresse (mis en cache) ; en cas d'échec, l'aperçu minimal du domaine. */
export function useLinkPreview(url: string | null): State {
  const [state, setState] = useState<State>({ preview: null, loading: !!url, failed: false });

  useEffect(() => {
    if (!url) return setState({ preview: null, loading: false, failed: false });
    let cancelled = false;
    setState({ preview: basicPreview(url), loading: true, failed: false });
    fetchLinkPreview(url)
      .then((preview) => !cancelled && setState({ preview, loading: false, failed: false }))
      .catch(
        () => !cancelled && setState({ preview: basicPreview(url), loading: false, failed: true }),
      );
    return () => {
      cancelled = true;
    };
  }, [url]);

  return state;
}
