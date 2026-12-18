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

/**
 * Dégradés du texte, du surlignage et des fonds de bloc : identifiant enregistré dans les pages (ne
 * jamais le changer), angle en degrés et deux ou trois couleurs, de gauche à droite à 90°. Tout le
 * dégradé, entre ses couleurs compris, tient 3:1 sur Papeterie et Papeterie de nuit, comme
 * `TEXT_COLORS` (testé). Lecture et rendu : `gradients.ts`.
 */
export type ContentGradientId = keyof Messages['appearance']['gradients'];
export const CONTENT_GRADIENTS: { id: ContentGradientId; angle: number; stops: string[] }[] = [
  { id: 'sunset', angle: 90, stops: ['#df4f12', '#e43f7b', '#ad5cd6'] },
  { id: 'ember', angle: 90, stops: ['#c4670a', '#e44550'] },
  { id: 'honey', angle: 90, stops: ['#a5780d', '#dc5318'] },
  { id: 'meadow', angle: 90, stops: ['#568d2f', '#198f7f'] },
  { id: 'lagoon', angle: 90, stops: ['#108f85', '#2b80e1'] },
  { id: 'ocean', angle: 90, stops: ['#0e89b2', '#6974ea'] },
  { id: 'aurora', angle: 90, stops: ['#159071', '#1d85ce', '#9964e4'] },
  { id: 'candy', angle: 90, stops: ['#e8338e', '#9a62e9'] },
  { id: 'koi', angle: 90, stops: ['#e84513', '#2d87b4'] },
  { id: 'rainbow', angle: 90, stops: ['#e84334', '#309151', '#5579e7'] },
];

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
 * démonstration en prend quelques-unes pour les agendas de ses comptes simulés.
 */
export const GOOGLE_CALENDAR_COLORS = {
  peacock: '#4986e7',
  basil: '#16a765',
  tomato: '#f83a22',
  grape: '#a47ae2',
  banana: '#fad165',
  flamingo: '#f691b2',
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
export type PageAccentId = 'ink' | 'terracotta' | 'plum' | 'teal' | 'sage' | 'berry' | 'brass';
export const PAGE_ACCENTS: { id: PageAccentId; light: string; dark: string }[] = [
  { id: 'ink', light: '#3f5170', dark: '#b7c4de' },
  { id: 'terracotta', light: '#a04e1d', dark: '#eaa47c' },
  { id: 'plum', light: '#6e4f7e', dark: '#cdb0dc' },
  { id: 'teal', light: '#2c6669', dark: '#8fcac7' },
  { id: 'sage', light: '#46704c', dark: '#a9cfa9' },
  { id: 'berry', light: '#9c4457', dark: '#e8a3b1' },
  // Laiton (ADR 0019 §4) : l'or des styles de fête, bruni en clair pour rester lisible.
  { id: 'brass', light: '#775708', dark: '#e6c66e' },
];
/** Texte posé sur un accent de page (clair, puis sombre). */
export const PAGE_ON_ACCENT = { light: '#ffffff', dark: '#16141a' } as const;

/**
 * Teinte de coque (ADR 0019 §1) : couleurs que prennent la barre de titre, les onglets et les
 * panneaux autour d'une page qui porte ce fond ou cet arrière-plan. Des aplats, même pour un
 * dégradé, déclarés ici et jamais calculés à l'écran : trois fonds, du plus clair au plus soutenu
 * (`bg`, `elev2`, `elev`), puis le texte, le texte atténué et l'accent posés dessus. Contrastes
 * testés aux seuils des palettes (`contentColors.test.ts`) ; ignorée en contraste élevé.
 */
export interface ShellTint {
  /** Onglet actif (`--bg`) : pour un fond de page, la couleur même de la page. */
  bg: string;
  /** Barres et panneaux (`--bg-elev`) : le ton le plus soutenu. */
  elev: string;
  /** Champs et onglets inactifs (`--bg-elev-2`), entre les deux. */
  elev2: string;
  text: string;
  muted: string;
  accent: string;
}
/** Les deux variantes d'une teinte de coque, choisies par la famille du thème (`data-kind`). */
export interface ShellTints {
  light: ShellTint;
  dark: ShellTint;
}

/** Teinte de coque, dans l'ordre : `bg`, `elev`, `elev2`, `text`, `muted`, `accent`. */
const tint = (
  bg: string,
  elev: string,
  elev2: string,
  text: string,
  muted: string,
  accent: string,
): ShellTint => ({ bg, elev, elev2, text, muted, accent });

/**
 * Fonds d'une page : teintes douces, claire et sombre ; le texte du thème reste lisible dessus.
 * `shell` : la teinte de la coque autour d'une page de ce fond, un ton plus soutenu qu'elle.
 */
export type PageBackgroundId =
  | 'cream'
  | 'sand'
  | 'sage'
  | 'sky'
  | 'rose'
  | 'lavender'
  | 'mint'
  | 'periwinkle'
  | 'peach'
  | 'pearl';
export const PAGE_BACKGROUNDS: {
  id: PageBackgroundId;
  light: string;
  dark: string;
  shell: ShellTints;
}[] = [
  {
    id: 'cream',
    light: '#fbf5e6',
    dark: '#26221c',
    shell: {
      light: tint('#fbf5e6', '#f4e9cf', '#f7efdb', '#2b261a', '#5d5645', '#723e06'),
      dark: tint('#26221c', '#1d1a14', '#221e18', '#eae4da', '#b4ab9d', '#e9b993'),
    },
  },
  {
    id: 'sand',
    light: '#f3ebde',
    dark: '#2a251f',
    shell: {
      light: tint('#f3ebde', '#f3e4cc', '#f3e7d5', '#2c251a', '#5f5545', '#763a18'),
      dark: tint('#2a251f', '#211c17', '#26211b', '#ebe3db', '#b5aa9e', '#edb69a'),
    },
  },
  {
    id: 'sage',
    light: '#edf2e8',
    dark: '#1e2520',
    shell: {
      light: tint('#edf2e8', '#dfe9d6', '#e6eddf', '#23291d', '#525a49', '#1d5b30'),
      dark: tint('#1e2520', '#161c18', '#1a211c', '#dee7e0', '#a2b1a6', '#a2d2ab'),
    },
  },
  {
    id: 'sky',
    light: '#eaf1f7',
    dark: '#1b212a',
    shell: {
      light: tint('#eaf1f7', '#dae7f2', '#e2ecf5', '#1d2831', '#4a5965', '#1d4f7e'),
      dark: tint('#1b212a', '#131921', '#171d26', '#dfe5ee', '#a4adbb', '#a0c8f4'),
    },
  },
  {
    id: 'rose',
    light: '#f7ebeb',
    dark: '#2a1f22',
    shell: {
      light: tint('#f7ebeb', '#f7e0e0', '#f7e6e6', '#302222', '#655151', '#773443'),
      dark: tint('#2a1f22', '#21171a', '#261b1e', '#ede1e4', '#b9a7ac', '#f0b0bb'),
    },
  },
  {
    id: 'lavender',
    light: '#f0ecf6',
    dark: '#221f2a',
    shell: {
      light: tint('#f0ecf6', '#eae2f5', '#ede7f5', '#29242f', '#5a5364', '#593e76'),
      dark: tint('#221f2a', '#1a1721', '#1e1b26', '#e5e3ed', '#aeaab9', '#cfb8ec'),
    },
  },
  // Galerie de styles (ADR 0019 §4) : quatre fonds nommés d'après leur variante claire ; leur
  // variante sombre, plus teintée que les précédentes, porte les styles toujours sombres (vert
  // sapin, indigo, brun de braise, ardoise).
  {
    id: 'mint',
    light: '#eaf4ec',
    dark: '#162a1d',
    shell: {
      light: tint('#eaf4ec', '#d1ead8', '#dfefe3', '#1a281e', '#46594a', '#1d7247'),
      dark: tint('#162a1d', '#101e14', '#132419', '#dce5df', '#a3b2a8', '#81cf9b'),
    },
  },
  {
    id: 'periwinkle',
    light: '#ecedf8',
    dark: '#1f2138',
    shell: {
      light: tint('#ecedf8', '#e1e3f5', '#e7e8f6', '#1a1b28', '#464759', '#30307e'),
      dark: tint('#1f2138', '#151628', '#1a1c31', '#dcdde5', '#a3a4b2', '#7886dd'),
    },
  },
  {
    id: 'peach',
    light: '#fbeee4',
    dark: '#2a1a13',
    shell: {
      light: tint('#fbeee4', '#f8dfd1', '#f8e7dd', '#281f1a', '#594d46', '#8f3c1e'),
      dark: tint('#2a1a13', '#1c120c', '#241610', '#e5dfdc', '#b2a8a3', '#e99767'),
    },
  },
  {
    id: 'pearl',
    light: '#f0f1f3',
    dark: '#24262b',
    shell: {
      light: tint('#f0f1f3', '#e2e4e8', '#e9ebed', '#1a1f28', '#464c59', '#385275'),
      dark: tint('#24262b', '#191a1e', '#1e2025', '#dcdfe5', '#a3a8b2', '#81a3cf'),
    },
  },
];

/**
 * Motifs d'arrière-plan (ADR 0019 §4) : des dégradés CSS, jamais une image. Un point est un
 * calque répété sur sa propre tuile (`x`, `y` et rayon en px, tuile `w` × `h`) : des tuiles de
 * tailles différentes donnent un semis qui ne se répète pas à l'œil, et le navigateur ne peint
 * qu'une tuile par calque. Couleurs en `rgba()` : le premier `#rrggbb` d'un arrière-plan reste
 * celui de son fond, repris tel quel par l'export PDF (`solidOf`).
 */
const dot = (x: number, y: number, r: number, color: string, w: number, h: number) =>
  `radial-gradient(circle at ${x}px ${y}px, ${color} 0 ${r}px, transparent ${r + 1}px) 0 0 / ${w}px ${h}px`;
/** Halo : comme `dot`, mais fondu du centre vers le bord (lumière floue). */
const glow = (x: number, y: number, r: number, color: string, w: number, h: number) =>
  `radial-gradient(circle at ${x}px ${y}px, ${color} 0, transparent ${r}px) 0 0 / ${w}px ${h}px`;
/** Calques d'un arrière-plan, du dessus vers le fond (le dernier porte la couleur). */
const layers = (...parts: string[]) => parts.join(', ');

/**
 * Arrière-plans d'une page en feuille (#315) : teinte unie ou dégradé, claire et sombre, posés
 * derrière la feuille (le texte est sur la feuille, jamais dessus). Valeurs CSS complètes.
 * `shell` : la teinte de la coque autour de cet arrière-plan. En clair, elle est au moins aussi
 * claire que lui, pour que les états et le code des palettes s'y lisent ; en sombre, plus soutenue.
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
  | 'twilight'
  | 'lights'
  | 'snow'
  | 'glitter'
  | 'confetti'
  | 'pumpkin'
  | 'cinnamon'
  | 'blossom'
  | 'midnight'
  | 'inkwell'
  | 'embers'
  | 'undergrowth'
  | 'kraft'
  | 'weave'
  | 'slate'
  | 'watercolor';
export const PAGE_BACKDROPS: {
  id: PageBackdropId;
  light: string;
  dark: string;
  shell: ShellTints;
}[] = [
  {
    id: 'linen',
    light: '#ede5d6',
    dark: '#1d1a16',
    shell: {
      light: tint('#f4f0e7', '#ede5d6', '#f0eadf', '#2c261a', '#5e5645', '#713f03'),
      dark: tint('#1d1a16', '#15120e', '#191612', '#eae3db', '#b5ab9d', '#e8ba92'),
    },
  },
  {
    id: 'stone',
    light: '#e2e1dc',
    dark: '#1b1b1d',
    shell: {
      light: tint('#f1f0ed', '#e6e5e0', '#ebeae6', '#272622', '#585751', '#384e6e'),
      dark: tint('#1b1b1d', '#131315', '#171719', '#e4e4e7', '#acacb1', '#b0c6e5'),
    },
  },
  {
    id: 'moss',
    light: '#dbe4d3',
    dark: '#18201a',
    shell: {
      light: tint('#edf2e9', '#dfe8d7', '#e6ede0', '#23291d', '#515a4a', '#215b2d'),
      dark: tint('#18201a', '#101812', '#141c16', '#dee7e0', '#a3b1a6', '#a4d2a9'),
    },
  },
  {
    id: 'mist',
    light: '#d9e4ee',
    dark: '#161c24',
    shell: {
      light: tint('#ebf1f7', '#dbe6f0', '#e3ebf3', '#1e2831', '#4a5966', '#17507e'),
      dark: tint('#161c24', '#0e141b', '#121820', '#dfe5ee', '#a3adba', '#9dc9f3'),
    },
  },
  {
    id: 'clay',
    light: '#efd9cc',
    dark: '#241a16',
    shell: {
      light: tint('#faede6', '#f7e1d3', '#f8e7dd', '#2f241c', '#645348', '#773822'),
      dark: tint('#241a16', '#1b120e', '#201612', '#ede2dd', '#b9a8a2', '#efb4a0'),
    },
  },
  {
    id: 'dusk',
    light: '#e2dbec',
    dark: '#1d1925',
    shell: {
      light: tint('#f2eef8', '#e9e2f3', '#ede8f5', '#29242f', '#5a5364', '#573f78'),
      dark: tint('#1d1925', '#15111c', '#191521', '#e6e3ed', '#aeaab9', '#cdb9ed'),
    },
  },
  {
    id: 'sunrise',
    light: 'linear-gradient(160deg, #f7d9c4 0%, #f3c6cf 55%, #dccdf0 100%)',
    dark: 'linear-gradient(160deg, #3a2622 0%, #352230 55%, #272539 100%)',
    shell: {
      light: tint('#fcede2', '#fbe0cd', '#fce6d7', '#2f241c', '#635348', '#78343f'),
      dark: tint('#3a2622', '#311d19', '#35221e', '#eee1df', '#baa8a4', '#f0b1b7'),
    },
  },
  {
    id: 'lagoon',
    light: 'linear-gradient(160deg, #cfe9e4 0%, #cddff2 100%)',
    dark: 'linear-gradient(160deg, #15302d 0%, #172437 100%)',
    shell: {
      light: tint('#e5f4f1', '#d0eae5', '#dbefeb', '#1a2a27', '#465c58', '#005b66'),
      dark: tint('#15302d', '#0c2724', '#102b29', '#dbe8e6', '#9eb1ae', '#88d3db'),
    },
  },
  {
    id: 'orchard',
    light: 'linear-gradient(160deg, #e4ecc8 0%, #f4e2bf 100%)',
    dark: 'linear-gradient(160deg, #262d17 0%, #33291a 100%)',
    shell: {
      light: tint('#eff3e3', '#e4ebcd', '#eaefd8', '#25281c', '#555947', '#35581e'),
      dark: tint('#262d17', '#1d240e', '#222913', '#e3e6dc', '#a9afa0', '#afd09f'),
    },
  },
  {
    id: 'twilight',
    light: 'linear-gradient(160deg, #d6d9f2 0%, #ecd3e6 100%)',
    dark: 'linear-gradient(160deg, #1d2140 0%, #33203a 100%)',
    shell: {
      light: tint('#edeffd', '#e0e3fc', '#e7e9fd', '#242531', '#535566', '#4f427c'),
      dark: tint('#1d2140', '#151836', '#191d3b', '#e2e4ee', '#a8acbb', '#c4bcf1'),
    },
  },
  // --- Galerie de styles (ADR 0019 §4) : saisons et fêtes. ---
  // Guirlande : lumières chaudes sur un vert sapin, nettes ou floues (halo sous le point).
  {
    id: 'lights',
    light: layers(
      dot(36, 34, 4, 'rgba(214, 160, 44, 0.75)', 250, 210),
      dot(186, 128, 3, 'rgba(196, 84, 62, 0.7)', 310, 250),
      dot(96, 150, 3, 'rgba(255, 255, 255, 0.95)', 190, 230),
      dot(150, 40, 5, 'rgba(214, 160, 44, 0.5)', 280, 190),
      dot(60, 240, 2, 'rgba(196, 84, 62, 0.55)', 220, 290),
      'linear-gradient(160deg, #dcecd8 0%, #c9e0cd 100%)',
    ),
    dark: layers(
      dot(36, 34, 4, 'rgba(246, 198, 91, 0.85)', 250, 210),
      glow(36, 34, 18, 'rgba(246, 198, 91, 0.3)', 250, 210),
      dot(186, 128, 3, 'rgba(240, 138, 115, 0.8)', 310, 250),
      glow(186, 128, 15, 'rgba(240, 138, 115, 0.28)', 310, 250),
      dot(96, 150, 3, 'rgba(255, 255, 255, 0.6)', 190, 230),
      dot(150, 40, 5, 'rgba(246, 198, 91, 0.55)', 280, 190),
      glow(150, 40, 20, 'rgba(246, 198, 91, 0.2)', 280, 190),
      dot(60, 240, 2, 'rgba(255, 255, 255, 0.5)', 220, 290),
      'linear-gradient(160deg, #1f4a31 0%, #12301f 100%)',
    ),
    shell: {
      light: tint('#eef5f1', '#d5ebdd', '#e3f0e7', '#1a281f', '#46594c', '#8b3123'),
      dark: tint('#16321f', '#102416', '#132b1b', '#dce5df', '#a3b2a8', '#e1bf70'),
    },
  },
  // Neige : flocons de trois tailles sur un ciel d'hiver, de jour puis de nuit.
  {
    id: 'snow',
    light: layers(
      dot(30, 28, 3, 'rgba(255, 255, 255, 0.95)', 230, 200),
      dot(150, 90, 2, 'rgba(255, 255, 255, 0.95)', 180, 240),
      dot(90, 170, 3, 'rgba(255, 255, 255, 0.9)', 260, 220),
      dot(200, 40, 2, 'rgba(255, 255, 255, 0.9)', 300, 170),
      dot(60, 110, 1.5, 'rgba(255, 255, 255, 0.85)', 140, 160),
      'linear-gradient(180deg, #bcd0e6 0%, #e3ecf5 100%)',
    ),
    dark: layers(
      dot(30, 28, 3, 'rgba(255, 255, 255, 0.75)', 230, 200),
      dot(150, 90, 2, 'rgba(255, 255, 255, 0.7)', 180, 240),
      dot(90, 170, 3, 'rgba(255, 255, 255, 0.55)', 260, 220),
      dot(200, 40, 2, 'rgba(255, 255, 255, 0.6)', 300, 170),
      dot(60, 110, 1.5, 'rgba(255, 255, 255, 0.45)', 140, 160),
      'linear-gradient(180deg, #16223a 0%, #0f1826 100%)',
    ),
    shell: {
      light: tint('#eff4f8', '#dbe7f3', '#e7eef5', '#1a2128', '#464e59', '#274f86'),
      dark: tint('#1f2d40', '#16202e', '#1b2737', '#dce0e5', '#a3aab2', '#6ca8e5'),
    },
  },
  // Paillettes : éclats dorés, sur un champagne en clair et sur la nuit du réveillon en sombre.
  {
    id: 'glitter',
    light: layers(
      dot(24, 30, 2, 'rgba(184, 138, 36, 0.65)', 170, 150),
      dot(120, 70, 3, 'rgba(184, 138, 36, 0.55)', 230, 190),
      dot(70, 130, 1.5, 'rgba(255, 255, 255, 0.95)', 130, 170),
      dot(190, 150, 2, 'rgba(184, 138, 36, 0.6)', 260, 210),
      dot(150, 20, 1.5, 'rgba(255, 255, 255, 0.9)', 200, 120),
      'linear-gradient(160deg, #f7ecd2 0%, #f0dfc4 100%)',
    ),
    dark: layers(
      dot(24, 30, 2, 'rgba(243, 223, 168, 0.9)', 170, 150),
      dot(120, 70, 3, 'rgba(243, 223, 168, 0.85)', 230, 190),
      glow(120, 70, 13, 'rgba(243, 223, 168, 0.25)', 230, 190),
      dot(70, 130, 1.5, 'rgba(243, 223, 168, 0.7)', 130, 170),
      dot(190, 150, 2, 'rgba(243, 223, 168, 0.75)', 260, 210),
      dot(150, 20, 1.5, 'rgba(255, 255, 255, 0.6)', 200, 120),
      'linear-gradient(160deg, #2a2140 0%, #0f1020 100%)',
    ),
    shell: {
      light: tint('#f8f3e9', '#f2e5c6', '#f4edda', '#28241a', '#595346', '#8c5a10'),
      dark: tint('#2d2650', '#201c39', '#262144', '#dedce5', '#a6a3b2', '#e5c56c'),
    },
  },
  // Confettis : quatre couleurs de fête sur un rose dragée.
  {
    id: 'confetti',
    light: layers(
      dot(28, 26, 4, 'rgba(240, 138, 115, 0.95)', 210, 180),
      dot(140, 60, 3.5, 'rgba(246, 198, 91, 0.95)', 250, 200),
      dot(80, 130, 4, 'rgba(143, 202, 199, 0.95)', 190, 220),
      dot(190, 150, 3.5, 'rgba(205, 176, 220, 0.95)', 270, 190),
      dot(110, 20, 3, 'rgba(246, 198, 91, 0.9)', 160, 240),
      dot(40, 190, 3, 'rgba(205, 176, 220, 0.9)', 230, 260),
      '#fbe3ea',
    ),
    dark: layers(
      dot(28, 26, 4, 'rgba(240, 138, 115, 0.85)', 210, 180),
      dot(140, 60, 3.5, 'rgba(246, 198, 91, 0.85)', 250, 200),
      dot(80, 130, 4, 'rgba(143, 202, 199, 0.8)', 190, 220),
      dot(190, 150, 3.5, 'rgba(205, 176, 220, 0.8)', 270, 190),
      dot(110, 20, 3, 'rgba(246, 198, 91, 0.75)', 160, 240),
      dot(40, 190, 3, 'rgba(205, 176, 220, 0.75)', 230, 260),
      '#2c1c27',
    ),
    shell: {
      light: tint('#fcf1f5', '#fadfe8', '#fae8ee', '#281a1f', '#59464c', '#86274f'),
      dark: tint('#3d2431', '#2b1a22', '#35202a', '#e5dce0', '#b2a3ab', '#e56c94'),
    },
  },
  {
    id: 'pumpkin',
    light: 'linear-gradient(160deg, #f9d7ac 0%, #f0b98c 100%)',
    dark: 'linear-gradient(160deg, #c4682a 0%, #6b2c12 55%, #2e160c 100%)',
    shell: {
      light: tint('#fcf1e8', '#fde1c7', '#fbe9da', '#28211a', '#594e46', '#984116'),
      dark: tint('#412616', '#2f1b10', '#382013', '#e5dfdc', '#b2a9a3', '#eea463'),
    },
  },
  {
    id: 'cinnamon',
    light: 'linear-gradient(160deg, #d2a074 0%, #a8683c 100%)',
    dark: 'linear-gradient(160deg, #4a2e1c 0%, #26150c 100%)',
    shell: {
      light: tint('#f9f3ed', '#f5e4d6', '#f7ece3', '#28201a', '#594e46', '#8f441e'),
      dark: tint('#3c281a', '#2b1d13', '#342216', '#e5e0dc', '#b2a9a3', '#e1a170'),
    },
  },
  {
    id: 'blossom',
    light: 'linear-gradient(160deg, #dff0c8 0%, #f8e6c8 60%, #f6d6de 100%)',
    dark: 'linear-gradient(160deg, #26321a 0%, #33291a 60%, #36222b 100%)',
    shell: {
      light: tint('#f0f5e9', '#dbebc4', '#e6f0d9', '#22281a', '#515946', '#31723c'),
      dark: tint('#252f1c', '#1b2214', '#202918', '#e0e5dc', '#abb2a3', '#91cb86'),
    },
  },
  // --- Sombres : leur variante claire sert à l'impression et hors d'un style toujours sombre. ---
  // Minuit : quelques étoiles sur un ciel indigo.
  {
    id: 'midnight',
    light: layers(
      dot(30, 24, 1.5, 'rgba(255, 255, 255, 0.95)', 190, 170),
      dot(130, 80, 1, 'rgba(255, 255, 255, 0.95)', 150, 210),
      dot(80, 140, 1.5, 'rgba(255, 255, 255, 0.9)', 240, 190),
      dot(200, 40, 1, 'rgba(255, 255, 255, 0.9)', 270, 230),
      'linear-gradient(160deg, #d3d8f3 0%, #c3c9ec 100%)',
    ),
    dark: layers(
      dot(30, 24, 1.5, 'rgba(226, 228, 255, 0.85)', 190, 170),
      dot(130, 80, 1, 'rgba(226, 228, 255, 0.8)', 150, 210),
      dot(80, 140, 1.5, 'rgba(226, 228, 255, 0.6)', 240, 190),
      glow(80, 140, 7, 'rgba(226, 228, 255, 0.22)', 240, 190),
      dot(200, 40, 1, 'rgba(226, 228, 255, 0.7)', 270, 230),
      'linear-gradient(160deg, #1a1f47 0%, #0c0e22 100%)',
    ),
    shell: {
      light: tint('#f2f3fa', '#e2e4f7', '#eaecf8', '#1a1c28', '#464859', '#30307e'),
      dark: tint('#222759', '#181c3f', '#1d214c', '#dcdde5', '#a3a5b2', '#8190df'),
    },
  },
  {
    id: 'inkwell',
    light: 'linear-gradient(160deg, #d3dceb 0%, #bccadf 100%)',
    dark: 'linear-gradient(160deg, #172437 0%, #0f1622 100%)',
    shell: {
      light: tint('#f1f4f7', '#e0e7f1', '#e9edf4', '#1a2028', '#464d59', '#2b4e82'),
      dark: tint('#1c2c45', '#141f31', '#18253a', '#dce0e5', '#a3a9b2', '#70a1e1'),
    },
  },
  // Braise : une lueur qui monte du bas de la page.
  {
    id: 'embers',
    light: layers(
      'radial-gradient(90% 70% at 50% 115%, rgba(240, 150, 100, 0.45), transparent 70%)',
      'linear-gradient(160deg, #f6dccb 0%, #efc9b3 100%)',
    ),
    dark: layers(
      'radial-gradient(90% 70% at 50% 115%, rgba(234, 120, 60, 0.38), transparent 70%)',
      'linear-gradient(160deg, #3a2622 0%, #1d1210 100%)',
    ),
    shell: {
      light: tint('#faf2ee', '#f8e2d9', '#f8eae5', '#281e1a', '#594b46', '#8b3723'),
      dark: tint('#3e2621', '#2d1b18', '#35201c', '#e5dedc', '#b2a6a3', '#e99367'),
    },
  },
  {
    id: 'undergrowth',
    light: 'linear-gradient(160deg, #cfe5d8 0%, #b9d6c4 100%)',
    dark: 'linear-gradient(160deg, #15302d 0%, #101a14 100%)',
    shell: {
      light: tint('#eef5f2', '#d8eae1', '#e4f0ea', '#1a2821', '#46594f', '#2b714e'),
      dark: tint('#173128', '#11221d', '#142a23', '#dce5e2', '#a3b2ad', '#86cb9d'),
    },
  },
  // --- Matières. ---
  // Kraft : fibres en biais sur un papier d'emballage.
  {
    id: 'kraft',
    light: layers(
      'repeating-linear-gradient(45deg, rgba(74, 52, 38, 0.06) 0 2px, transparent 2px 7px)',
      '#d3b58a',
    ),
    dark: layers(
      'repeating-linear-gradient(45deg, rgba(255, 236, 210, 0.04) 0 2px, transparent 2px 7px)',
      '#3b2d1e',
    ),
    shell: {
      light: tint('#f8f2ec', '#f2e4d1', '#f4ebdf', '#28221a', '#595046', '#8f481e'),
      dark: tint('#352a1d', '#261d14', '#2e2419', '#e5e1dc', '#b2aba3', '#dca874'),
    },
  },
  // Toile : trame de lin, fils de chaîne et de trame.
  {
    id: 'weave',
    light: layers(
      'repeating-linear-gradient(0deg, rgba(74, 52, 38, 0.07) 0 1px, transparent 1px 4px)',
      'repeating-linear-gradient(90deg, rgba(74, 52, 38, 0.07) 0 1px, transparent 1px 4px)',
      '#e6dccb',
    ),
    dark: layers(
      'repeating-linear-gradient(0deg, rgba(255, 240, 220, 0.05) 0 1px, transparent 1px 4px)',
      'repeating-linear-gradient(90deg, rgba(255, 240, 220, 0.05) 0 1px, transparent 1px 4px)',
      '#27231c',
    ),
    shell: {
      light: tint('#f6f3ef', '#ede5d9', '#f1ede5', '#28231a', '#595246', '#82572b'),
      dark: tint('#302c24', '#231f1a', '#2a251f', '#e5e1dc', '#b2aca3', '#cfae81'),
    },
  },
  // Ardoise : grain de craie sur la pierre.
  {
    id: 'slate',
    light: layers(
      'radial-gradient(rgba(60, 66, 80, 0.08) 1px, transparent 1px) 0 0 / 14px 14px',
      'linear-gradient(160deg, #dfe1e5 0%, #cbced4 100%)',
    ),
    dark: layers(
      'radial-gradient(rgba(255, 255, 255, 0.07) 1px, transparent 1px) 0 0 / 14px 14px',
      'linear-gradient(160deg, #3a3d44 0%, #23252a 100%)',
    ),
    shell: {
      light: tint('#f3f4f5', '#e5e6ea', '#edeeef', '#1a1f28', '#464c59', '#3d5271'),
      dark: tint('#2a2d31', '#1e1f23', '#24272b', '#dcdfe5', '#a3a8b2', '#86a6cb'),
    },
  },
  // Aquarelle : trois lavis qui se fondent sur le papier.
  {
    id: 'watercolor',
    light: layers(
      'radial-gradient(60% 50% at 20% 20%, rgba(143, 202, 199, 0.7), transparent 70%)',
      'radial-gradient(55% 50% at 80% 30%, rgba(232, 163, 177, 0.6), transparent 70%)',
      'radial-gradient(60% 55% at 50% 90%, rgba(183, 196, 222, 0.7), transparent 70%)',
      '#f4f1ec',
    ),
    dark: layers(
      'radial-gradient(60% 50% at 20% 20%, rgba(80, 150, 148, 0.38), transparent 70%)',
      'radial-gradient(55% 50% at 80% 30%, rgba(170, 90, 110, 0.32), transparent 70%)',
      'radial-gradient(60% 55% at 50% 90%, rgba(100, 120, 170, 0.38), transparent 70%)',
      '#1e2026',
    ),
    shell: {
      light: tint('#f0f4f6', '#dde8ed', '#e6eef1', '#1a2428', '#465259', '#296f7c'),
      dark: tint('#262c33', '#1b1f24', '#20252b', '#dce0e5', '#a3abb2', '#86cbcb'),
    },
  },
];

/** Couleurs du texte d'une page (#315), claire et sombre : lisibles sur les fonds de page. */
export type PageTextId = 'graphite' | 'ink' | 'walnut' | 'forest' | 'plum' | 'bronze';
export const PAGE_TEXTS: { id: PageTextId; light: string; dark: string }[] = [
  { id: 'graphite', light: '#33312d', dark: '#e4e1da' },
  { id: 'ink', light: '#24324f', dark: '#d3dcef' },
  { id: 'walnut', light: '#4a3426', dark: '#ecdccd' },
  { id: 'forest', light: '#25402c', dark: '#d2e5d4' },
  { id: 'plum', light: '#43294f', dark: '#e6d5ee' },
  // Bronze (ADR 0019 §4) : le texte doré du Nouvel An, bronze foncé sur une page claire.
  { id: 'bronze', light: '#4a380e', dark: '#f0dca4' },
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

/** Une couleur `#rrggbb` mêlée de blanc : `amount` de la couleur (aplats des objets imprimés). */
export function printTint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * amount + 255 * (1 - amount));
  return `#${[n >> 16, (n >> 8) & 255, n & 255]
    .map((c) => mix(c).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Tableau blanc exporté ou imprimé (ADR 0023 § 3, lot W1.5) : sur une feuille blanche, quel que
 * soit le thème à l'écran (sombre, contraste élevé). Les teintes des objets sont celles des
 * diagrammes imprimés (`DIAGRAM_PRINT.hues`), l'encre « automatique » est `PRINT_INK`. À l'écran,
 * un post-it mêle sa teinte (jaune par défaut) au fond à 18 %, une forme à 16 % : ici, au blanc
 * (`printTint`). Le reste reprend les jetons du thème clair : `muted` le titre d'un cadre et la
 * boîte d'un objet inconnu (`--text-muted`), `frame` le bord d'un cadre (`--border-strong`),
 * `pattern` les points, le quadrillage et les lignes du fond (`--border-strong`, `--border`),
 * `image` la place d'une image (`--bg-elev-2`). Contrastes testés (`contentColors.test.ts`).
 */
export const WHITEBOARD_PRINT = {
  paper: '#ffffff',
  text: DIAGRAM_PRINT.text,
  muted: '#6f6a62',
  stroke: DIAGRAM_PRINT.stroke,
  frame: '#8f887d',
  pattern: '#d3cec6',
  image: '#eeebe6',
  ink: PRINT_INK,
  hues: DIAGRAM_PRINT.hues,
  noteHue: 'yellow',
  noteTint: 0.18,
  shapeTint: 0.16,
} as const;

/**
 * Pixel d'essai d'un canevas d'export (lot W1.5, `canvasLimit.ts`) : peint puis relu pour savoir
 * si un canevas de cette taille peint vraiment. Jamais affiché ; une couleur que rien d'autre ne
 * donne, pour ne pas la confondre avec un canevas resté vide.
 */
export const CANVAS_PROBE = { color: '#010203', rgb: [1, 2, 3] } as const;

/**
 * Décorations exportées ou imprimées (#664). À l'écran, la teinte d'un motif intégré est un jeton
 * du thème (`--accent`, `--ok`, `--warn`, `--error`, `--text-muted`) et son liseré `--bg-elev` ;
 * sur le papier, ils prennent ces couleurs fixes, quel que soit le thème. `light` : papiers clairs
 * d'un carnet et documents ; `dark` : papier ardoise, où un tampon ou une washi tape aux teintes
 * claires ne se lirait pas. `cut` : liseré d'un autocollant et détails posés sur la teinte (coche,
 * cœur de fleur) ; blanc sur tous les papiers, comme le bord d'un autocollant, et comme à l'écran
 * dans un thème clair. Chaque teinte tient 3:1 sur chaque papier de sa famille et sur son liseré
 * (testé) : les teintes de l'ardoise sont donc des tons moyens.
 */
export const DECOR_PRINT = {
  light: {
    accent: PRINT.accent,
    ok: '#2e7d55',
    warn: '#a8690f',
    error: '#b3402f',
    muted: PRINT.muted,
    cut: PRINT.paper,
  },
  dark: {
    accent: '#7391cc',
    ok: '#4b9c6b',
    warn: '#c47f1c',
    error: '#df6557',
    muted: '#958f85',
    cut: PRINT.paper,
  },
} as const;

/** Famille de couleurs des décorations imprimées sur un papier de carnet. */
export const decorPrint = (paper: PaperColor) =>
  paper === 'dark' ? DECOR_PRINT.dark : DECOR_PRINT.light;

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
