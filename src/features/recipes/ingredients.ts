/**
 * Bloc Ingrédients (D7.5) : chaque ligne est analysée en quantité, unité et reste du texte
 * (« 200 g de farine » → 200, « g », « de farine »). Seules les quantités d'origine et le nombre
 * de personnes de base sont enregistrés ; l'affichage recalcule pour le nombre choisi, arrondi, en
 * fractions lisibles (½, ¾) pour ce qui se compte, en décimales pour les unités métriques. Un
 * ingrédient sans quantité (« sel ») reste tel quel. Sans conversion d'unités (choix de l'auteur).
 * Module pur, testé (`ingredients.test.ts`).
 */

export interface Ingredient {
  /** Quantité d'origine ; `null` sans quantité. */
  qty: number | null;
  /** Fin d'une fourchette (« 2 à 3 œufs »), sinon `null`. */
  qtyMax: number | null;
  unit: string;
  /** Le reste de la ligne (« de farine », « citron, zesté »). */
  text: string;
  /** Intertitre (« Pour la pâte : »), sans quantité. */
  section?: boolean;
}

export interface IngredientsAttrs {
  /** Nombre de personnes de la recette d'origine ; `null` : pas de recalcul. */
  servings: number | null;
  items: Ingredient[];
}

const FRACTIONS: Record<string, number> = {
  '½': 1 / 2,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅕': 1 / 5,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
};
const GLYPHS = Object.keys(FRACTIONS).join('');

/**
 * Unités reconnues (français, anglais, serbe), les plus longues d'abord : une unité n'est lue que
 * suivie d'une espace ou de la fin (« g » de « gâteau » n'en est pas une).
 */
// i18n-ignore : vocabulaire d'analyse, jamais affiché.
const UNITS =
  'cuillères à soupe|cuillère à soupe|cuillères à café|cuillère à café|c. à soupe|c. à café|c. à s.|c. à c.|tablespoons|tablespoon|teaspoons|teaspoon|kašičice|kašičica|kašike|kašika|pincées|pincée|gousses|gousse|tranches|tranche|sachets|sachet|boîtes|boîte|tasses|tasse|verres|verre|brins|brin|feuilles|feuille|bottes|botte|poignées|poignée|cloves|clove|slices|slice|pinches|pinch|cups|cup|cans|can|šolje|šolja|čena|čen|prstohvat|tbsp|tsp|càs|càc|kg|mg|cl|ml|dl|gr|cs|cc|oz|lbs|lb|g|l'.split(
    '|',
  );

/** Unités métriques : quantités en décimales (« 37,5 g »), jamais en fractions. */
const METRIC = new Set(['g', 'gr', 'kg', 'mg', 'l', 'cl', 'ml', 'dl']);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NUMBER = `(?:\\d+(?:[.,]\\d+)?(?:\\s*[${GLYPHS}])?|\\d+\\s+\\d+\\s*/\\s*\\d+|\\d+\\s*/\\s*\\d+|[${GLYPHS}])`;
// i18n-ignore : mots de fourchette (« 2 à 3 », « 2 to 3 », « 2 do 3 »).
const QUANTITY = new RegExp(
  `^(${NUMBER})(?:\\s*(?:-|–|à|to|do)\\s*(${NUMBER}))?(?=\\s|$|[^\\d.,/])`,
  'i',
);
const UNIT = new RegExp(`^(${UNITS.map(escape).join('|')})(?=\\s|$)`, 'i');

/** Valeur d'une quantité écrite (« 1/2 », « 1 ½ », « 1,5 », « 1 1/2 ») ; `null` si illisible. */
export function parseNumber(text: string): number | null {
  const s = text.trim();
  if (!s) return null;
  let total = 0;
  let rest = s;
  const glyph = rest.at(-1)!;
  if (glyph in FRACTIONS) {
    total += FRACTIONS[glyph];
    rest = rest.slice(0, -1).trim();
    if (!rest) return total;
  }
  const mixed = rest.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) return total + Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]) || null;
  const fraction = rest.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction)
    return Number(fraction[2]) ? total + Number(fraction[1]) / Number(fraction[2]) : null;
  const value = Number(rest.replace(',', '.'));
  return Number.isFinite(value) ? total + value : null;
}

/** Ligne de texte → ingrédient. */
export function parseIngredient(line: string): Ingredient {
  const s = line.trim().replace(/\s+/g, ' ');
  const match = s.match(QUANTITY);
  const qty = match ? parseNumber(match[1]) : null;
  if (!match || qty === null) {
    const section = s.endsWith(':') && s.length > 1;
    return { qty: null, qtyMax: null, unit: '', text: s, ...(section && { section: true }) };
  }
  const qtyMax = match[2] ? parseNumber(match[2]) : null;
  let rest = s.slice(match[0].length).trim();
  const unit = rest.match(UNIT)?.[1] ?? '';
  if (unit) rest = rest.slice(unit.length).trim();
  return { qty, qtyMax, unit, text: rest };
}

/** Lignes saisies → ingrédients (lignes vides écartées). */
export const parseIngredients = (text: string): Ingredient[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map(parseIngredient);

/** Attributs lus avec prudence (contenu synchronisé ou ancien). */
export function readIngredients(attrs: unknown): IngredientsAttrs {
  const a = (attrs ?? {}) as Partial<IngredientsAttrs>;
  const servings = Number(a.servings);
  const items = Array.isArray(a.items) ? a.items : [];
  return {
    servings: Number.isFinite(servings) && servings > 0 ? servings : null,
    items: items
      .filter((i): i is Ingredient => !!i && typeof i === 'object')
      .map((i) => ({
        qty: typeof i.qty === 'number' && Number.isFinite(i.qty) ? i.qty : null,
        qtyMax: typeof i.qtyMax === 'number' && Number.isFinite(i.qtyMax) ? i.qtyMax : null,
        unit: typeof i.unit === 'string' ? i.unit : '',
        text: typeof i.text === 'string' ? i.text : '',
        ...(i.section === true && { section: true }),
      })),
  };
}

/** Facteur de recalcul pour `target` personnes (1 sans base). */
export const scaleFactor = (base: number | null, target: number) =>
  base && target > 0 ? target / base : 1;

/** Fraction lisible la plus proche (à 4 % près), sinon `null`. */
function nearFraction(part: number): string | null {
  for (const [glyph, value] of Object.entries(FRACTIONS))
    if (['½', '⅓', '⅔', '¼', '¾'].includes(glyph) && Math.abs(part - value) < 0.04) return glyph;
  return null;
}

/**
 * Quantité affichée : entière au-delà de 10, sinon une fraction lisible (« 1 ½ ») pour ce qui se
 * compte ou une décimale (« 37,5 », dans la langue `locale`) pour les unités métriques.
 */
export function formatQuantity(value: number, unit: string, locale: string): string {
  if (value >= 10) return Math.round(value).toLocaleString(locale);
  const decimal = () => value.toLocaleString(locale, { maximumFractionDigits: value < 1 ? 2 : 1 });
  if (METRIC.has(unit.toLowerCase())) return decimal();
  const whole = Math.floor(value);
  const part = value - whole;
  if (part < 0.04) return String(whole);
  if (part > 0.96) return String(whole + 1);
  const glyph = nearFraction(part);
  if (!glyph) return decimal();
  return whole ? `${whole} ${glyph}` : glyph;
}

/** Ligne affichée d'un ingrédient, quantités multipliées par `factor`. */
export function ingredientLine(item: Ingredient, factor: number, locale: string): string {
  if (item.qty === null) return item.text;
  const qty = formatQuantity(item.qty * factor, item.unit, locale);
  const max =
    item.qtyMax !== null ? `–${formatQuantity(item.qtyMax * factor, item.unit, locale)}` : '';
  return [`${qty}${max}`, item.unit, item.text].filter(Boolean).join(' ');
}

/** Texte à modifier : les lignes d'origine, une par ingrédient. */
export const ingredientsText = (items: readonly Ingredient[], locale: string) =>
  items.map((i) => ingredientLine(i, 1, locale)).join('\n');
