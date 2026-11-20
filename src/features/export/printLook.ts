import type { PageLook } from '@/features/appearance/model';
import {
  PAGE_ACCENTS,
  PAGE_BACKDROPS,
  PAGE_BACKGROUNDS,
  PAGE_TEXTS,
  PRINT,
} from '@/features/theme/contentColors';
import { DIVIDER_VARIANTS, type DividerVariant } from '@/features/editor/pageLayout';
import { FONT_STACKS } from '@/features/theme/tokens';

/**
 * Apparence d'une page reprise dans les exports HTML et PDF (#315), dans sa variante claire (celle
 * de l'impression) : feuille sur son arrière-plan, couleurs du document, du texte et de l'accent,
 * police (HTML) et séparateurs. Logique pure, testée (`export.test.ts`).
 */
export interface PrintLook {
  /** Page en feuille : arrière-plan CSS (teinte ou dégradé) et image éventuelle. */
  sheet?: { backdrop: string; image?: string };
  /** Couleur du document (de la feuille). */
  paper?: string;
  text?: string;
  accent?: string;
  font?: string;
  divider?: PageLook['divider'];
}

export function printLook(look: PageLook | undefined): PrintLook | undefined {
  if (!look) return undefined;
  const light = <T extends { id: string; light: string }>(list: T[], id: string | undefined) =>
    list.find((x) => x.id === id)?.light;
  const out: PrintLook = {
    paper: light(PAGE_BACKGROUNDS, look.background),
    text: light(PAGE_TEXTS, look.text),
    accent: light(PAGE_ACCENTS, look.accent),
    font: look.font ? FONT_STACKS[look.font] : undefined,
    divider: look.divider,
  };
  if (look.sheet)
    out.sheet = {
      backdrop: light(PAGE_BACKDROPS, look.backdrop) ?? PRINT.backdrop,
      image: look.backdropImage,
    };
  const kept = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
  return Object.keys(kept).length ? (kept as PrintLook) : undefined;
}

/** Première couleur `#rrggbb` d'un fond CSS (un dégradé devient sa première teinte, pour le PDF). */
export function solidOf(css: string): string {
  return /#[0-9a-f]{6}/i.exec(css)?.[0] ?? PRINT.backdrop;
}

/** Tracé à la main d'un séparateur (masque SVG, la couleur vient de l'accent). */
const HAND_MASK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='12' viewBox='0 0 120 12'%3E%3Cpath d='M0 6.5c8-3.6 14-4 22-1.2s13 3.4 21 .6 15-3.8 23-1 13 3.2 21 .4 16-3.4 24-.9 6 1.6 9 1.4' fill='none' stroke='black' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E\")";

/** Déclarations CSS d'un style de séparateur, à la couleur `--accent`. */
const DIVIDER_DECLARATIONS: Record<DividerVariant, string> = {
  thin: `border: 0; border-top: 1px solid ${PRINT.border};`,
  line: 'border: 0; border-top: 2px solid var(--accent);',
  thick: 'border: 0; height: 4px; border-radius: 2px; background: var(--accent);',
  dashed: 'border: 0; border-top: 2px dashed var(--accent);',
  dots: 'border: 0; height: 8px; background: radial-gradient(circle, var(--accent) 2px, transparent 2.6px) center / 28px 8px repeat-x;',
  pattern:
    'border: 0; height: 8px; background: radial-gradient(circle, var(--accent) 1.6px, transparent 2.2px) center / 16px 8px repeat-x;',
  hand: `border: 0; height: 12px; background: var(--accent); -webkit-mask: ${HAND_MASK} center / 120px 12px repeat-x; mask: ${HAND_MASK} center / 120px 12px repeat-x;`,
};

/**
 * Règles CSS des séparateurs (#315, #316) : toutes les variantes (sélecteur de chacune), ou une
 * seule quand `only` est donnée.
 */
export function dividerCss(selector: (variant: DividerVariant) => string, only?: DividerVariant) {
  return (only ? [only] : DIVIDER_VARIANTS)
    .map((v) => `${selector(v)} { ${DIVIDER_DECLARATIONS[v]} }`)
    .join('\n');
}

/** Feuille de style ajoutée à l'export HTML pour reprendre l'apparence de la page. */
export function lookCss(look: PrintLook | undefined): string {
  if (!look) return '';
  const accent = look.accent ?? PRINT.accent;
  const rules: string[] = [];
  const body: string[] = [];
  if (look.text) body.push(`color: ${look.text};`);
  if (look.font) body.push(`font-family: ${look.font};`);
  if (look.paper) body.push(`background: ${look.paper};`);
  if (look.sheet) {
    const image = look.sheet.image ? `url("${look.sheet.image}") center / cover, ` : '';
    rules.push(
      `html { min-height: 100%; background: ${image}${look.sheet.backdrop}; background-attachment: fixed; }`,
    );
    body.push(
      `margin: 40px auto; padding: 48px 56px 64px; border: 1px solid ${PRINT.sheetBorder}; border-radius: 16px;`,
      `box-shadow: 0 8px 32px ${PRINT.sheetShadow};`,
    );
    if (!look.paper) body.push(`background: ${PRINT.paper};`);
    rules.push(
      '@media (max-width: 720px) { body { margin: 0; border-radius: 0; padding: 32px 20px 48px; } }',
      '@media print { html { background: none; } body { margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; } }',
    );
  }
  if (body.length) rules.unshift(`body { ${body.join(' ')} }`);
  if (look.text) rules.push(`h1, h2, h3, h4 { color: ${look.text}; }`);
  if (look.accent)
    rules.push(
      `h1 { border-bottom-color: ${accent}; } a, ul.tasks .box { color: ${accent}; } blockquote { border-left-color: ${accent}; }`,
    );
  if (look.accent) rules.push(`:root { --accent: ${accent}; }`);
  // Style de séparateur de la page : ceux qui n'ont pas le leur (`hr` sans classe).
  if (look.divider) rules.push(dividerCss(() => 'hr:not([class])', look.divider));
  return rules.join('\n');
}
