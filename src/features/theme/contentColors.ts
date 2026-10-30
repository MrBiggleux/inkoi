/**
 * Couleurs de contenu : choisies par l'utilisateur et enregistrées dans les pages (texte,
 * surlignage, encre, papier, couverture), ou imprimées (exports PDF, Word, HTML). Elles restent
 * fixes quel que soit le thème : un document exporté ou synchronisé garde ses couleurs. C'est
 * la seule exception à « aucune couleur hors de styles/themes.css » : toutes sont ici (test
 * dans contentColors.test.ts), dans l'esprit des palettes Papeterie et Lanterne (DESIGN §2).
 */
import type { PaperColor } from '@/lib/types';

/**
 * Couleurs du texte et des blocs : tons d'encre lisibles sur fond clair comme sombre (3:1 au
 * moins sur Papeterie et Papeterie de nuit) ; le surlignage en reprend une version translucide.
 */
export const TEXT_COLORS: { name: string; color: string }[] = [
  { name: 'Gris', color: '#8a8580' },
  { name: 'Brun', color: '#a0714a' },
  { name: 'Orange', color: '#cc7438' },
  { name: 'Jaune', color: '#a8841f' },
  { name: 'Vert', color: '#4f9a6a' },
  { name: 'Bleu', color: '#4f7cba' },
  { name: 'Violet', color: '#8b6fc4' },
  { name: 'Rose', color: '#c75b93' },
  { name: 'Rouge', color: '#cf5548' },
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

/** Surligneur des carnets et des dessins. */
export const HIGHLIGHTER = '#f2c94c';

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

/**
 * Dégradés de couverture : pas de fichier à télécharger, rendu net à toutes les tailles. Les
 * identifiants sont enregistrés dans les pages : ne jamais les changer.
 */
export const COVER_GRADIENTS: { id: string; name: string; css: string }[] = [
  {
    id: 'aurore',
    name: 'Aurore',
    css: 'linear-gradient(120deg, #3f5170 0%, #8b6f9c 48%, #e6b79c 100%)',
  },
  {
    id: 'lagon',
    name: 'Lagon',
    css: 'linear-gradient(135deg, #2f6b6e 0%, #5e9c97 50%, #bcd9cf 100%)',
  },
  {
    id: 'crepuscule',
    name: 'Crépuscule',
    css: 'linear-gradient(160deg, #1c1a22 0%, #4a3a5e 55%, #b56d72 100%)',
  },
  { id: 'menthe', name: 'Menthe', css: 'linear-gradient(120deg, #dfeccf 0%, #8fbf9a 100%)' },
  { id: 'lavande', name: 'Lavande', css: 'linear-gradient(135deg, #dcd2ea 0%, #a9b8d4 100%)' },
  { id: 'corail', name: 'Corail', css: 'linear-gradient(120deg, #c8664a 0%, #e8b08a 100%)' },
  {
    id: 'ocean',
    name: 'Océan',
    css: 'linear-gradient(160deg, #141a2e 0%, #2a4466 50%, #5d7191 100%)',
  },
  {
    id: 'sable',
    name: 'Sable',
    css: 'linear-gradient(120deg, #f3eee4 0%, #e3cfae 60%, #c9a77c 100%)',
  },
  {
    id: 'foret',
    name: 'Forêt',
    css: 'linear-gradient(150deg, #1e3a2f 0%, #3d6b4f 50%, #8fb08a 100%)',
  },
  { id: 'peche', name: 'Pêche', css: 'linear-gradient(120deg, #f6e6d6 0%, #e8b49a 100%)' },
  {
    id: 'nebuleuse',
    name: 'Nébuleuse',
    css: 'radial-gradient(circle at 20% 30%, rgba(169, 184, 212, 0.45), transparent 45%), radial-gradient(circle at 75% 60%, rgba(181, 109, 114, 0.4), transparent 50%), linear-gradient(135deg, #0c0e14, #1d2638)',
  },
  {
    id: 'pastel',
    name: 'Pastel',
    css: 'radial-gradient(circle at 15% 20%, #f3dcd4, transparent 40%), radial-gradient(circle at 85% 30%, #d6e2ee, transparent 45%), radial-gradient(circle at 50% 90%, #f4ead0, transparent 50%), #f3eee4',
  },
  {
    id: 'ardoise',
    name: 'Ardoise',
    css: 'radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px) 0 0 / 14px 14px, linear-gradient(135deg, #24262c, #3a3d46)',
  },
  {
    id: 'papier',
    name: 'Papier',
    css: 'repeating-linear-gradient(0deg, rgba(120, 100, 70, 0.08) 0 1px, transparent 1px 26px), linear-gradient(180deg, #fbf6ea, #f1e7d0)',
  },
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
