import { ImportError, type ImportPage } from './common';

export { ImportError, mergeImported, type ImportedDiagram, type ImportPage } from './common';

/** Extensions proposées dans la boîte de dialogue d'ouverture. */
export const IMPORT_ACCEPT = '.drawio,.xml,.svg,.vsdx,.vsd';

/** Le fichier ressemble-t-il à un diagramme importable (dépôt sur le canevas) ? */
export const isDiagramFile = (name: string) => /\.(drawio|xml|svg|vsdx|vsd)$/i.test(name);

/**
 * Pages d'un fichier draw.io ou Visio. Les lecteurs (et fflate) ne sont chargés qu'à l'import.
 * Lève `ImportError` (`unsupported`, `vsd`, `invalid`, `empty`).
 */
export async function readDiagramFile(file: File): Promise<ImportPage[]> {
  const name = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (name.endsWith('.vsd') || name.endsWith('.vsdx') || zip || bytes[0] === 0xd0) {
    const { readVsdx } = await import('./vsdx');
    return readVsdx(bytes);
  }
  if (!/\.(drawio|xml|svg)$/.test(name) && !name.endsWith('.drawio.svg'))
    throw new ImportError('unsupported');
  const { readDrawio } = await import('./drawio');
  return readDrawio(new TextDecoder().decode(bytes));
}
