/**
 * Conversions de couleurs pour le sélecteur : texte CSS (#rgb, #rrggbb, #rrggbbaa,
 * rgb(), rgba()) ↔ composantes RVB ↔ teinte / saturation / valeur.
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** Opacité 0..1 */
  a: number;
}

export interface Hsva {
  /** Teinte 0..360 */
  h: number;
  /** Saturation 0..1 */
  s: number;
  /** Valeur (luminosité) 0..1 */
  v: number;
  a: number;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;

/** Lit une couleur CSS ; `null` si le format n'est pas reconnu. */
export function parseColor(input: string): Rgba | null {
  const text = input.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    let digits = hex[1];
    if (digits.length <= 4) digits = [...digits].map((c) => c + c).join('');
    const n = (i: number) => parseInt(digits.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: digits.length === 8 ? round(n(6) / 255, 2) : 1 };
  }
  const fn =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(text);
  if (fn) {
    const alpha = fn[4] === undefined ? 1 : Number(fn[4]) / (fn[5] ? 100 : 1);
    return {
      r: clamp(Number(fn[1]), 0, 255),
      g: clamp(Number(fn[2]), 0, 255),
      b: clamp(Number(fn[3]), 0, 255),
      a: clamp(alpha, 0, 1),
    };
  }
  return null;
}

const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, '0');

/** `#rrggbb` sans l'opacité. */
export const toHex = ({ r, g, b }: Rgba) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Texte CSS : `#rrggbb` si opaque, sinon `rgba(…)` (lisible et accepté partout). */
export function formatColor(color: Rgba): string {
  if (color.a >= 1) return toHex(color);
  return `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${round(color.a, 2)})`;
}

export function rgbaToHsva({ r, g, b, a }: Rgba): Hsva {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const delta = max - Math.min(rn, gn, bn);
  let h = 0;
  if (delta) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
  }
  return { h: (h * 60 + 360) % 360, s: max ? delta / max : 0, v: max, a };
}

export function hsvaToRgba({ h, s, v, a }: Hsva): Rgba {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return { r: round(f(5)), g: round(f(3)), b: round(f(1)), a };
}

/** Couleur opaque équivalente sur un fond donné (Word et PDF ignorent la transparence). */
export function flatten(color: Rgba, background: Rgba = { r: 255, g: 255, b: 255, a: 1 }): Rgba {
  const mix = (c: number, b: number) => c * color.a + b * (1 - color.a);
  return {
    r: mix(color.r, background.r),
    g: mix(color.g, background.g),
    b: mix(color.b, background.b),
    a: 1,
  };
}

/** Couleur saisie par l'utilisateur, normalisée et sûre à injecter dans du CSS ; `null` sinon. */
export function safeColor(value: unknown): string | null {
  const parsed = typeof value === 'string' ? parseColor(value) : null;
  return parsed ? formatColor(parsed) : null;
}

/** `#rrggbb` opaque (transparence mélangée au blanc) ; `null` si la couleur est illisible. */
export function solidHex(value: string | null): string | null {
  const parsed = value ? parseColor(value) : null;
  return parsed ? toHex(flatten(parsed)) : null;
}
