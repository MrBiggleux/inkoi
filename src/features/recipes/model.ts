import type { DatabaseContent, Property, Row, RowLayout } from '@/features/database/model';
import { cellText } from '@/features/database/values';

/**
 * Livre de recettes (D7.4) : une base dont la fiche est mise en page (`rowLayout.type ===
 * 'recipe'`) : photo en tête, titre, pastilles (personnes, temps, difficulté…), puis le contenu
 * de la ligne (ingrédients et étapes en deux colonnes, notes). Logique pure, testée
 * (`model.test.ts`).
 */

/** Mise en page de la fiche, ou `null` pour la fiche ordinaire ; les pastilles inconnues sont écartées. */
export function readRowLayout(db: DatabaseContent): Required<RowLayout> | null {
  const layout = db.rowLayout;
  if (!layout || layout.type !== 'recipe') return null;
  const ids = new Set(db.properties.map((p) => p.id));
  const chips = (Array.isArray(layout.chips) ? layout.chips : []).filter(
    (id, i, all) => ids.has(id) && all.indexOf(id) === i,
  );
  return { type: 'recipe', chips };
}

export interface RecipeChip {
  property: Property;
  text: string;
}

/** Pastilles d'une recette : les propriétés choisies qui ont une valeur, dans l'ordre. */
export function recipeChips(db: DatabaseContent, row: Row): RecipeChip[] {
  const layout = readRowLayout(db);
  if (!layout) return [];
  return layout.chips.flatMap((id) => {
    const property = db.properties.find((p) => p.id === id)!;
    const text = cellText(db, row, property);
    return text ? [{ property, text }] : [];
  });
}

/** Texte d'une pastille pour l'impression et les lecteurs d'écran : « Personnes : 4 ». */
export const chipLabel = (chip: RecipeChip, separator = ' : ') =>
  `${chip.property.name}${separator}${chip.text}`;

type Node = Record<string, unknown>;

/**
 * Document imprimé d'une fiche : la photo (intégrée), les pastilles sur une ligne, puis le
 * contenu de la recette. Les couleurs sont celles de l'export (couleurs de contenu seulement).
 */
export function recipePrintContent(
  chips: readonly RecipeChip[],
  content: unknown,
  photo: string | null,
  title: string,
): Node {
  const body = ((content as { content?: unknown[] } | null)?.content ?? []) as Node[];
  const blocks: Node[] = [];
  if (photo) blocks.push({ type: 'image', attrs: { src: photo, alt: title, width: 100 } });
  if (chips.length)
    blocks.push({
      type: 'paragraph',
      content: [{ type: 'text', text: chips.map((c) => chipLabel(c)).join(' · ') }],
    });
  return { type: 'doc', content: [...blocks, ...body] };
}

/** Formats d'impression d'une fiche. */
export const PRINT_SIZES = ['A4', 'A5'] as const;
export type PrintSize = (typeof PRINT_SIZES)[number];
