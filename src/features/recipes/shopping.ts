/**
 * Liste de courses (D7.6) : ingrédients de plusieurs recettes, chacune pour son nombre de
 * personnes, regroupés et additionnés quand le nom et l'unité sont les mêmes (« 3 œufs » et
 * « 2 œufs » donnent « 5 œufs » ; « 200 g » et « 1 kg » de farine restent sur deux lignes : pas de
 * conversion d'unités). Classés par rayon, étiquette facultative retenue par ingrédient. Module
 * pur, testé (`shopping.test.ts`).
 */
import { fold, ingredientKey, type RecipeDoc } from './cooking';
import { ingredientLine, scaleFactor, type Ingredient } from './ingredients';

export interface ShoppingSource {
  title: string;
  recipe: RecipeDoc;
  /** Personnes voulues (le nombre d'origine s'il manque). */
  people: number | null;
}

export interface ShoppingItem {
  /** Clé de regroupement : unité et nom comparables. */
  key: string;
  /** Nom comparable, pour retrouver le rayon d'un ingrédient. */
  name: string;
  /** Ingrédient additionné : quantités pour l'ensemble des recettes. */
  item: Ingredient;
  /** Recettes qui le demandent, dans l'ordre. */
  recipes: string[];
}

/** Rayons proposés, dans l'ordre d'un magasin ; « other » pour ce qui n'en a pas. */
export const AISLES = [
  'produce',
  'bakery',
  'dairy',
  'meat',
  'fish',
  'pantry',
  'spices',
  'frozen',
  'drinks',
  'household',
  'other',
] as const;
export type Aisle = (typeof AISLES)[number];

export const isAisle = (value: unknown): value is Aisle =>
  typeof value === 'string' && (AISLES as readonly string[]).includes(value);

/** Unité comparable : « Cuillères à soupe » et « cuillère à soupe » vont ensemble. */
const unitKey = (unit: string) =>
  fold(unit)
    .split(/\s+/)
    .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w))
    .join(' ');

/** Ingrédients additionnés de toutes les recettes, dans l'ordre de leur première apparition. */
export function buildShoppingList(sources: readonly ShoppingSource[]): ShoppingItem[] {
  const items = new Map<string, ShoppingItem>();
  for (const { title, recipe, people } of sources) {
    const factor = scaleFactor(recipe.servings, people ?? recipe.servings ?? 0);
    for (const ingredient of recipe.ingredients) {
      if (ingredient.section || !ingredient.text.trim()) continue;
      const name = ingredientKey(ingredient.text);
      // Sans quantité (« sel ») : une seule ligne, jamais additionnée à une quantité.
      const key = `${ingredient.qty === null ? '-' : unitKey(ingredient.unit)}|${name}`;
      const qty = ingredient.qty === null ? null : ingredient.qty * factor;
      const max = ingredient.qtyMax === null ? null : ingredient.qtyMax * factor;
      const known = items.get(key);
      if (!known) {
        items.set(key, {
          key,
          name,
          item: { ...ingredient, qty, qtyMax: max },
          recipes: [title],
        });
        continue;
      }
      if (!known.recipes.includes(title)) known.recipes.push(title);
      if (qty === null || known.item.qty === null) continue;
      // Fourchettes : bas additionnés, hauts additionnés (le haut d'une quantité simple est elle-même).
      const hasMax = known.item.qtyMax !== null || max !== null;
      known.item = {
        ...known.item,
        qty: known.item.qty + qty,
        qtyMax: hasMax ? (known.item.qtyMax ?? known.item.qty) + (max ?? qty) : null,
      };
    }
  }
  return [...items.values()];
}

/** Ligne de la liste : « 5 œufs », « 1,2 kg de farine ». */
export const shoppingLine = (entry: ShoppingItem, locale: string) =>
  ingredientLine(entry.item, 1, locale);

/** Rayons retenus par nom d'ingrédient (réglage de cet appareil). */
export type AisleMap = Record<string, Aisle>;

/**
 * Rayon proposé d'office pour les ingrédients courants (noms comparables, au singulier ; français,
 * anglais, serbe), d'après le premier mot du nom ou un mot entier. Simple proposition : le rayon
 * choisi par l'utilisateur l'emporte et reste retenu.
 */
// i18n-ignore : vocabulaire de rapprochement, jamais affiché.
const GUESSES: Record<Exclude<Aisle, 'other'>, string> = {
  produce:
    'poireau oignon echalote ail tomate carotte courgette aubergine poivron potimarron courge citrouille pomme poire citron orange banane fraise framboise salade laitue epinard champignon persil ciboulette basilic coriandre menthe thym laurier romarin avocat concombre radis navet celeri fenouil brocoli chou haricot petits pois patate onion garlic tomato carrot lemon apple lettuce spinach mushroom parsley luk crni beli paradajz sargarepa jabuka limun krompir',
  bakery: 'pain baguette brioche pate brisee feuilletee sablee bread pastry hleb testo',
  dairy:
    'oeuf lait beurre creme fromage comte gruyere parmesan mozzarella chevre yaourt yogourt mascarpone ricotta egg milk butter cream cheese yogurt jaje mleko maslac pavlaka sir',
  meat: 'poulet boeuf veau porc agneau jambon lardon saucisse dinde canard viande chicken beef pork ham bacon sausage meso piletina svinjetina slanina',
  fish: 'poisson saumon thon cabillaud crevette moule fish salmon tuna shrimp riba losos tuna',
  pantry:
    'farine sucre riz pate semoule lentille pois chiche huile vinaigre chocolat cacao levure bouillon miel confiture moutarde conserve flour sugar rice pasta oil vinegar honey brasno secer pirinac ulje med',
  spices:
    'sel poivre muscade cannelle cumin paprika curry vanille gingembre piment curcuma salt pepper nutmeg cinnamon vanilla so biber',
  frozen: 'surgele glace frozen ice smrznut',
  drinks: 'eau vin biere jus cafe the water wine beer juice coffee tea voda vino pivo sok kafa caj',
  household: 'papier essuie eponge sac paper sponge',
};
const GUESS_WORDS = new Map<string, Aisle>(
  Object.entries(GUESSES).flatMap(([aisle, words]) =>
    words.split(' ').map((w) => [w, aisle as Aisle] as const),
  ),
);

/** Rayon proposé pour un nom comparable, ou « other ». */
export function guessAisle(name: string): Aisle {
  const words = name.split(/[\s']+/).filter(Boolean);
  for (const word of words) {
    const found = GUESS_WORDS.get(word);
    if (found) return found;
  }
  return 'other';
}

/** Rayon d'un ingrédient : celui retenu, sinon celui proposé, sinon « other ». */
export const aisleOf = (entry: ShoppingItem, aisles: AisleMap): Aisle =>
  isAisle(aisles[entry.name]) ? aisles[entry.name] : guessAisle(entry.name);

/** Ingrédients groupés par rayon, dans l'ordre des rayons ; les rayons vides sont omis. */
export function byAisle(
  items: readonly ShoppingItem[],
  aisles: AisleMap,
): { aisle: Aisle; items: ShoppingItem[] }[] {
  return AISLES.map((aisle) => ({
    aisle,
    items: items.filter((entry) => aisleOf(entry, aisles) === aisle),
  })).filter((group) => group.items.length > 0);
}

type Node = Record<string, unknown>;

const paragraph = (text: string): Node => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});

/**
 * Blocs d'une liste à cocher : un intertitre par rayon (s'il y en a plus d'un), puis une case par
 * ingrédient. `aisleName` donne le nom traduit d'un rayon.
 */
export function shoppingBlocks(
  items: readonly ShoppingItem[],
  aisles: AisleMap,
  locale: string,
  aisleName: (aisle: Aisle) => string,
): Node[] {
  const groups = byAisle(items, aisles);
  return groups.flatMap(({ aisle, items: group }) => [
    ...(groups.length > 1
      ? [
          {
            type: 'heading',
            attrs: { level: 3 },
            content: [{ type: 'text', text: aisleName(aisle) }],
          },
        ]
      : []),
    {
      type: 'taskList',
      content: group.map((entry) => ({
        type: 'taskItem',
        attrs: { checked: false },
        content: [paragraph(shoppingLine(entry, locale))],
      })),
    },
  ]);
}

/** Contenu d'une page existante, la liste ajoutée à la fin. */
export function appendBlocks(content: unknown, blocks: readonly Node[]): Node {
  const doc = (content ?? {}) as { type?: unknown; content?: unknown };
  const body = Array.isArray(doc.content) ? (doc.content as Node[]) : [];
  // Un document vide (un paragraphe vide) est remplacé plutôt que gardé en tête.
  const empty =
    body.length === 1 &&
    (body[0] as JsonLike).type === 'paragraph' &&
    !(body[0] as JsonLike).content?.length;
  return { type: 'doc', content: [...(empty ? [] : body), ...blocks] };
}

type JsonLike = { type?: unknown; content?: unknown[] };
