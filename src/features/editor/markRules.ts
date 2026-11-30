/**
 * Marques que le code en ligne exclut : celles d'apparence. Le lien et le terme d'index portent un
 * contenu (une adresse, une entrée) et se posent aussi sur du code : quand deux appareils les
 * posent chacun de son côté, rien ne se perd (`sharedContent.ts`). Toute marque du schéma se range
 * dans l'une des deux listes (test `sharedContent.test.ts`).
 *
 * Sans dépendance : les exports la lisent sans charger l'éditeur.
 */
export const CODE_EXCLUDES = [
  'code',
  'bold',
  'italic',
  'underline',
  'strike',
  'highlight',
  'textStyle',
] as const;

/** Marques qui se posent sur du code en ligne (voir `CODE_EXCLUDES`). */
export const CODE_COMPATIBLE = ['link', 'indexTerm'] as const;
