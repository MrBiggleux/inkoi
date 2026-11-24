import type { Messages } from '../../index';

/** Recipe book (D7.4): laid-out record, printing. */
export const recipes: Messages['recipes'] = {
  details: 'Recipe details',
  chipLabel: '{name}: ',
  allProperties: 'All properties',
  print: 'Print the record',
  printSize: 'Print in {size}',
  /** Cooking mode (D7.6). */
  cooking: {
    start: 'Cook',
    startHint: 'Follow the recipe full screen, one step at a time',
    title: 'Cooking',
    stepOf: 'Step {n} of {total}',
    usedHere: 'Ingredients for this step',
    ingredients: 'Ingredients',
    progress: 'Progress through the recipe',
    navigation: 'Steps',
    previous: 'Previous',
    next: 'Next',
    finish: 'Done',
    keys: 'Arrows or Space to change step, Esc to leave. On a touch screen, swipe.',
    empty: 'This recipe has no ingredients or steps.',
  },
  /** Shopping list (D7.6). */
  shopping: {
    open: 'Shopping list',
    title: 'Shopping list',
    recipes: 'Recipes',
    noRecipe: 'No record in this book has an Ingredients block yet.',
    list: { one: '{count} item', other: '{count} items' },
    empty: 'Tick one or more recipes.',
    aisleOf: 'Aisle for “{item}”',
    target: 'To',
    newPage: 'A new page',
    send: 'Create the list',
    pageTitle: 'Shopping for {date}',
    done: {
      one: 'Shopping list ready: {count} item.',
      other: 'Shopping list ready: {count} items.',
    },
    aisles: {
      produce: 'Fruit and vegetables',
      bakery: 'Bakery',
      dairy: 'Dairy and eggs',
      meat: 'Meat',
      fish: 'Fish',
      pantry: 'Pantry',
      spices: 'Spices and condiments',
      frozen: 'Frozen',
      drinks: 'Drinks',
      household: 'Household',
      other: 'Other',
    },
  },
};
