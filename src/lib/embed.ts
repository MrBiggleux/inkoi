/** Intégration d'un service en ligne dans une page (lecteur vidéo, maquette, carte…). */
export interface Embed {
  provider: string;
  /** Adresse à charger dans le cadre. */
  src: string;
  /** Hauteur par défaut, en px (la largeur suit la page). */
  height: number;
  /** Lecteur vidéo (16:9) : le « lecteur » d'un aperçu de lien, plutôt qu'une page intégrée. */
  video: boolean;
}

interface Provider {
  name: string;
  height: number;
  video?: true;
  match: (url: URL) => string | null;
}

const host = (url: URL) => url.hostname.replace(/^www\./, '').replace(/^m\./, '');

const PROVIDERS: Provider[] = [
  {
    name: 'YouTube',
    height: 405,
    video: true,
    match: (url) => {
      const h = host(url);
      const id =
        h === 'youtu.be'
          ? url.pathname.slice(1)
          : h === 'youtube.com' || h === 'music.youtube.com'
            ? (url.searchParams.get('v') ??
              url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1])
            : null;
      if (!id || !/^[\w-]{6,}$/.test(id)) return null;
      const start = Number.parseInt(url.searchParams.get('t') ?? '', 10);
      return `https://www.youtube-nocookie.com/embed/${id}${start > 0 ? `?start=${start}` : ''}`;
    },
  },
  {
    name: 'Vimeo',
    height: 405,
    video: true,
    match: (url) => {
      const id = host(url) === 'vimeo.com' ? url.pathname.match(/^\/(?:video\/)?(\d+)/)?.[1] : null;
      return id ? `https://player.vimeo.com/video/${id}` : null;
    },
  },
  {
    name: 'Dailymotion',
    height: 405,
    video: true,
    match: (url) => {
      const h = host(url);
      const id =
        h === 'dailymotion.com'
          ? url.pathname.match(/^\/video\/(\w+)/)?.[1]
          : h === 'dai.ly'
            ? url.pathname.slice(1)
            : null;
      return id ? `https://www.dailymotion.com/embed/video/${id}` : null;
    },
  },
  {
    name: 'Loom',
    height: 405,
    video: true,
    match: (url) => {
      const id =
        host(url) === 'loom.com' ? url.pathname.match(/^\/(?:share|embed)\/(\w+)/)?.[1] : null;
      return id ? `https://www.loom.com/embed/${id}` : null;
    },
  },
  {
    name: 'Figma',
    height: 480,
    match: (url) =>
      host(url) === 'figma.com' && /^\/(file|design|proto|board|slides)\//.test(url.pathname)
        ? `https://www.figma.com/embed?embed_host=inkoi&url=${encodeURIComponent(url.href)}`
        : null,
  },
  {
    name: 'Google Maps',
    height: 400,
    match: (url) => {
      const h = host(url);
      if (!(h.startsWith('google.') && url.pathname.startsWith('/maps')) && h !== 'maps.google.com')
        return null;
      if (url.pathname.startsWith('/maps/embed')) return url.href;
      const place = url.pathname.match(/\/place\/([^/]+)/)?.[1];
      const coords = url.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      const query = place
        ? decodeURIComponent(place.replace(/\+/g, ' '))
        : coords
          ? `${coords[1]},${coords[2]}`
          : url.searchParams.get('q');
      return query
        ? `https://maps.google.com/maps?q=${encodeURIComponent(query)}&output=embed`
        : null;
    },
  },
  {
    name: 'CodePen',
    height: 420,
    match: (url) => {
      const m =
        host(url) === 'codepen.io'
          ? url.pathname.match(/^\/([\w-]+)\/(?:pen|full|details|embed)\/(\w+)/)
          : null;
      return m ? `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result` : null;
    },
  },
  {
    name: 'CodeSandbox',
    height: 500,
    match: (url) => {
      const id =
        host(url) === 'codesandbox.io'
          ? url.pathname.match(/^\/(?:s|p\/sandbox|embed)\/([\w-]+)/)?.[1]
          : null;
      return id ? `https://codesandbox.io/embed/${id}` : null;
    },
  },
  {
    name: 'Spotify',
    height: 352,
    match: (url) => {
      const m =
        host(url) === 'open.spotify.com'
          ? url.pathname.match(
              /^\/(?:intl-\w+\/)?(track|album|playlist|episode|show|artist)\/(\w+)/,
            )
          : null;
      return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null;
    },
  },
  {
    name: 'Google Docs',
    height: 600,
    match: (url) =>
      host(url) === 'docs.google.com' &&
      /^\/(document|spreadsheets|presentation|forms)\//.test(url.pathname)
        ? url.href.replace(/\/(edit|view)([?#].*)?$/, '/preview')
        : null,
  },
];

/** Services reconnus (affichés dans le champ d'adresse). */
export const EMBED_PROVIDERS = PROVIDERS.map((p) => p.name);

/** Intégration d'une adresse d'un service connu, sinon `null`. */
export function toEmbed(address: string): Embed | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  for (const provider of PROVIDERS) {
    const src = provider.match(url);
    if (src)
      return { provider: provider.name, src, height: provider.height, video: !!provider.video };
  }
  return null;
}

/**
 * Adresse du cadre d'un lecteur vidéo lancé par un clic : il démarre aussitôt, sans second clic
 * dans le lecteur. Les autres services s'ouvrent tels quels.
 */
export function playingSrc(embed: Embed): string {
  if (!embed.video || embed.provider === 'Loom') return embed.src;
  return `${embed.src}${embed.src.includes('?') ? '&' : '?'}autoplay=1`;
}
