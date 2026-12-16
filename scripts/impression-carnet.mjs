// Banc d'essai de l'impression d'un carnet à fond PDF (#669), dans un vrai navigateur, sur des PDF
// FABRIQUÉS ici (pdf-lib) : aucun planificateur du commerce.
//
//   npm run dev        (dans un autre terminal : l'interface avec le moteur de démonstration)
//   node scripts/impression-carnet.mjs <dossier> [--url http://localhost:5173] [--navigateur chromium|webkit]
//                                      [--pages 100,200] [--passes 3] [--sans-lisibilite] [--sans-mesures]
//
// Trois essais, dont les résultats vont dans `<dossier>/resultats.json` :
//
// 1. **Superposition** : un carnet de sept pages (A4, paysage, A5, page de PDF tournée par `Rotate`,
//    page rognée par `CropBox`, PDF en paysage sur une page A4, page sans PDF), avec de l'encre,
//    une image et une décoration. Son impression (le HTML de `printableHtml`, imprimé par
//    `page.pdf` de Chromium) et son export PDF (`exportPage`) sont rendus par pdf.js à la même
//    échelle ; les repères de couleur des quatre coins de chaque page PDF, le trait d'encre orange,
//    l'image et la décoration sont retrouvés dans les deux, et leur écart donné en millimètres.
//    Un second carnet, dont le PDF manque, vérifie que l'impression se fait et le dit.
// 2. **Lisibilité** : une page de texte de 6, 7 et 8 points rendue comme pour l'impression, à
//    plusieurs définitions et qualités JPEG, agrandie à 600 ppp comme le ferait l'imprimante, puis
//    lue par `tesseract` (s'il est installé) ; la référence est le PDF vectoriel rendu à 600 ppp.
// 3. **Mesures** : `printPage` (fenêtre d'impression remplacée par un relevé) sur des carnets de
//    100 et 200 pages, chacune sur une page d'un planificateur fabriqué : durée, poids du HTML,
//    mémoire résidente des processus du navigateur (maximum, relevé toutes les 50 ms).
//
// Les PDF et les rendus de travail restent dans `<dossier>`, hors du dépôt.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

// Playwright n'est pas une dépendance du projet : celui de la machine (`NODE_PATH`).
const { chromium, webkit } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const out = args[0];
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i > 0 ? args[i + 1] : fallback;
};
if (!out || out.startsWith('--'))
  throw new Error(
    'usage : node scripts/impression-carnet.mjs <dossier> [--url …] [--pages 100,200]',
  );
const URL_APP = option('url', 'http://localhost:5173');
const ENGINE = option('navigateur', 'chromium');
const SIZES = option('pages', '100,200').split(',').map(Number);
const PASSES = Number(option('passes', '3'));
mkdirSync(out, { recursive: true });

const A4 = [595.28, 841.89];
const A4L = [841.89, 595.28];
const A5 = [419.53, 595.28];

/* ── PDF fabriqués ─────────────────────────────────────────────────── */

/** Repères des coins (couleurs pures, 14 points) d'une zone, en coordonnées non tournées. */
const CORNERS = [
  ['haut-gauche', rgb(1, 0, 0)],
  ['haut-droit', rgb(0, 0.8, 0)],
  ['bas-gauche', rgb(0, 0, 1)],
  ['bas-droit', rgb(1, 0, 1)],
];
function corners(page, { x, y, width, height }) {
  const s = 14;
  const at = {
    'haut-gauche': [x + 6, y + height - 6 - s],
    'haut-droit': [x + width - 6 - s, y + height - 6 - s],
    'bas-gauche': [x + 6, y + 6],
    'bas-droit': [x + width - 6 - s, y + 6],
  };
  for (const [name, color] of CORNERS)
    page.drawRectangle({ x: at[name][0], y: at[name][1], width: s, height: s, color });
}

const WORDS =
  'lundi mardi mercredi jeudi vendredi samedi dimanche rendez-vous courses budget objectif sport lecture appel dossier projet facture voyage atelier jardin famille cours repas idée note'.split(
    ' ',
  );
/** Générateur déterministe (Mulberry32) : les mêmes PDF à chaque fois. */
function random(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function lineOfWords(rand, count) {
  const words = [];
  for (let i = 0; i < count; i++)
    words.push(
      rand() < 0.25
        ? `${String(Math.floor(rand() * 24)).padStart(2, '0')}:${rand() < 0.5 ? '00' : '30'}`
        : WORDS[Math.floor(rand() * WORDS.length)],
    );
  return words.join(' ');
}

/**
 * Lignes de petit texte (6, 7 et 8 points, ou `sizes`) : ce que l'impression doit garder lisible.
 * Rend le texte de chaque taille et sa bande, en points depuis le haut de la page.
 */
function smallText(page, font, x, top, rand, lines = 3, sizes = [6, 7, 8]) {
  const height = page.getHeight();
  let y = top;
  const truth = {};
  const bands = {};
  for (const size of sizes) {
    truth[size] = [];
    const start = height - y - size * 1.2;
    for (let i = 0; i < lines; i++) {
      const text = lineOfWords(rand, 8);
      page.drawText(text, { x, y, size, font, color: rgb(0.1, 0.1, 0.12) });
      truth[size].push(text);
      y -= size * 1.6;
    }
    bands[size] = [start - 2, height - y - size * 0.3];
    y -= 8;
  }
  return { truth, bands };
}

/** Quadrillage léger de planificateur, pour un fond réaliste. */
function planner(page, font, rand, { x, y, width, height }, label) {
  page.drawText(label, { x: x + 30, y: y + height - 40, size: 16, font });
  const cols = 7;
  const rows = 6;
  const cw = (width - 60) / cols;
  const rh = (height - 140) / rows;
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      const bx = x + 30 + c * cw;
      const by = y + 40 + r * rh;
      page.drawRectangle({
        x: bx,
        y: by,
        width: cw,
        height: rh,
        borderColor: rgb(0.6, 0.6, 0.65),
        borderWidth: 0.5,
      });
      page.drawText(String(r * cols + c + 1), { x: bx + 3, y: by + rh - 9, size: 7, font });
      page.drawText(lineOfWords(rand, 2), { x: bx + 3, y: by + rh - 18, size: 6, font });
    }
}

async function testPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const rand = random(669);
  const page = (size, label, draw) => {
    const p = doc.addPage(size);
    const [width, height] = size;
    draw?.(p);
    planner(p, font, rand, { x: 0, y: 0, width, height }, label);
    smallText(p, font, 36, height - 70, rand, 1);
    corners(p, { x: 0, y: 0, width, height });
    return p;
  };
  page(A4, 'A4 portrait');
  page(A4L, 'A4 paysage');
  page(A5, 'A5');
  // Page tournée : un A4 en portrait, affiché en paysage (Rotate 90, sens horaire).
  page(A4, 'A4 tourné de 90°').setRotation(degrees(90));
  // Page rognée : seule la zone 420 × 560 à (60, 120) est affichée ; des repères orange hors de
  // cette zone ne doivent paraître nulle part.
  const cropped = doc.addPage(A4);
  for (const [x, y] of [
    [4, 4],
    [A4[0] - 22, 4],
    [4, A4[1] - 22],
    [A4[0] - 22, A4[1] - 22],
  ])
    cropped.drawRectangle({ x, y, width: 18, height: 18, color: rgb(1, 0.55, 0) });
  planner(cropped, font, rand, { x: 60, y: 120, width: 420, height: 560 }, 'Page rognée');
  corners(cropped, { x: 60, y: 120, width: 420, height: 560 });
  cropped.setCropBox(60, 120, 420, 560);
  return doc.save();
}

async function legibilityPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const rand = random(8);
  const p = doc.addPage(A4);
  const { truth, bands } = smallText(p, font, 40, A4[1] - 60, rand, 10, [4, 5, 6, 7, 8]);
  return { bytes: await doc.save(), truth, bands };
}

async function plannerPdf(pages) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const rand = random(pages);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage(A4);
    planner(p, font, rand, { x: 0, y: 0, width: A4[0], height: A4[1] }, `Semaine ${i + 1}`);
    smallText(p, font, 36, A4[1] - 70, rand, 1);
  }
  return doc.save();
}

/** PNG uni de 8 × 8 pixels (RVB), pour l'image posée sur une page. */
function solidPng([r, g, b]) {
  const be32 = (n) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    return Buffer.concat([be32(data.length), body, be32(crc32(body))]);
  };
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([r, g, b]).flat())]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([be32(8), be32(8), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(Buffer.concat(Array(8).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ── Navigateur ─────────────────────────────────────────────────────── */

const engine = ENGINE === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const app = await context.newPage();
await app.goto(URL_APP);
await app.waitForLoadState('networkidle');

// Aides installées dans la page : enregistrer une pièce jointe, fabriquer une page de carnet.
await app.evaluate(() => {
  window.__essai = {
    async save(base64, name) {
      const { backend } = await import('/src/lib/backend/index.ts');
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const type = name.endsWith('.png') ? 'image/png' : 'application/pdf';
      return backend.saveAttachment(new Blob([bytes], { type }), name);
    },
    page(content, title = 'Essai') {
      const now = new Date().toISOString();
      return {
        id: `essai-${Math.random()}`,
        parentId: null,
        title,
        icon: null,
        kind: 'notebook',
        content,
        position: 0,
        createdAt: now,
        updatedAt: now,
      };
    },
  };
});
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const save = (bytes, name) =>
  app.evaluate(([d, n]) => window.__essai.save(d, n), [b64(bytes), name]);

const results = { navigateur: `${ENGINE} ${browser.version()}`, date: new Date().toISOString() };

/** Somme de la mémoire résidente (Ko) des processus du navigateur. */
function browserRss() {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number));
  // Le navigateur est lancé par ce script : ses processus descendent de celui-ci, qui est exclu.
  const root = process.pid;
  const children = new Map();
  for (const [pid, ppid] of rows) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  const rss = new Map(rows.map(([pid, , kb]) => [pid, kb]));
  let total = -(rss.get(root) ?? 0);
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop();
    total += rss.get(pid) ?? 0;
    stack.push(...(children.get(pid) ?? []));
  }
  return total;
}

/* ── 1. Superposition ─────────────────────────────────────────────── */

const LANDSCAPE = { width: A4L[0], height: A4L[1] };
const A5_SIZE = { width: A5[0], height: A5[1] };
/**
 * Le carnet de l'essai : `ref` est le PDF fabriqué, `photo` une image cyan ; une page sans PDF à
 * la fin.
 */
const testNotebook = (ref, photo) => {
  const ink = (id, x, y) => ({
    id,
    tool: 'pen',
    color: '#ff8800',
    size: 8,
    points: Array.from({ length: 6 }, (_, i) => ({ x: x + i * 30, y, p: 0.6 })),
  });
  const pdf = (page, [width, height]) => ({ ref, page, width, height });
  return {
    paper: 'lined',
    paperColor: 'white',
    pages: [
      {
        id: 'a4',
        pdf: pdf(1, A4),
        strokes: [ink('s1', 400, 700)],
        images: [{ id: 'i1', ref: photo, x: 300, y: 1100, width: 120, ratio: 1, rotate: 0 }],
        decorations: [
          {
            id: 'd1',
            type: 'sticker',
            ref: 'star',
            tone: 'accent',
            x: 750,
            y: 300,
            size: 120,
            rotate: 0,
          },
        ],
      },
      { id: 'paysage', size: LANDSCAPE, pdf: pdf(2, A4L), strokes: [ink('s2', 400, 350)] },
      { id: 'a5', size: A5_SIZE, pdf: pdf(3, A5), strokes: [ink('s3', 400, 700)] },
      { id: 'tournee', size: LANDSCAPE, pdf: pdf(4, A4L), strokes: [ink('s4', 400, 350)] },
      { id: 'rognee', pdf: pdf(5, [420, 560]), strokes: [ink('s5', 400, 700)] },
      { id: 'paysage-sur-a4', pdf: pdf(2, A4L), strokes: [ink('s6', 400, 1000)] },
      { id: 'sans-pdf', strokes: [ink('s7', 400, 700)] },
    ],
  };
};

/** Repères cherchés dans un rendu : couleur pure, tolérance large (JPEG, anticrénelage). */
const MARKS = {
  'haut-gauche': [255, 0, 0],
  'haut-droit': [0, 204, 0],
  'bas-gauche': [0, 0, 255],
  'bas-droit': [255, 0, 255],
  encre: [255, 136, 0],
  image: [0, 200, 200],
};

/**
 * Rend chaque page d'un PDF (octets en base64) par pdf.js, à `unit` pixels par unité de page, la
 * page du carnet placée comme elle l'est sur sa feuille ; rend le centre de chaque repère, en
 * unités de page, et une empreinte de la page (niveaux de gris réduits) pour l'écart global.
 */
async function measure(base64, layout) {
  return app.evaluate(
    async ([data, layout, marks]) => {
      const lib = await import('/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
      lib.GlobalWorkerOptions.workerSrc = (
        await import('/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
      ).default;
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const doc = await lib.getDocument({ data: bytes }).promise;
      const pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const { sheet, box } = layout[n - 1];
        // `box` : place de la page du carnet sur la feuille, en points ; 4 px par unité de page.
        const pxPerUnit = 2;
        const scale = (pxPerUnit * 1000) / box.width;
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        await page.render({ canvas, viewport }).promise;
        const ox = box.x * scale;
        const oy = box.y * scale;
        const w = Math.round(box.width * scale);
        const h = Math.round(box.height * scale);
        const { data: px } = ctx.getImageData(Math.round(ox), Math.round(oy), w, h);
        const found = {};
        for (const [name, [r, g, b]] of Object.entries(marks)) {
          let sx = 0;
          let sy = 0;
          let count = 0;
          for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              if (
                Math.abs(px[i] - r) < 40 &&
                Math.abs(px[i + 1] - g) < 40 &&
                Math.abs(px[i + 2] - b) < 40
              ) {
                sx += x;
                sy += y;
                count++;
              }
            }
          if (count > 20)
            found[name] = { x: sx / count / pxPerUnit, y: sy / count / pxPerUnit, count };
        }
        // Empreinte : moyenne des gris par carré de 10 unités.
        const cell = 10 * pxPerUnit;
        const grid = [];
        for (let y = 0; y + cell <= h; y += cell)
          for (let x = 0; x + cell <= w; x += cell) {
            let sum = 0;
            for (let yy = y; yy < y + cell; yy += 2)
              for (let xx = x; xx < x + cell; xx += 2) {
                const i = (yy * w + xx) * 4;
                sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
              }
            grid.push(sum / ((cell / 2) * (cell / 2)));
          }
        pages.push({ sheet: [viewport.width / scale, viewport.height / scale], found, grid });
        canvas.width = 0;
        page.cleanup();
      }
      await doc.loadingTask.destroy();
      return pages;
    },
    [base64, layout, MARKS],
  );
}

/** Place de chaque page du carnet sur sa feuille imprimée (A4, paysage pour une page large). */
function printLayout(sizes) {
  return sizes.map(({ width, height }) => {
    const landscape = width > height;
    const sheet = landscape ? A4L : A4;
    const unitsHigh = (1000 * height) / width;
    const k = Math.min(sheet[0] / 1000, sheet[1] / unitsHigh);
    const w = 1000 * k;
    const h = unitsHigh * k;
    return { sheet, box: { x: (sheet[0] - w) / 2, y: (sheet[1] - h) / 2, width: w, height: h } };
  });
}
const exportLayout = (sizes) =>
  sizes.map(({ width, height }) => ({
    sheet: [width, height],
    box: { x: 0, y: 0, width, height },
  }));

async function overlay() {
  const ref = await save(await testPdf(), 'essai-fabrique.pdf');
  const photo = await save(solidPng([0, 200, 200]), 'photo-cyan.png');
  writeFileSync(join(out, 'essai-fabrique.pdf'), await testPdf());
  const sizes = [
    { width: A4[0], height: A4[1] },
    LANDSCAPE,
    A5_SIZE,
    LANDSCAPE,
    { width: A4[0], height: A4[1] },
    { width: A4[0], height: A4[1] },
    { width: A4[0], height: A4[1] },
  ];
  const made = await app.evaluate(
    async (content) => {
      const page = window.__essai.page(content);
      const { exportPage } = await import('/src/features/export/index.ts');
      const { printableHtml } = await import('/src/features/export/print.ts');
      const exported = await exportPage(page, 'pdf');
      const bytes = new Uint8Array(await exported.data.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const printable = await printableHtml(page);
      window.__printable = printable;
      return {
        pdf: btoa(binary),
        html: printable.html,
        missingPdfPages: printable.missingPdfPages,
        exportMissing: exported.missingPdfPages,
      };
    },
    testNotebook(ref, photo),
  );
  writeFileSync(join(out, 'export.pdf'), Buffer.from(made.pdf, 'base64'));
  writeFileSync(join(out, 'impression.html'), made.html);

  let printed = null;
  if (ENGINE === 'chromium') {
    // Même origine que l'application : les adresses `blob:` des pages rendues s'y lisent.
    const sheet = await context.newPage();
    const blank = `${URL_APP}/__impression-essai.html`;
    await sheet.route(blank, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>essai</title>' }),
    );
    await sheet.goto(blank);
    await sheet.setContent(made.html, { waitUntil: 'load' });
    const pdf = await sheet.pdf({ preferCSSPageSize: true, printBackground: true });
    writeFileSync(join(out, 'impression.pdf'), pdf);
    printed = pdf.toString('base64');
    await sheet.close();
  }
  const exported = await measure(made.pdf, exportLayout(sizes));
  const result = {
    pagesEcartMax: [],
    fondsManquants: { impression: made.missingPdfPages, export: made.exportMissing },
  };
  if (printed) {
    const print = await measure(printed, printLayout(sizes));
    result.feuilles = print.map((p) => p.sheet.map((v) => Math.round(v * 100) / 100));
    for (const [i, size] of sizes.entries()) {
      const mmPerUnit = (size.width / 1000) * (25.4 / 72);
      const a = print[i].found;
      const b = exported[i].found;
      const marks = {};
      let worst = 0;
      for (const name of Object.keys(MARKS)) {
        if (!a[name] && !b[name]) continue;
        if (!a[name] || !b[name]) {
          marks[name] = a[name] ? 'absent de l’export' : 'absent de l’impression';
          worst = Infinity;
          continue;
        }
        const d = Math.hypot(a[name].x - b[name].x, a[name].y - b[name].y) * mmPerUnit;
        marks[name] = Math.round(d * 100) / 100;
        worst = Math.max(worst, d);
      }
      // Écart global : moyenne des écarts de gris par carré de 10 unités (0 à 255).
      const n = Math.min(print[i].grid.length, exported[i].grid.length);
      let diff = 0;
      for (let k = 0; k < n; k++) diff += Math.abs(print[i].grid[k] - exported[i].grid[k]);
      result.pagesEcartMax.push({
        page: i + 1,
        reperes: marks,
        ecartMaxMm: Math.round(worst * 100) / 100,
        grisMoyen: Math.round((diff / n) * 100) / 100,
      });
    }
  }
  // Un PDF absent : l'impression se fait, et le dit.
  const missing = await app.evaluate(async () => {
    const { printableHtml } = await import('/src/features/export/print.ts');
    const content = {
      pages: [
        { id: 'perdu', pdf: { ref: 'absent.pdf', page: 1, width: 595.28, height: 841.89 } },
        { id: 'perdu-2', pdf: { ref: 'absent.pdf', page: 2, width: 595.28, height: 841.89 } },
        { id: 'vide' },
      ],
    };
    const printable = await printableHtml(window.__essai.page(content));
    printable.release();
    return {
      missingPdfPages: printable.missingPdfPages,
      pages: printable.html.split('<svg').length - 1,
    };
  });
  result.pdfAbsent = missing;
  return result;
}

/* ── 2. Lisibilité ─────────────────────────────────────────────────── */

const levenshtein = (a, b) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
};

async function legibility() {
  if (spawnSync('tesseract', ['--version']).status !== 0) return 'tesseract absent : non mesurée';
  const { bytes, truth, bands } = await legibilityPdf();
  const ref = await save(bytes, 'lisibilite.pdf');
  const rows = [];
  const cases = [
    ['vectoriel', 0, 0],
    ['150 ppp, JPEG 0,85', 150, 0.85],
    ['150 ppp, JPEG 0,9', 150, 0.9],
    ['200 ppp, JPEG 0,9', 200, 0.9],
    ['300 ppp, JPEG 0,85', 300, 0.85],
    ['300 ppp, JPEG 0,9', 300, 0.9],
  ];
  for (const [label, dpi, quality] of cases) {
    const png = await app.evaluate(
      async ([ref, dpi, quality]) => {
        const { pdfPagePrintBlob, pdfDocument } = await import('/src/features/ink/pdfDocument.ts');
        const bg = { ref, page: 1, width: 595.28, height: 841.89 };
        const target = Math.round((595.28 / 72) * 600);
        const canvas = document.createElement('canvas');
        canvas.width = target;
        canvas.height = Math.round((target * 841.89) / 595.28);
        const ctx = canvas.getContext('2d');
        let bytes = 0;
        // Référence : le PDF vectoriel rendu directement à 600 ppp.
        const page = await (await pdfDocument(ref)).getPage(1);
        const viewport = page.getViewport({ scale: target / 595.28 });
        await page.render({ canvas, viewport }).promise;
        const vector = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let gap = 0;
        if (dpi) {
          const blob = await pdfPagePrintBlob(bg, Math.round((595.28 / 72) * dpi), quality);
          bytes = blob.size;
          const img = await createImageBitmap(blob);
          // Agrandie à 600 ppp, comme le pilote de l'imprimante.
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          img.close();
          // Écart moyen au rendu vectoriel, en niveaux de gris, sur les pixels d'encre (l'un
          // ou l'autre sous 224) : le flou et les artefacts du JPEG s'y lisent.
          const raster = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let sum = 0;
          let n = 0;
          for (let i = 0; i < raster.length; i += 4) {
            const a = (vector[i] + vector[i + 1] + vector[i + 2]) / 3;
            const b = (raster[i] + raster[i + 1] + raster[i + 2]) / 3;
            if (a < 224 || b < 224) {
              sum += Math.abs(a - b);
              n++;
            }
          }
          gap = sum / n;
        }
        const url = canvas.toDataURL('image/png');
        canvas.width = 0;
        return { url: url.slice(url.indexOf(',') + 1), bytes, gap };
      },
      [ref, dpi, quality],
    );
    const file = join(out, `lisibilite-${dpi || 'vectoriel'}-${quality}.png`);
    writeFileSync(file, Buffer.from(png.url, 'base64'));
    const row = {
      cas: label,
      jpegKo: Math.round(png.bytes / 1024),
      ecartGris: Math.round(png.gap * 10) / 10,
    };
    for (const size of [4, 5, 6, 7, 8]) {
      const [top, bottom] = bands[size].map((v) => Math.round((v / 72) * 600));
      const crop = join(out, `lisibilite-${dpi || 'vectoriel'}-${quality}-${size}.png`);
      // Découpe de la bande par le navigateur (aucun outil d'image requis).
      const cropped = await app.evaluate(
        async ([data, top, bottom]) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = bottom - top;
          c.getContext('2d').drawImage(img, 0, -top);
          const url = c.toDataURL('image/png');
          return url.slice(url.indexOf(',') + 1);
        },
        [png.url, top, bottom],
      );
      writeFileSync(crop, Buffer.from(cropped, 'base64'));
      const read = spawnSync('tesseract', [crop, '-', '--dpi', '600', '--psm', '6', '-l', 'eng'], {
        encoding: 'utf8',
      }).stdout;
      const expected = truth[size].join('\n');
      const got = read.trim().split('\n').filter(Boolean).join('\n');
      row[`${size} pt`] =
        Math.round((1 - levenshtein(got, expected) / expected.length) * 1000) / 10;
    }
    rows.push(row);
  }
  return rows;
}

/* ── 3. Durée et mémoire ──────────────────────────────────────────── */

async function timings() {
  const rows = [];
  for (const count of SIZES) {
    const ref = await save(await plannerPdf(count), `planificateur-${count}.pdf`);
    for (const [pass, withPdf] of [
      ...Array.from({ length: PASSES }, (_, i) => [i + 1, true]),
      // Témoin : le même carnet sans fond PDF (ce que l'impression faisait avant #669).
      ['témoin', false],
    ]) {
      let peak = 0;
      const base = browserRss();
      const timer = setInterval(() => (peak = Math.max(peak, browserRss())), 50);
      const run = await app.evaluate(
        async ([ref, count, withPdf]) => {
          const pages = Array.from({ length: count }, (_, i) => ({
            id: `p${i}`,
            ...(withPdf ? { pdf: { ref, page: i + 1, width: 595.28, height: 841.89 } } : {}),
            strokes: Array.from({ length: 20 }, (_, s) => ({
              id: `s${i}-${s}`,
              tool: 'pen',
              color: '#23324d',
              size: 3,
              points: Array.from({ length: 20 }, (_, k) => ({
                x: 100 + k * 30,
                y: 100 + s * 60 + (k % 3) * 4,
                p: 0.5,
              })),
            })),
          }));
          const page = window.__essai.page({ pages });
          const { printPage } = await import('/src/features/export/print.ts');
          // La fenêtre d'impression est remplacée par un relevé : le moment où elle s'ouvrirait.
          let opened = 0;
          let loaded = 0;
          let html = 0;
          let images = 0;
          const watch = new MutationObserver((records) => {
            for (const r of records)
              for (const node of r.addedNodes)
                if (node instanceof HTMLIFrameElement)
                  node.addEventListener('load', () => {
                    loaded = performance.now();
                    const win = node.contentWindow;
                    win.print = () => {
                      opened = performance.now();
                      html = node.srcdoc.length;
                      images = win.document.querySelectorAll('image').length;
                    };
                  });
          });
          watch.observe(document.body, { childList: true });
          const start = performance.now();
          let rendered = 0;
          const report = await printPage(page, {
            onProgress: (done, total) => {
              if (done === total) rendered = performance.now();
            },
          });
          watch.disconnect();
          return {
            rendu: rendered ? Math.round(rendered - start) : 0,
            chargement: Math.round(loaded - start),
            ouverture: Math.round(opened - start),
            html,
            images,
            missingPdfPages: report.missingPdfPages,
          };
        },
        [ref, count, withPdf],
      );
      clearInterval(timer);
      rows.push({
        pages: count,
        passe: pass,
        ...run,
        memoireDepartMo: Math.round(base / 1024),
        memoireMaxMo: Math.round(peak / 1024),
      });
      console.log(rows.at(-1));
    }
    // Poids des pages rendues (JPEG), gardées en `Blob` le temps de l'impression.
    const weight = await app.evaluate(
      async ([ref, count]) => {
        const { notebookPdfPrintImages } = await import('/src/features/export/printPdfPages.ts');
        const pages = Array.from({ length: count }, (_, i) => ({
          id: `p${i}`,
          pdf: { ref, page: i + 1, width: 595.28, height: 841.89 },
        }));
        const result = await notebookPdfPrintImages({ pages });
        let total = 0;
        for (const url of result.images.values()) total += (await (await fetch(url)).blob()).size;
        result.release();
        return total;
      },
      [ref, count],
    );
    rows.push({ pages: count, passe: 'poids des images', octets: weight });
    console.log(rows.at(-1));
  }
  return rows;
}

try {
  results.superposition = await overlay();
  console.log(JSON.stringify(results.superposition, null, 1));
  // Au-delà d'un demi-millimètre (ou un repère manquant), l'impression n'est plus à sa place.
  const off = results.superposition.pagesEcartMax.filter((p) => !(p.ecartMaxMm <= 0.5));
  if (off.length) {
    console.error(`Fond PDF hors de sa place : pages ${off.map((p) => p.page).join(', ')}`);
    process.exitCode = 1;
  }
  if (!args.includes('--sans-lisibilite')) {
    results.lisibilite = await legibility();
    console.table(results.lisibilite);
  }
  if (!args.includes('--sans-mesures')) results.mesures = await timings();
} finally {
  writeFileSync(join(out, 'resultats.json'), JSON.stringify(results, null, 1));
  await browser.close();
}
