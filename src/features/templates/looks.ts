import type { PageLook } from '@/features/appearance/model';
import type { BookPattern } from '@/features/library/model';
import { BOOK_COVERS, type BookCoverId } from '@/features/theme/contentColors';
import type { TemplatePage } from './builders';
import type { TemplateId } from './catalog';

/**
 * Apparence des modèles du catalogue (#117), dans la direction « Papeterie » (docs/DESIGN.md) :
 * papier crème, encre bleu nuit, accent terre cuite, serif pour lire, écriture manuscrite pour le
 * journal. Chaque modèle reçoit une apparence de page (#89 : police, papier, accent, fond,
 * feuille) et une couverture de bibliothèque (#84 : teinte et motif). Rien n'est en dur : ce sont
 * des identifiants des listes de `contentColors.ts`, que l'utilisateur peut ensuite changer.
 */
export interface TemplateStyle {
  look?: PageLook;
  cover: { id: BookCoverId; pattern: BookPattern };
}

export const TEMPLATE_STYLES = {
  // Tableaux blancs (ADR 0023, lot W1.8) : une couverture seulement. Le canevas garde le fond du
  // thème, sur lequel les teintes des post-its et des cadres sont lisibles.
  retrospective: { cover: { id: 'teal', pattern: 'dots' } },
  swot: { cover: { id: 'ink', pattern: 'grid' } },
  empathie: { cover: { id: 'berry', pattern: 'dots' } },
  semaineTableau: { cover: { id: 'mustard', pattern: 'grid' } },
  // Productivité : encre et sauge, papier sobre.
  taches: { look: { accent: 'ink' }, cover: { id: 'ink', pattern: 'dots' } },
  habitudes: { look: { accent: 'sage' }, cover: { id: 'sage', pattern: 'dots' } },
  semaine: {
    look: { paper: 'grid', background: 'sand', accent: 'teal', font: 'literata' },
    cover: { id: 'teal', pattern: 'grid' },
  },
  // Travail : feuilles nettes, accents francs.
  projet: { look: { accent: 'teal' }, cover: { id: 'teal', pattern: 'grid' } },
  planning: { look: { accent: 'plum' }, cover: { id: 'plum', pattern: 'grid' } },
  logiciel: { look: { accent: 'teal' }, cover: { id: 'ink', pattern: 'grid' } },
  crm: { look: { accent: 'terracotta' }, cover: { id: 'terracotta', pattern: 'linen' } },
  devis: { look: { accent: 'ink' }, cover: { id: 'ink', pattern: 'plain' } },
  reunion: {
    look: { sheet: true, backdrop: 'stone', accent: 'ink', text: 'graphite', divider: 'line' },
    cover: { id: 'ink', pattern: 'plain' },
  },
  // Personnel : crème, serif et écriture à la main.
  lecture: {
    look: { accent: 'berry', background: 'cream', font: 'literata' },
    cover: { id: 'berry', pattern: 'linen' },
  },
  budget: { look: { accent: 'sage' }, cover: { id: 'sage', pattern: 'grid' } },
  journal: {
    look: { paper: 'lined', background: 'cream', font: 'caveat', accent: 'terracotta' },
    cover: { id: 'terracotta', pattern: 'linen' },
  },
  suivis: {
    look: { paper: 'dotted', background: 'cream', accent: 'sage', font: 'literata' },
    cover: { id: 'sage', pattern: 'dots' },
  },
  suivisManuscrits: { cover: { id: 'mustard', pattern: 'dots' } },
  recettes: {
    look: { accent: 'terracotta', font: 'literata' },
    cover: { id: 'terracotta', pattern: 'linen' },
  },
  voyage: { look: { accent: 'teal', font: 'literata' }, cover: { id: 'teal', pattern: 'waves' } },
  // Études : quadrillé et prune.
  revision: {
    look: { paper: 'grid', accent: 'plum', font: 'humanist' },
    cover: { id: 'plum', pattern: 'grid' },
  },
  cornell: { cover: { id: 'ink', pattern: 'plain' } },
  cornellDoc: {
    look: { paper: 'lined', background: 'cream', accent: 'ink', font: 'literata' },
    cover: { id: 'ink', pattern: 'linen' },
  },
  ardoise: { cover: { id: 'ink', pattern: 'grid' } },
  // Créatif : couvertures de carnets d'artiste.
  partition: { cover: { id: 'plum', pattern: 'waves' } },
  tablature: { cover: { id: 'berry', pattern: 'waves' } },
  croquis: { cover: { id: 'linen', pattern: 'plain' } },
  storyboard: { cover: { id: 'terracotta', pattern: 'grid' } },
  roman: { cover: { id: 'terracotta', pattern: 'linen' } },
  essai: { cover: { id: 'ink', pattern: 'linen' } },
} satisfies Record<TemplateId, TemplateStyle>;

/** Couverture de bibliothèque enregistrée (`page_meta.appearance.cover`, lue par `bookCover`). */
export function templateCover(style: TemplateStyle) {
  const palette = BOOK_COVERS.find((c) => c.id === style.cover.id) ?? BOOK_COVERS[0];
  const { base, shade, label, ink } = palette;
  return { style: 'color' as const, base, shade, label, ink, pattern: style.cover.pattern };
}

/**
 * Page principale d'un modèle avec son apparence et sa couverture, ajoutées à l'apparence qu'elle
 * a déjà (rôle d'une partie de livre…) ; une apparence de page déjà présente l'emporte.
 */
export function styled(id: TemplateId, page: TemplatePage): TemplatePage {
  const style: TemplateStyle = TEMPLATE_STYLES[id];
  const appearance: Record<string, unknown> = { ...page.appearance };
  if (style.look) appearance.page = { ...style.look, ...(appearance.page as PageLook | undefined) };
  appearance.cover ??= templateCover(style);
  return { ...page, appearance };
}
