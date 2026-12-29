import { useId, type ReactNode } from 'react';
import {
  STAMP_TEXT_WIDTH,
  stampFit,
  stampText,
  WASHI,
  type StickerId,
  type WashiId,
} from './motifs';

/**
 * Bibliothèque de base (#91) : autocollants, washi tapes et tampons dessinés en SVG. Aucune
 * couleur en dur : la teinte vient des jetons du thème (`currentColor`, posé par `--decor-tone`)
 * et le liseré d'autocollant de `--bg-elev` ; ils suivent donc le thème, le mode sombre et le
 * contraste élevé.
 */

/** Contour « découpé » d'un autocollant : liseré de papier autour du motif. */
const cut = { stroke: 'var(--bg-elev)', strokeWidth: 7, strokeLinejoin: 'round' as const };

const STICKERS: Record<StickerId, () => ReactNode> = {
  star: () => (
    <path
      d="M50 8l12.4 25.2 27.8 4-20.1 19.6 4.7 27.7L50 71.4 25.2 84.5l4.7-27.7L9.8 37.2l27.8-4z"
      fill="currentColor"
      {...cut}
    />
  ),
  heart: () => (
    <path
      d="M50 86S12 62 12 36c0-13 10-22 21-22 8 0 14 5 17 11 3-6 9-11 17-11 11 0 21 9 21 22 0 26-38 50-38 50z"
      fill="currentColor"
      {...cut}
    />
  ),
  flower: () => (
    <g {...cut}>
      {[0, 72, 144, 216, 288].map((a) => (
        <ellipse
          key={a}
          cx="50"
          cy="28"
          rx="15"
          ry="22"
          fill="currentColor"
          transform={`rotate(${a} 50 50)`}
        />
      ))}
      <circle cx="50" cy="50" r="12" fill="var(--bg-elev)" stroke="currentColor" strokeWidth="4" />
    </g>
  ),
  leaf: () => (
    <g {...cut}>
      <path d="M18 82C14 40 44 14 86 14c2 42-24 72-68 68z" fill="currentColor" />
      <path d="M22 78L70 30" stroke="var(--bg-elev)" strokeWidth="4" fill="none" />
    </g>
  ),
  sun: () => (
    <g {...cut}>
      {Array.from({ length: 12 }, (_, i) => (
        <path
          key={i}
          d="M50 4l6 16H44z"
          fill="currentColor"
          transform={`rotate(${i * 30} 50 50)`}
        />
      ))}
      <circle cx="50" cy="50" r="24" fill="currentColor" />
    </g>
  ),
  cloud: () => (
    <path
      d="M26 76c-11 0-18-8-18-17s7-16 16-16c2-12 12-21 25-21 12 0 22 8 25 19 9 1 16 8 16 17 0 10-8 18-18 18z"
      fill="currentColor"
      {...cut}
    />
  ),
  sparkle: () => (
    <g {...cut} fill="currentColor">
      <path d="M44 8c3 22 10 30 32 34-22 4-29 12-32 34-3-22-10-30-32-34 22-4 29-12 32-34z" />
      <path d="M78 56c1 9 5 13 14 14-9 1-13 5-14 14-1-9-5-13-14-14 9-1 13-5 14-14z" />
    </g>
  ),
  check: () => (
    <g {...cut}>
      <circle cx="50" cy="50" r="40" fill="currentColor" />
      <path
        d="M30 51l13 13 27-29"
        fill="none"
        stroke="var(--bg-elev)"
        strokeWidth="9"
        strokeLinecap="round"
      />
    </g>
  ),
  arrow: () => (
    <g {...cut} fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round">
      <path d="M14 78C30 30 60 22 84 28" stroke="var(--bg-elev)" strokeWidth="16" />
      <path d="M14 78C30 30 60 22 84 28" />
      <path d="M70 14l16 14-18 12" />
    </g>
  ),
  bookmark: () => <path d="M28 8h44v84L50 74 28 92z" fill="currentColor" {...cut} />,
};

/** Bande de washi tape : motif dans la teinte, bords déchirés, légèrement translucide. */
function Washi({ pattern }: { pattern: WashiId }) {
  const id = useId().replace(/:/g, '');
  const torn =
    'M4 0' +
    Array.from({ length: 6 }, (_, i) => ` L${i % 2 ? 4 : 0} ${(i + 1) * (50 / 6)}`).join('') +
    ' L246 50' +
    Array.from({ length: 6 }, (_, i) => ` L${i % 2 ? 246 : 250} ${50 - (i + 1) * (50 / 6)}`).join(
      '',
    ) +
    ' Z';
  const paper = 'color-mix(in srgb, currentColor 35%, var(--bg-elev))';
  return (
    <>
      <defs>
        <clipPath id={`${id}c`}>
          <path d={torn} />
        </clipPath>
        <pattern id={`${id}p`} width="16" height="16" patternUnits="userSpaceOnUse">
          {pattern === 'stripes' && (
            <path d="M-4 4l8-8M0 16L16 0M12 20l8-8" stroke="currentColor" strokeWidth="5" />
          )}
          {pattern === 'dots' && <circle cx="8" cy="8" r="3" fill="currentColor" />}
          {pattern === 'grid' && (
            // Traits d'une unité, entiers dans la case : l'export PDF écrit les cases une à une.
            <path d="M0 .5H16M.5 0V16" stroke="currentColor" strokeWidth="1" fill="none" />
          )}
          {pattern === 'zigzag' && (
            <path d="M0 11l4-6 4 6 4-6 4 6" stroke="currentColor" strokeWidth="2" fill="none" />
          )}
        </pattern>
      </defs>
      <g clipPath={`url(#${id}c)`} opacity="0.86">
        <rect width="250" height="50" style={{ fill: paper }} />
        {pattern !== 'plain' && <rect width="250" height="50" fill={`url(#${id}p)`} />}
      </g>
    </>
  );
}

/** Tampon encreur : double cadre et texte en capitales, un peu usé. */
function Stamp({ text }: { text: string }) {
  const { size, squeeze } = stampFit(text);
  return (
    <g fill="none" stroke="currentColor" opacity="0.88">
      <rect x="4" y="4" width="192" height="76" rx="10" strokeWidth="5" />
      <rect x="12" y="12" width="176" height="60" rx="6" strokeWidth="2" />
      <text
        x="100"
        y="43"
        dominantBaseline="central"
        textAnchor="middle"
        fill="currentColor"
        stroke="none"
        fontFamily="var(--font-ui)"
        fontSize={size}
        fontWeight="800"
        letterSpacing="2"
        // Toujours dans le cadre : au besoin, le texte est resserré à sa largeur.
        {...(squeeze && { textLength: STAMP_TEXT_WIDTH, lengthAdjust: 'spacingAndGlyphs' })}
      >
        {text.toUpperCase()}
      </text>
    </g>
  );
}

/** Dessin d'un motif intégré, à la taille de son conteneur. */
export function BuiltinArt({
  type,
  motif: id,
}: {
  type: 'sticker' | 'washi' | 'stamp';
  /** Identifiant du motif (`ref` de la décoration ; `ref` est réservé par React). */
  motif: string;
}) {
  if (type === 'sticker') {
    const draw = STICKERS[id as StickerId] ?? STICKERS.star;
    return (
      <svg viewBox="0 0 100 100" className="decor-art" aria-hidden>
        {draw()}
      </svg>
    );
  }
  if (type === 'washi')
    return (
      <svg viewBox="0 0 250 50" className="decor-art" preserveAspectRatio="none" aria-hidden>
        <Washi pattern={WASHI.includes(id as WashiId) ? (id as WashiId) : 'stripes'} />
      </svg>
    );
  return (
    <svg viewBox="0 0 200 84" className="decor-art" aria-hidden>
      <Stamp text={stampText(id)} />
    </svg>
  );
}
