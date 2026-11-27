/**
 * Couleurs de contenu : choisies par l'utilisateur et enregistrées dans les pages (texte,
 * surlignage, encre, papier, couverture), ou imprimées (exports PDF, Word, HTML). Elles restent
 * fixes quel que soit le thème : un document exporté ou synchronisé garde ses couleurs. C'est
 * la seule exception à « aucune couleur hors de styles/themes.css » : toutes sont ici (test
 * dans contentColors.test.ts), dans l'esprit des palettes Papeterie et Lanterne (DESIGN §2).
 */
import { t, type Messages } from '@/i18n';
import type { PaperColor } from '@/lib/types';

type TextColorId = keyof Messages['appearance']['textColors'];

/**
 * Couleur du texte : identifiant stable, nom visible traduit à chaque lecture (langue
 * courante), jamais figé au chargement du module.
 */
const textColor = (id: TextColorId, color: string) => ({
  id,
  color,
  get name() {
    return t(`appearance.textColors.${id}`);
  },
});

/**
 * Couleurs du texte et des blocs : tons d'encre lisibles sur fond clair comme sombre (3:1 au
 * moins sur Papeterie et Papeterie de nuit) ; le surlignage en reprend une version translucide.
 */
export const TEXT_COLORS: { id: TextColorId; readonly name: string; color: string }[] = [
  textColor('gray', '#8a8580'),
  textColor('brown', '#a0714a'),
  textColor('orange', '#cc7438'),
  textColor('yellow', '#a8841f'),
  textColor('green', '#4f9a6a'),
  textColor('blue', '#4f7cba'),
  textColor('purple', '#8b6fc4'),
  textColor('pink', '#c75b93'),
  textColor('red', '#cf5548'),
];

/** Surlignage par défaut (jaune fluo du surligneur). */
export const HIGHLIGHT = '#fff3a3';

/** Version translucide d'une couleur `#rrggbb`, pour le surlignage. */
export function translucent(hex: string, alpha = 0.28) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Nuancier proposé par défaut par le sélecteur de couleur : encres et tons doux. */
export const DEFAULT_SWATCHES = [
  '#3f5170',
  '#4f7cba',
  '#2f8f8a',
  '#4f9a6a',
  '#a8841f',
  '#cc7438',
  '#cf5548',
  '#c75b93',
  '#8b6fc4',
  '#8a8580',
  '#1c1a22',
  '#ffffff',
];

/** Encres des carnets : bleu nuit (encre de Chine), rouge, vert, ocre, violet. */
export const INKS = ['#23324d', '#b3402f', '#2e7d55', '#c9831f', '#6e4f9e'];

/** Surligneur des carnets et des dessins (le jaune, premier des surligneurs). */
export const HIGHLIGHTER = '#f2c94c';

/** Surligneurs des carnets (issue 106) : jaune, vert, rose, bleu, posés sous l'encre. */
export const HIGHLIGHTERS = [HIGHLIGHTER, '#7fd48a', '#f29bc4', '#7cc2f0'];

/** Encres des dessins dans un document, après la couleur automatique (celle du texte). */
export const DRAWING_INKS = ['#cf5548', '#c9831f', '#2e7d55', '#4f7cba', '#6e4f9e'];

/** Encre d'un dessin « automatique » quand il est exporté sur fond blanc. */
export const PRINT_INK = '#2b2620';

export interface PaperPalette {
  background: string;
  line: string;
  strongLine: string;
  /** Marge / ligne rouge. */
  accent: string;
  defaultInk: string;
}

/** Papiers des carnets, dessinés en SVG (motifs de features/ink/paper.ts). */
export const PAPER_PALETTES: Record<PaperColor, PaperPalette> = {
  white: {
    background: '#ffffff',
    line: '#cbd7e8',
    strongLine: '#a7b9d1',
    accent: '#e8a3a3',
    defaultInk: '#1f2937',
  },
  cream: {
    background: '#fffdf6',
    line: '#d3dae3',
    strongLine: '#b2bfcf',
    accent: '#e6a59c',
    defaultInk: '#2b2926',
  },
  gray: {
    background: '#f3f4f6',
    line: '#cdd4de',
    strongLine: '#aab4c3',
    accent: '#e3a0a0',
    defaultInk: '#1f2937',
  },
  dark: {
    background: '#1e2230',
    line: '#373f55',
    strongLine: '#4f5a76',
    accent: '#8c5560',
    defaultInk: '#f1f3f9',
  },
};

type CoverGradientId = keyof Messages['appearance']['covers'];

/** Dégradé de couverture : son nom visible est traduit à la lecture (langue courante). */
const gradient = (id: CoverGradientId, css: string) => ({
  id,
  css,
  get name() {
    return t(`appearance.covers.${id}`);
  },
});

/**
 * Dégradés de couverture : pas de fichier à télécharger, rendu net à toutes les tailles. Les
 * identifiants sont enregistrés dans les pages : ne jamais les changer.
 */
export const COVER_GRADIENTS: { id: CoverGradientId; readonly name: string; css: string }[] = [
  gradient('aurore', 'linear-gradient(120deg, #3f5170 0%, #8b6f9c 48%, #e6b79c 100%)'),
  gradient('lagon', 'linear-gradient(135deg, #2f6b6e 0%, #5e9c97 50%, #bcd9cf 100%)'),
  gradient('crepuscule', 'linear-gradient(160deg, #1c1a22 0%, #4a3a5e 55%, #b56d72 100%)'),
  gradient('menthe', 'linear-gradient(120deg, #dfeccf 0%, #8fbf9a 100%)'),
  gradient('lavande', 'linear-gradient(135deg, #dcd2ea 0%, #a9b8d4 100%)'),
  gradient('corail', 'linear-gradient(120deg, #c8664a 0%, #e8b08a 100%)'),
  gradient('ocean', 'linear-gradient(160deg, #141a2e 0%, #2a4466 50%, #5d7191 100%)'),
  gradient('sable', 'linear-gradient(120deg, #f3eee4 0%, #e3cfae 60%, #c9a77c 100%)'),
  gradient('foret', 'linear-gradient(150deg, #1e3a2f 0%, #3d6b4f 50%, #8fb08a 100%)'),
  gradient('peche', 'linear-gradient(120deg, #f6e6d6 0%, #e8b49a 100%)'),
  gradient(
    'nebuleuse',
    'radial-gradient(circle at 20% 30%, rgba(169, 184, 212, 0.45), transparent 45%), radial-gradient(circle at 75% 60%, rgba(181, 109, 114, 0.4), transparent 50%), linear-gradient(135deg, #0c0e14, #1d2638)',
  ),
  gradient(
    'pastel',
    'radial-gradient(circle at 15% 20%, #f3dcd4, transparent 40%), radial-gradient(circle at 85% 30%, #d6e2ee, transparent 45%), radial-gradient(circle at 50% 90%, #f4ead0, transparent 50%), #f3eee4',
  ),
  gradient(
    'ardoise',
    'radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px) 0 0 / 14px 14px, linear-gradient(135deg, #24262c, #3a3d46)',
  ),
  gradient(
    'papier',
    'repeating-linear-gradient(0deg, rgba(120, 100, 70, 0.08) 0 1px, transparent 1px 26px), linear-gradient(180deg, #fbf6ea, #f1e7d0)',
  ),
];

/** Couleurs unies de couverture. */
export const COVER_COLORS = [
  '#3f5170',
  '#5d7191',
  '#2f6b6e',
  '#4e7a55',
  '#c9a227',
  '#b4602a',
  '#a34a72',
  '#1c1a22',
  '#e9e4da',
  '#d9dee7',
];

/**
 * Couvertures des livres de la bibliothèque (#84) : teinte, ombre (tranche, motif, élastique),
 * étiquette et encre du titre (contraste ≥ 4,5:1 sur l'étiquette, testé). Choisies une fois par carnet (`library/model.ts`), à défaut d'une couverture
 * choisie par l'utilisateur (éditeur de couverture, #85).
 */
export type BookCoverId =
  'ink' | 'terracotta' | 'plum' | 'teal' | 'mustard' | 'sage' | 'berry' | 'linen';

export const BOOK_COVERS: {
  id: BookCoverId;
  base: string;
  shade: string;
  label: string;
  ink: string;
}[] = [
  { id: 'ink', base: '#3f5170', shade: '#2c3a52', label: '#f6f1e7', ink: '#2c3a52' },
  { id: 'terracotta', base: '#b4602a', shade: '#8a461d', label: '#f6f1e7', ink: '#7a3d18' },
  { id: 'plum', base: '#6e4f7e', shade: '#523a5e', label: '#f6f1e7', ink: '#523a5e' },
  { id: 'teal', base: '#2f6b6e', shade: '#214d50', label: '#f6f1e7', ink: '#214d50' },
  { id: 'mustard', base: '#c9a227', shade: '#9a7a17', label: '#fbf6e8', ink: '#5e4a0c' },
  { id: 'sage', base: '#4e7a55', shade: '#38593d', label: '#f6f1e7', ink: '#38593d' },
  { id: 'berry', base: '#a34a5c', shade: '#7c3545', label: '#f6f1e7', ink: '#7c3545' },
  { id: 'linen', base: '#e7e1d5', shade: '#c9c0ae', label: '#ffffff', ink: '#4d463a' },
];

/** Couleurs d'impression des exports (PDF, Word, HTML) : accent encre de Chine, sur blanc. */
export const PRINT = {
  accent: '#3f5170',
  text: '#1f1d1a',
  title: '#14161a',
  muted: '#6b665c',
  border: '#dcd6ca',
  rule: '#e6e1d6',
  headerFill: '#eceae4',
  headerText: '#2b3550',
  zebraFill: '#faf8f4',
  codeFill: '#f4f1ea',
  codeText: '#24292f',
  quoteText: '#4f4a42',
  highlight: HIGHLIGHT,
  paper: '#ffffff',
  /** Page en feuille exportée (#315) : arrière-plan par défaut, ombre et bord de la feuille. */
  backdrop: '#ede5d6',
  sheetShadow: 'rgba(40, 32, 20, 0.14)',
  sheetBorder: '#e2dccf',
  /** Décorations des blocs exportées (#317) : barre Focus, fond Bloc, bord des cartes de pages. */
  focusBar: '#3f5170',
  blockFill: '#f1eee7',
  cardBorder: '#dcd6ca',
};

/**
 * Couleurs d'agenda telles que Google Agenda les renvoie (`backgroundColor` de `calendarList`) :
 * données venues du service, comme les couleurs enregistrées dans les pages. Le moteur de
 * démonstration en prend trois pour ses agendas simulés.
 */
export const GOOGLE_CALENDAR_COLORS = {
  peacock: '#4986e7',
  basil: '#16a765',
  tomato: '#f83a22',
};

/**
 * Couleurs d'étiquettes telles que GitHub les renvoie (hexadécimal sans dièse) : données venues
 * du service. Le moteur de démonstration en prend quelques-unes pour ses issues simulées.
 */
export const GITHUB_LABEL_COLORS = {
  bug: 'd73a4a',
  enhancement: 'a2eeef',
  documentation: '0075ca',
  design: 'fbca04',
};

/** Langages des dépôts simulés (C3.7) et leur couleur chez GitHub, donnée du service. */
export const GITHUB_LANGUAGE_COLORS = {
  TypeScript: '3178c6',
  Rust: 'dea584',
  'C#': '178600',
  Python: '3572a5',
  Go: '00add8',
  Kotlin: 'a97bff',
};

/**
 * Apparence par objet (#89, ADR 0010 couche 3) : accents d'une page, en variante claire et
 * sombre (choisie par `data-kind`), avec le texte posé dessus. Contrastes testés contre les fonds
 * de toutes les palettes (`contentColors.test.ts`) ; ignorés en contraste élevé.
 */
export type PageAccentId = 'ink' | 'terracotta' | 'plum' | 'teal' | 'sage' | 'berry';
export const PAGE_ACCENTS: { id: PageAccentId; light: string; dark: string }[] = [
  { id: 'ink', light: '#3f5170', dark: '#b7c4de' },
  { id: 'terracotta', light: '#a04e1d', dark: '#eaa47c' },
  { id: 'plum', light: '#6e4f7e', dark: '#cdb0dc' },
  { id: 'teal', light: '#2c6669', dark: '#8fcac7' },
  { id: 'sage', light: '#46704c', dark: '#a9cfa9' },
  { id: 'berry', light: '#9c4457', dark: '#e8a3b1' },
];
/** Texte posé sur un accent de page (clair, puis sombre). */
export const PAGE_ON_ACCENT = { light: '#ffffff', dark: '#16141a' } as const;

/** Fonds d'une page : teintes douces, claire et sombre ; le texte du thème reste lisible dessus. */
export type PageBackgroundId = 'cream' | 'sand' | 'sage' | 'sky' | 'rose' | 'lavender';
export const PAGE_BACKGROUNDS: { id: PageBackgroundId; light: string; dark: string }[] = [
  { id: 'cream', light: '#fbf5e6', dark: '#26221c' },
  { id: 'sand', light: '#f3ebde', dark: '#2a251f' },
  { id: 'sage', light: '#edf2e8', dark: '#1e2520' },
  { id: 'sky', light: '#eaf1f7', dark: '#1b212a' },
  { id: 'rose', light: '#f7ebeb', dark: '#2a1f22' },
  { id: 'lavender', light: '#f0ecf6', dark: '#221f2a' },
];

/**
 * Arrière-plans d'une page en feuille (#315) : teinte unie ou dégradé, claire et sombre, posés
 * derrière la feuille (le texte est sur la feuille, jamais dessus). Valeurs CSS complètes.
 */
export type PageBackdropId =
  | 'linen'
  | 'stone'
  | 'moss'
  | 'mist'
  | 'clay'
  | 'dusk'
  | 'sunrise'
  | 'lagoon'
  | 'orchard'
  | 'twilight';
export const PAGE_BACKDROPS: { id: PageBackdropId; light: string; dark: string }[] = [
  { id: 'linen', light: '#ede5d6', dark: '#1d1a16' },
  { id: 'stone', light: '#e2e1dc', dark: '#1b1b1d' },
  { id: 'moss', light: '#dbe4d3', dark: '#18201a' },
  { id: 'mist', light: '#d9e4ee', dark: '#161c24' },
  { id: 'clay', light: '#efd9cc', dark: '#241a16' },
  { id: 'dusk', light: '#e2dbec', dark: '#1d1925' },
  {
    id: 'sunrise',
    light: 'linear-gradient(160deg, #f7d9c4 0%, #f3c6cf 55%, #dccdf0 100%)',
    dark: 'linear-gradient(160deg, #3a2622 0%, #352230 55%, #272539 100%)',
  },
  {
    id: 'lagoon',
    light: 'linear-gradient(160deg, #cfe9e4 0%, #cddff2 100%)',
    dark: 'linear-gradient(160deg, #15302d 0%, #172437 100%)',
  },
  {
    id: 'orchard',
    light: 'linear-gradient(160deg, #e4ecc8 0%, #f4e2bf 100%)',
    dark: 'linear-gradient(160deg, #262d17 0%, #33291a 100%)',
  },
  {
    id: 'twilight',
    light: 'linear-gradient(160deg, #d6d9f2 0%, #ecd3e6 100%)',
    dark: 'linear-gradient(160deg, #1d2140 0%, #33203a 100%)',
  },
];

/** Couleurs du texte d'une page (#315), claire et sombre : lisibles sur les fonds de page. */
export type PageTextId = 'graphite' | 'ink' | 'walnut' | 'forest' | 'plum';
export const PAGE_TEXTS: { id: PageTextId; light: string; dark: string }[] = [
  { id: 'graphite', light: '#33312d', dark: '#e4e1da' },
  { id: 'ink', light: '#24324f', dark: '#d3dcef' },
  { id: 'walnut', light: '#4a3426', dark: '#ecdccd' },
  { id: 'forest', light: '#25402c', dark: '#d2e5d4' },
  { id: 'plum', light: '#43294f', dark: '#e6d5ee' },
];

/**
 * Diagrammes exportés ou insérés dans un document (#123) : teintes du thème clair (`--hue-*`
 * de themes.css), trait et fond neutres. Un diagramme imprimé garde ses couleurs quel que soit
 * le thème à l'écran.
 */
export const DIAGRAM_PRINT = {
  hues: {
    gray: '#6f6a62',
    brown: '#8a5a3c',
    orange: '#b4602a',
    yellow: '#9a7b12',
    green: '#4e7a55',
    blue: '#3d5a80',
    purple: '#6e4f8f',
    pink: '#a34a72',
    red: '#b3402f',
  },
  stroke: '#7a756d',
  fill: '#ffffff',
  note: '#fbf3d0',
  text: '#2b2620',
} as const;

/**
 * Tableur (#20) : couleurs des cellules, enregistrées dans la page et reprises par les exports.
 * Fonds doux (lisibles avec l'encre d'impression) puis fonds soutenus (texte blanc).
 */
export const SHEET_FILLS = [
  '#f6d3cf',
  '#fbe3c8',
  '#fbf0c4',
  '#d6ecd9',
  '#d3e4f5',
  '#e3dbf3',
  '#f3d6e6',
  '#e6e3df',
  '#b2443a',
  '#a65a24',
  '#80630f',
  '#3a7a52',
  '#3d659c',
  '#6f55a8',
];

/** Encres des cellules : celles du texte des documents, plus le noir d'impression. */
export const SHEET_INKS = [PRINT_INK, ...TEXT_COLORS.map((c) => c.color)];

/** Encres posées sur un fond de cellule sans couleur de texte choisie : la plus lisible. */
export const SHEET_ON_FILL = { dark: PRINT_INK, light: '#ffffff' } as const;

/**
 * Styles proposés par la mise en forme conditionnelle, comme ceux d'Excel : fond doux et texte
 * foncé de la même teinte (contraste 4,5:1 au moins, vérifié par un test).
 */
export type SheetRuleStyleId = 'red' | 'yellow' | 'green' | 'blue' | 'gray';
export const SHEET_RULE_STYLES: { id: SheetRuleStyleId; fill: string; color: string }[] = [
  { id: 'red', fill: '#f6d3cf', color: '#8f2a20' },
  { id: 'yellow', fill: '#fbf0c4', color: '#6b5310' },
  { id: 'green', fill: '#d6ecd9', color: '#235c37' },
  { id: 'blue', fill: '#d3e4f5', color: '#24497a' },
  { id: 'gray', fill: '#e6e3df', color: '#3d3934' },
];

/** Échelles de couleurs (du plus petit au plus grand) et couleur des barres de données. */
export type SheetScaleId = 'redGreen' | 'greenRed' | 'whiteBlue' | 'whiteOrange';
export const SHEET_SCALES: { id: SheetScaleId; low: string; high: string }[] = [
  { id: 'redGreen', low: '#f2a79e', high: '#9fd3ad' },
  { id: 'greenRed', low: '#9fd3ad', high: '#f2a79e' },
  { id: 'whiteBlue', low: '#ffffff', high: '#8fb6e3' },
  { id: 'whiteOrange', low: '#ffffff', high: '#f3b27a' },
];
export const SHEET_BAR_COLORS = ['#7fa7d9', '#8cc59c', '#f0a46c', '#e78f86', '#b29de0'];
