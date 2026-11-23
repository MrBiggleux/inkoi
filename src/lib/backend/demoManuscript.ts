import type { ManuscriptHeading, ManuscriptOutline } from '../types';

/**
 * Manuscrit simulé du moteur de démonstration (L1.11) : le navigateur ne lit pas les `.docx`,
 * l'aperçu montre donc un recueil fictif, découpé comme le ferait le cœur (une rubrique, des
 * articles signés, des intertitres et un titre ambigu à corriger).
 */
const H = (
  index: number,
  text: string,
  level: number,
  source: ManuscriptHeading['source'],
  role: ManuscriptHeading['role'],
  words: number,
): ManuscriptHeading => ({ index, text, level, source, role, words });

export const DEMO_MANUSCRIPT: ManuscriptOutline = {
  title: 'Chroniques du phare',
  words: 18_420,
  blocks: 214,
  signatures: 6,
  prefaceWords: 0,
  headings: [
    H(0, 'Carnets de la côte', 1, 'format', 'part', 0),
    H(1, 'Le gardien du phare', 2, 'signature', 'chapter', 1_830),
    H(9, 'Une nuit de tempête', 3, 'outline', 'section', 640),
    H(24, 'Le village sous la brume', 2, 'signature', 'chapter', 2_410),
    H(41, 'À suivre', 3, 'outline', 'section', 0),
    H(42, 'Le village sous la brume (2)', 2, 'signature', 'chapter', 2_150),
    H(70, 'Lettres d’hiver', 1, 'format', 'part', 0),
    H(71, 'La lettre retrouvée', 2, 'signature', 'chapter', 3_020),
    H(96, 'Ce que disait la lettre', 3, 'format', 'section', 1_210),
    H(130, 'Le retour du navire', 2, 'signature', 'chapter', 2_780),
    H(171, 'Conclusion', 3, 'outline', 'section', 520),
    H(180, 'Le dernier feu', 2, 'signature', 'chapter', 3_860),
  ],
};

/** Paragraphes de démonstration d'un chapitre importé. */
export const DEMO_PARAGRAPHS = [
  'Le vent tournait depuis le matin ; au large, les vagues blanchissaient sous un ciel bas.',
  'Personne au village ne se souvenait d’une brume aussi épaisse, ni d’un silence pareil.',
];
