import type {
  PDFDocument as PdfDoc,
  PDFEmbeddedPage,
  PDFPage,
  PDFRef,
  PageBoundingBox,
} from 'pdf-lib';
import { pdfFrame, pdfPlacement, readPdfBackground } from '@/features/ink/pdfBackground';
import { pageSize } from '@/features/ink/pageSize';
import { PAGE_WIDTH } from '@/features/ink/strokes';
import { readNotebook } from '@/lib/notebook';
import { sheetBox } from './pdfSheets';
import { pdfImageKey } from './svg';

/**
 * Export PDF d'un carnet annoté (#108) : chaque page de carnet qui porte une page PDF reçoit la
 * page d'origine, vectorielle (texte, images et liens de mise en page gardés), à sa place ; par
 * dessus, l'export habituel du carnet (papier autour, objets et encre), fait par pdfmake. La mise
 * en page est faite par pdf-lib, chargé au premier export de ce genre.
 *
 * Chaque page du PDF produit est à la taille de sa page de carnet (`pageSize`, ADR 0022 §5).
 *
 * `overlay` : le PDF de pdfmake, une feuille par page du carnet, dans l'ordre, chaque page en
 * haut à gauche de sa feuille (`notebookToPdfDefinition`). `sources` : octets des PDF d'origine,
 * par pièce jointe (un PDF absent laisse sa zone blanche).
 *
 * Poids (#664) : une page se pose en deux temps, `importPages` puis `embedPage`. Posée d'un seul
 * appel à `embedPage`, chaque page recopiait tout ce qu'elle cite : les polices et les images
 * communes (écrites une fois par page), les pages visées par ses liens, et son propre contenu,
 * écrit une seconde fois. Mesures dans docs/ARCHITECTURE.md (« PDF à annoter »).
 */
/**
 * Entrées d'une page dont son dessin dépend : contenu, ressources, boîtes, rotation. Le reste
 * (liens, vignette, métadonnées) ne se voit pas une fois la page posée en fond.
 */
const DRAWN = new Set([
  'Type',
  'Parent',
  'Contents',
  'Resources',
  'MediaBox',
  'CropBox',
  'BleedBox',
  'TrimBox',
  'ArtBox',
  'Rotate',
  'UserUnit',
]);

type PdfLib = typeof import('pdf-lib');

/**
 * Pages d'un PDF copiées dans `out` en un lot (`copyPages`, un seul copieur) : ce que ses pages
 * ont en commun (polices, images, une décoration posée sur plusieurs pages) n'est écrit qu'une
 * fois. Chaque page est d'abord réduite à son dessin (`DRAWN`), dans le PDF lu en mémoire
 * seulement : ses liens internes feraient copier, avec elle, toutes les pages qu'ils visent.
 *
 * Les copies ne servent qu'à être posées (`embedPage`) : `orphans` reçoit ce qui ne sert plus
 * ensuite, la page elle-même et son contenu, que pdf-lib réécrit dans la page posée.
 *
 * `null` pour une page qui ne se copie pas : sa place reste blanche, le reste est gardé.
 */
async function importPages(
  { PDFArray, PDFName, PDFRef: Ref }: PdfLib,
  out: PdfDoc,
  source: PdfDoc,
  indices: number[],
  orphans: PDFRef[],
): Promise<(PDFPage | null)[]> {
  const pages = source.getPages();
  for (const index of indices)
    for (const [key] of pages[index].node.entries())
      if (!DRAWN.has(key.decodeText())) pages[index].node.delete(key);
  let copies: (PDFPage | null)[];
  try {
    copies = await out.copyPages(source, indices);
  } catch {
    // Une page illisible ne prive pas les autres de leur fond : elles sont copiées une à une.
    copies = [];
    for (const index of indices)
      copies.push(
        await out
          .copyPages(source, [index])
          .then(([page]) => page)
          .catch(() => null),
      );
  }
  for (const copy of copies) {
    if (!copy) continue;
    orphans.push(copy.ref);
    const contents = copy.node.get(PDFName.of('Contents'));
    if (contents instanceof Ref) orphans.push(contents);
    const list = contents instanceof Ref ? out.context.lookup(contents) : contents;
    if (list instanceof PDFArray)
      for (const item of list.asArray()) if (item instanceof Ref) orphans.push(item);
  }
  return copies;
}

export async function annotatedPdf(
  content: unknown,
  overlay: Uint8Array,
  sources: ReadonlyMap<string, Uint8Array>,
  title: string,
  /**
   * Reçoit le nombre de pages du carnet dont le fond n'a pas pu être posé (#669) : PDF absent ou
   * illisible, page absente, ou page qui ne se copie pas. Elles sortent sur une feuille blanche.
   */
  report?: { missingPdfPages: number },
): Promise<Uint8Array> {
  const lib = await import('pdf-lib');
  const { PDFDocument, degrees } = lib;
  const above = await PDFDocument.load(overlay);
  const out = await PDFDocument.create();
  out.setTitle(title);
  out.setCreator('Inkoi');
  out.setProducer('Inkoi');

  const originals = new Map<string, PdfDoc | null>();
  for (const [ref, bytes] of sources) {
    try {
      // Un PDF protégé contre la modification reste lisible : on n'en change rien.
      originals.set(ref, await PDFDocument.load(bytes, { ignoreEncryption: true }));
    } catch {
      originals.set(ref, null);
    }
  }

  const pages = readNotebook(content).pages;
  const orphans: PDFRef[] = [];
  // Une page sans contenu (vierge) ne se pose pas : elle n'a rien à montrer.
  // (pdf-lib ne le signale qu'à l'enregistrement : on le vérifie avant.)
  const embed = async (page: PDFPage | null | undefined, box?: PageBoundingBox) => {
    if (!page?.node.Contents()) return null;
    try {
      return await out.embedPage(page, box);
    } catch {
      return null;
    }
  };

  // Les feuilles de pdfmake : l'encre, les objets et les décorations de chaque page.
  const sheets = above.getPages();
  const copied = await importPages(lib, out, above, above.getPageIndices(), orphans);

  // Les pages d'origine, un lot par PDF ; une page reprise par deux pages du carnet n'est copiée
  // et posée qu'une fois.
  const backgrounds = sheets.map((_, index) => {
    const bg = readPdfBackground(pages[index]?.pdf);
    const original = bg ? originals.get(bg.ref) : null;
    return bg && original && bg.page <= original.getPageCount() ? { bg, original } : null;
  });
  const placed = new Map<string, PDFEmbeddedPage | null>();
  const unreadable = new Set<string>();
  for (const original of new Set(backgrounds.map((b) => b?.original))) {
    if (!original) continue;
    const wanted = backgrounds.filter((b) => b?.original === original).map((b) => b!.bg);
    const indices = [...new Set(wanted.map((bg) => bg.page - 1))];
    const copies = await importPages(lib, out, original, indices, orphans);
    for (const [i, index] of indices.entries()) {
      const crop = original.getPage(index).getCropBox();
      const embedded = await embed(copies[i], {
        left: crop.x,
        bottom: crop.y,
        right: crop.x + crop.width,
        top: crop.y + crop.height,
      });
      // Page vierge (sans contenu) : rien à poser, rien ne manque. Sinon, une copie ou une pose
      // qui échoue prive la page de son fond (#669).
      const lost = !embedded && (!copies[i] || !!copies[i]!.node.Contents());
      for (const bg of wanted)
        if (bg.page - 1 === index) {
          placed.set(pdfImageKey(bg), embedded);
          if (lost) unreadable.add(pdfImageKey(bg));
        }
    }
  }

  for (const [index, sheet] of sheets.entries()) {
    const size = pageSize(pages[index]);
    const { width, height } = size.points;
    // Feuille plus grande que la page (un carnet à pages de tailles diverses) : seule la place de
    // la page est reprise. Une feuille à la taille de sa page est reprise entière, comme avant.
    const full = sheet.getSize();
    const fits = full.width === width && full.height === height;
    const layer = await embed(copied[index], fits ? undefined : sheetBox(full, size.points));
    const page = out.addPage([width, height]);
    const background = backgrounds[index];
    const embedded = background ? placed.get(pdfImageKey(background.bg)) : null;
    // Un fond attendu qui ne se pose pas (PDF absent ou illisible, page absente ou qui ne se
    // copie pas) : la page sort sans lui, et c'est compté. Une page vierge n'est pas un manque.
    const wanted = readPdfBackground(pages[index]?.pdf);
    if (report && wanted && (!background || unreadable.has(pdfImageKey(wanted))))
      report.missingPdfPages++;
    if (background && embedded) {
      const { bg, original } = background;
      const source = original.getPage(bg.page - 1);
      // Unités de page → points, origine en bas à gauche.
      const k = width / PAGE_WIDTH;
      // À la place que le dessin de la page lui a laissée (`notebookPageSvgBody`) : dans la page à
      // sa taille.
      const f = pdfFrame(bg, size);
      const at = pdfPlacement(source.getRotation().angle, {
        x: f.x * k,
        y: height - (f.y + f.height) * k,
        width: f.width * k,
        height: f.height * k,
      });
      page.drawPage(embedded, { ...at, rotate: degrees(at.rotate) });
    }
    if (layer) page.drawPage(layer, { x: 0, y: 0, width, height });
  }
  // Les pages posées sont écrites (`flush`) : leurs copies de travail peuvent partir.
  await out.flush();
  for (const ref of orphans) out.context.delete(ref);
  return out.save();
}
