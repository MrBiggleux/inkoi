import { t, type MessageKey, type Messages } from '@/i18n';
import { fr } from '@/i18n/locales/fr';
import { localizeFormula } from '@/lib/formula';
import { useLanguageStore } from '@/store/language';
import { uid } from '@/lib/id';
import type { TemplatePage } from '@/features/templates/builders';
import { columns, database, doc, h, i, p } from '@/features/templates/builders';
import { MOUSSE, QUICHE, VELOUTE } from './illustrations';
import { parseIngredients } from './ingredients';
import { parseSteps } from './steps';

type RecipeKey = 'quiche' | 'veloute' | 'mousse';
type Text = Messages['samples']['recipes'];

/**
 * Lignes d'une liste traduite (ingrédients, étapes), dans l'ordre de la référence française :
 * les clés (`i1`, `s1`…) sont les mêmes dans les trois langues.
 */
function lines(key: RecipeKey, list: 'ingredients' | 'steps'): string[] {
  return Object.keys(fr.samples.recipes[key][list]).map((k) =>
    t(`samples.recipes.${key}.${list}.${k}` as MessageKey),
  );
}

/**
 * Fiche d'une recette : ingrédients (recalculés selon les personnes) et étapes (minutées) en deux
 * colonnes (D7.5), puis notes et variantes.
 */
function recipeSheet(key: RecipeKey, servings: number) {
  return doc(
    columns(
      [1, 1.4],
      [
        h(3, t('samples.recipes.sections.ingredients')),
        {
          type: 'ingredients',
          attrs: { servings, items: parseIngredients(lines(key, 'ingredients').join('\n')) },
        },
      ],
      [
        h(3, t('samples.recipes.sections.steps')),
        { type: 'steps', attrs: { items: parseSteps(lines(key, 'steps').join('\n')) } },
      ],
    ),
    h(3, t('samples.recipes.sections.notes')),
    p(i(t(`samples.recipes.${key}.note`))),
  );
}

/**
 * Livre de recettes (D7.4) : une base pré-réglée (filtres, tris, recherche et synchronisation
 * viennent avec), une galerie de photos par défaut, les recettes rapides et le classement par
 * catégorie ; la fiche est mise en page (`rowLayout`) : photo, pastilles, ingrédients et étapes.
 */
export function recipeBook(): TemplatePage {
  const P = {
    name: t('samples.recipes.props.name'),
    category: t('samples.recipes.props.category'),
    servings: t('samples.recipes.props.servings'),
    prep: t('samples.recipes.props.prep'),
    cook: t('samples.recipes.props.cook'),
    total: t('samples.recipes.props.total'),
    difficulty: t('samples.recipes.props.difficulty'),
    diet: t('samples.recipes.props.diet'),
    tags: t('samples.recipes.props.tags'),
    rating: t('samples.recipes.props.rating'),
  };
  const cat = (k: keyof Text['categories']) => t(`samples.recipes.categories.${k}`);
  const level = (k: keyof Text['difficulties']) => t(`samples.recipes.difficulties.${k}`);
  const diet = (k: keyof Text['diets']) => t(`samples.recipes.diets.${k}`);
  const tag = (k: keyof Text['tagValues']) => t(`samples.recipes.tagValues.${k}`);
  const formula = (expr: string) =>
    localizeFormula(expr, useLanguageStore.getState().language !== 'fr');
  const title = (key: RecipeKey) => t(`samples.recipes.${key}.title`);

  const content = database(
    [
      { name: P.name, type: 'title' },
      {
        name: P.category,
        type: 'select',
        options: [
          `${cat('starter')}:green`,
          `${cat('main')}:orange`,
          `${cat('dessert')}:pink`,
          `${cat('drink')}:blue`,
          `${cat('appetizer')}:yellow`,
        ],
      },
      { name: P.servings, type: 'number' },
      { name: P.prep, type: 'number' },
      { name: P.cook, type: 'number' },
      { name: P.total, type: 'formula', formula: formula(`prop("${P.prep}") + prop("${P.cook}")`) },
      {
        name: P.difficulty,
        type: 'select',
        options: [`${level('easy')}:green`, `${level('medium')}:orange`, `${level('hard')}:red`],
      },
      {
        name: P.diet,
        type: 'multiSelect',
        options: [
          `${diet('vegetarian')}:green`,
          `${diet('vegan')}:green`,
          `${diet('glutenFree')}:yellow`,
        ],
      },
      {
        name: P.tags,
        type: 'multiSelect',
        options: [`${tag('family')}:blue`, `${tag('party')}:purple`, `${tag('winter')}:gray`],
      },
      { name: P.rating, type: 'number' },
    ],
    [
      {
        [P.name]: title('quiche'),
        [P.category]: cat('main'),
        [P.servings]: 6,
        [P.prep]: 20,
        [P.cook]: 35,
        [P.difficulty]: level('medium'),
        [P.diet]: [diet('vegetarian')],
        [P.tags]: [tag('family')],
        [P.rating]: 4,
      },
      {
        [P.name]: title('veloute'),
        [P.category]: cat('starter'),
        [P.servings]: 4,
        [P.prep]: 15,
        [P.cook]: 25,
        [P.difficulty]: level('easy'),
        [P.diet]: [diet('vegetarian'), diet('glutenFree')],
        [P.tags]: [tag('winter')],
        [P.rating]: 5,
      },
      {
        [P.name]: title('mousse'),
        [P.category]: cat('dessert'),
        [P.servings]: 4,
        [P.prep]: 20,
        [P.cook]: 0,
        [P.difficulty]: level('easy'),
        [P.diet]: [diet('vegetarian'), diet('glutenFree')],
        [P.tags]: [tag('party')],
        [P.rating]: 5,
      },
    ],
    [
      { name: t('samples.recipes.views.gallery'), type: 'gallery' },
      { name: t('samples.recipes.views.quick'), type: 'gallery' },
      { name: t('samples.recipes.views.byCategory'), type: 'board', by: P.category },
    ],
  );
  const byName = (name: string) => content.properties.find((prop) => prop.name === name)!.id;
  // Recettes rapides : temps total d'au plus 30 minutes.
  content.views[1].filters = [
    { id: uid(), propertyId: byName(P.total), operator: 'atMost', value: '30' },
  ];
  for (const view of content.views) view.card = { image: 'auto', fit: 'cover', size: 'medium' };
  // Fiche mise en page : pastilles dans cet ordre.
  content.rowLayout = {
    type: 'recipe',
    chips: [P.servings, P.total, P.difficulty, P.diet].map(byName),
  };
  const sheets: [RecipeKey, string, number][] = [
    ['quiche', QUICHE, 6],
    ['veloute', VELOUTE, 4],
    ['mousse', MOUSSE, 4],
  ];
  content.rows = content.rows.map((row, n) => ({
    ...row,
    cover: sheets[n][1],
    content: recipeSheet(sheets[n][0], sheets[n][2]),
  }));
  return {
    kind: 'database',
    title: t('samples.recipes.title'),
    icon: '🍳',
    content,
  };
}
