/**
 * Fabricant de PDF d'essai (#562) : quelques pages avec des liens internes et externes, écrites à
 * la main, sans bibliothèque. Aucun planificateur réel n'entre dans le dépôt : les essais et la
 * mesure du défilement (docs/PERFORMANCE.md, « Liens d'un PDF ») fabriquent le leur, jusqu'à
 * 100 000 liens (`plannerPdf`).
 */

/** Rectangle d'un lien, en points du PDF (origine en bas à gauche) : x1, y1, x2, y2. */
export type TestRect = [number, number, number, number];

export type TestTarget =
  /** Destination explicite vers une page (numéro à partir de 1), comme les onglets d'un planificateur. */
  | { page: number }
  /** Même chose par une action `GoTo`. */
  | { goTo: number }
  /** Destination nommée, résolue par l'arbre des noms. */
  | { named: string }
  /** Destination explicite donnée par un index de page (entier, à partir de 0) et non une référence. */
  | { index: number }
  /** Référence vers un objet qui n'est pas une page : destination introuvable. */
  | { broken: true }
  /** Lien sortant. */
  | { url: string }
  /** Action nommée du lecteur (`NextPage`, `PrevPage`, `FirstPage`, `LastPage`). */
  | { action: string };

export interface TestLink {
  rect: TestRect;
  to: TestTarget;
}

export interface TestPage {
  /** Taille en points ; A4 par défaut. */
  width?: number;
  height?: number;
  /** Rotation `/Rotate` (0, 90, 180, 270). */
  rotate?: number;
  links?: TestLink[];
  /** Autres annotations, écrites telles quelles (dictionnaire PDF), pour vérifier qu'elles sont ignorées. */
  extra?: string[];
}

const A4 = { width: 595.28, height: 841.89 };

const text = (s: string) => `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
const num = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Écrit un PDF 1.4 : catalogue, arbre des pages à plat, une page par entrée, une annotation
 * `/Link` par lien (objet indirect, comme dans un vrai fichier). `names` déclare les destinations
 * nommées (nom → numéro de page à partir de 1).
 */
export function makePdf(pages: TestPage[], names: Record<string, number> = {}): Uint8Array {
  const objects: string[] = [];
  // Numéros d'objet : 1 catalogue, 2 arbre des pages, 3 police, puis une page et son contenu.
  const FONT = 3;
  const pageObject = (n: number) => 4 + (n - 1) * 2;
  let next = 4 + pages.length * 2;
  const set = (id: number, body: string) => {
    objects[id] = body;
  };
  const pageRef = (n: number) => `${pageObject(n)} 0 R`;

  const target = (to: TestTarget): string => {
    if ('page' in to) return `/Dest [${pageRef(to.page)} /Fit]`;
    if ('goTo' in to) return `/A << /S /GoTo /D [${pageRef(to.goTo)} /XYZ 0 800 0] >>`;
    if ('named' in to) return `/Dest ${text(to.named)}`;
    if ('index' in to) return `/Dest [${to.index} /Fit]`;
    if ('broken' in to) return `/Dest [${FONT} 0 R /Fit]`;
    if ('url' in to) return `/A << /S /URI /URI ${text(to.url)} >>`;
    return `/A << /S /Named /N /${to.action} >>`;
  };

  pages.forEach((page, i) => {
    const n = i + 1;
    const width = page.width ?? A4.width;
    const height = page.height ?? A4.height;
    const annots: number[] = [];
    for (const link of page.links ?? []) {
      const id = next++;
      annots.push(id);
      set(
        id,
        `<< /Type /Annot /Subtype /Link /Rect [${link.rect.map(num).join(' ')}] /Border [0 0 0] ${target(link.to)} >>`,
      );
    }
    for (const extra of page.extra ?? []) {
      const id = next++;
      annots.push(id);
      set(id, extra);
    }
    // Contenu : le numéro de la page et le contour de chaque lien, pour s'y retrouver à l'écran.
    const boxes = (page.links ?? [])
      .map(
        ({ rect: [x1, y1, x2, y2] }) => `${num(x1)} ${num(y1)} ${num(x2 - x1)} ${num(y2 - y1)} re`,
      )
      .join('\n');
    // i18n-ignore : opérateurs PDF (« ET » ferme un bloc de texte), jamais affichés.
    const content = `BT /F1 20 Tf 36 ${num(height - 48)} Td ${text(`Page ${n}`)} Tj ET\n0.6 G\n${boxes}\nS`;
    set(pageObject(n) + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    set(
      pageObject(n),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(width)} ${num(height)}]` +
        (page.rotate ? ` /Rotate ${page.rotate}` : '') +
        ` /Resources << /Font << /F1 ${FONT} 0 R >> >> /Contents ${pageObject(n) + 1} 0 R` +
        (annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : '') +
        ' >>',
    );
  });

  // L'arbre des noms veut ses clés triées.
  const dests = Object.keys(names)
    .sort()
    .map((name) => `${text(name)} [${pageRef(names[name])} /Fit]`)
    .join(' ');
  set(
    1,
    `<< /Type /Catalog /Pages 2 0 R${dests ? ` /Names << /Dests << /Names [${dests}] >> >>` : ''} >>`,
  );
  set(
    2,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => pageRef(i + 1)).join(' ')}] >>`,
  );
  set(FONT, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const parts: string[] = ['%PDF-1.4\n'];
  let offset = parts[0].length;
  const offsets: number[] = [];
  for (let id = 1; id < next; id++) {
    const chunk = `${id} 0 obj\n${objects[id]}\nendobj\n`;
    offsets[id] = offset;
    offset += chunk.length;
    parts.push(chunk);
  }
  const xref =
    `xref\n0 ${next}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
      .join('');
  parts.push(`${xref}trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);

  // Texte en ASCII seulement : un octet par caractère, les décalages comptés sont ceux du fichier.
  const all = parts.join('');
  const bytes = new Uint8Array(all.length);
  for (let i = 0; i < all.length; i++) bytes[i] = all.charCodeAt(i);
  return bytes;
}

/**
 * Planificateur d'essai : `pageCount` pages, chacune avec `perPage` liens internes en grille (un
 * calendrier), vers des pages réparties dans tout le fichier, et un lien sortant en bas de la
 * première page. 500 pages × 200 liens : les 100 000 liens du critère de l'issue.
 */
export function plannerPdf(pageCount: number, perPage: number): Uint8Array {
  const columns = Math.max(1, Math.ceil(Math.sqrt(perPage * 0.7)));
  const rows = Math.ceil(perPage / columns);
  const left = 36;
  const top = A4.height - 72;
  const cellW = (A4.width - 2 * left) / columns;
  const cellH = (top - 72) / rows;
  const pages: TestPage[] = [];
  for (let p = 1; p <= pageCount; p++) {
    const links: TestLink[] = [];
    for (let k = 0; k < perPage; k++) {
      const x = left + (k % columns) * cellW;
      const y = top - (Math.floor(k / columns) + 1) * cellH;
      // Cible déterministe, répartie dans tout le fichier.
      const page = ((p * 31 + k * 17) % pageCount) + 1;
      links.push({ rect: [x + 1, y + 1, x + cellW - 1, y + cellH - 1], to: { page } });
    }
    if (p === 1)
      links.push({ rect: [36, 24, 236, 48], to: { url: 'https://example.org/planner' } });
    pages.push({ links });
  }
  return makePdf(pages);
}
