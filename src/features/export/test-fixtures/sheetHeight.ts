// Seule différence admise avec les relevés d'avant #675 (`print.before.json` et
// `notebookExports.before.json`, qui ne se régénèrent pas) : la hauteur imprimée d'une page en
// portrait, 296,5 mm au lieu de 297, pour que le WebKit de macOS n'ajoute plus de feuille blanche.
const BEFORE = 'svg { width: 210mm; height: 297mm; break-after: page; }';
const AFTER = 'svg { width: 210mm; height: 296.5mm; break-after: page; }';

/** HTML d'un relevé, à la hauteur imprimée d'aujourd'hui. Échoue si la règle n'y est pas une fois. */
export function withSheetHeight(html: string): string {
  const parts = html.split(BEFORE);
  if (parts.length !== 2) throw new Error(`${BEFORE} × ${parts.length - 1}`);
  return parts.join(AFTER);
}
