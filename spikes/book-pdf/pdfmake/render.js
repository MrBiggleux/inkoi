// Spike L1.4 : le livre de référence avec pdfmake (le moteur déjà utilisé par Inkoi), dans la
// WebView. pdfmake ne connaît ni les notes de bas de page, ni les chapitres sur page impaire, ni
// les en-têtes qui suivent le chapitre : tout passe par des passes successives, comme l'export
// PDF d'un document (L1.1). La césure vient de `hyphen` (motifs TeX français, traits d'union
// conditionnels que pdfmake sait couper).
import pdfMakeModule from '../../../node_modules/pdfmake/build/pdfmake.js';
import { hyphenateSync } from 'hyphen/fr';

const pdfMake = pdfMakeModule.default ?? pdfMakeModule;
const MM = 72 / 25.4;

/** Hauteur des notes d'une page, estimée d'après leur longueur (comme `notesHeight`). */
function notesHeight(texts, width, size) {
  if (!texts.length) return 0;
  const perLine = Math.max(20, Math.floor(width / (size * 0.5)));
  const lines = texts.reduce((n, t) => n + Math.ceil((t.length + 3) / perLine), 0);
  return 10 + lines * size * 1.3 + texts.length * 2;
}

export async function renderBook(book, fonts, { hyphenate = true, maxPasses = 5 } = {}) {
  const t0 = performance.now();
  pdfMake.addVirtualFileSystem(fonts);
  pdfMake.addFonts({
    Literata: {
      normal: 'Literata-Regular.ttf',
      bold: 'Literata-Bold.ttf',
      italics: 'Literata-Italic.ttf',
      bolditalics: 'Literata-BoldItalic.ttf',
    },
    Fraunces: {
      normal: 'Fraunces-Regular.ttf',
      bold: 'Fraunces-Bold.ttf',
      italics: 'Fraunces-Italic.ttf',
      bolditalics: 'Fraunces-BoldItalic.ttf',
    },
  });
  const l = book.layout;
  const width = l.format.width * MM;
  const height = l.format.height * MM;
  const size = l.fonts.size;
  const noteSize = size * 0.82;
  // pdfmake n'a pas de marges miroir (intérieure / extérieure) : on prend la moyenne.
  const side = ((l.margins.inner + l.margins.outer) / 2) * MM;
  const textWidth = width - 2 * side;
  const hy = hyphenate ? (s) => hyphenateSync(s) : (s) => s;

  // Notes numérotées (globalement pour les repérer, par chapitre pour l'affichage).
  const notes = []; // { key, n, chapter, text }
  const chapters = []; // { index, title }
  const runsOf = (inlines, chapter) =>
    inlines.map((inline) => {
      if (inline.note) {
        const n = notes.filter((x) => x.chapter === chapter).length + 1;
        const key = notes.length;
        notes.push({ key, n, chapter, text: inline.note.map((i) => i.text).join('') });
        return { text: String(n), sup: true, footnote: key };
      }
      return { text: hy(inline.text), italics: !!inline.italic, bold: !!inline.bold };
    });

  // Contenu indépendant des passes (la césure, le plus coûteux en JS, n'est faite qu'une fois).
  const body = [];
  for (const part of book.parts) {
    if (part.role === 'cover') {
      body.push({
        stack: [
          { text: book.title, font: 'Fraunces', bold: true, fontSize: 26, alignment: 'center' },
          { text: book.author, fontSize: 13, alignment: 'center', margin: [0, 12, 0, 0] },
        ],
        margin: [0, height / 3, 0, 0],
        pageBreak: 'after',
      });
    } else if (part.role === 'titlePage') {
      body.push({
        stack: [
          { text: book.author, fontSize: 14, alignment: 'center' },
          {
            text: book.title,
            font: 'Fraunces',
            bold: true,
            fontSize: 22,
            alignment: 'center',
            margin: [0, 24, 0, 4],
          },
          { text: book.subtitle, italics: true, alignment: 'center' },
        ],
        margin: [0, height / 4, 0, 0],
        pageBreak: 'after',
      });
    } else if (part.role === 'dedication') {
      body.push({
        text: part.blocks.flatMap((b) => runsOf(b.inlines, -1)),
        alignment: 'right',
        margin: [0, height / 3, 0, 0],
        pageBreak: 'after',
      });
    } else if (part.role === 'toc') {
      body.push({
        toc: {
          title: {
            text: part.title,
            font: 'Fraunces',
            bold: true,
            fontSize: 16,
            margin: [0, 0, 0, 12],
          },
        },
      });
    } else if (part.role === 'backCover') {
      body.push({ text: '', pageBreak: 'before', backCover: true });
      for (const b of part.blocks)
        body.push({ text: runsOf(b.inlines, -1), margin: [0, height / 3, 0, 0] });
    } else {
      const index = chapters.length;
      chapters.push({ index, title: part.title });
      body.push({
        text: part.title,
        font: 'Fraunces',
        bold: true,
        fontSize: size * 1.6,
        alignment: 'center',
        tocItem: true,
        tocMargin: [0, 2, 0, 2],
        chapter: index,
        pageBreak: 'before',
        margin: [0, height * 0.18, 0, 28],
      });
      // La page du chapitre se lit sur son premier paragraphe : `pageBreakBefore` ne voit ni les
      // nœuds à saut forcé (le titre), ni les propriétés autres que `id`.
      let first = true;
      for (const b of part.blocks) {
        if (b.type === 'paragraph' && first) {
          first = false;
          body.push({ text: runsOf(b.inlines, index), style: 'p', id: `ch-${index}` });
        } else if (b.type === 'heading')
          body.push({
            text: b.text,
            font: 'Fraunces',
            bold: true,
            fontSize: size * 1.1,
            margin: [0, 12, 0, 6],
          });
        else body.push({ text: runsOf(b.inlines, index), style: 'p' });
      }
    }
  }
  const tBody = performance.now();

  let layout = {
    notePages: new Map(),
    chapterPages: new Map(),
    blanks: new Set(),
    reserve: notesHeight(
      notes.slice(0, 1).map((n) => n.text),
      textWidth,
      noteSize,
    ),
  };
  let buffer = null;
  let passes = 0;
  let pageCount = 0;
  const passTimes = [];
  for (; passes < maxPasses;) {
    passes++;
    const tp = performance.now();
    const seenNotes = new Map();
    const seenChapters = new Map();
    const content = [];
    // pdfmake annote les nœuds (`pageBreakCalculated`) : une copie par passe, sinon les passes
    // suivantes ne voient plus les appels de note.
    for (const node of structuredClone(body)) {
      if (node.chapter !== undefined && layout.blanks.has(node.chapter))
        content.push({ text: ' ', pageBreak: 'before' });
      content.push(node);
    }
    const byPage = new Map();
    for (const [key, page] of layout.notePages)
      byPage.set(page, [...(byPage.get(page) ?? []), notes[key]]);
    const starts = [...layout.chapterPages.entries()].sort((a, b) => a[1] - b[1]);
    const definition = {
      pageSize: { width, height },
      pageMargins: [side, l.margins.top * MM, side, l.margins.bottom * MM + layout.reserve],
      info: { title: book.title, author: book.author },
      defaultStyle: { font: 'Literata', fontSize: size, lineHeight: l.fonts.lineHeight * 0.85 },
      styles: { p: { alignment: 'justify', leadingIndent: 14 } },
      content,
      header: (page) => {
        if (!l.runningHeads || !starts.length || page < starts[0][1]) return null;
        if (starts.some(([, p]) => p === page)) return null;
        const current = [...starts].reverse().find(([, p]) => p <= page);
        const label = page % 2 === 0 ? book.title : chapters[current[0]].title;
        return {
          text: label,
          italics: true,
          fontSize: size * 0.8,
          alignment: page % 2 === 0 ? 'left' : 'right',
          margin: [side, l.margins.top * MM * 0.45, side, 0],
        };
      },
      footer: (page) => {
        const here = byPage.get(page) ?? [];
        return {
          margin: [side, 4, side, 0],
          stack: [
            ...(here.length
              ? [
                  {
                    canvas: [
                      { type: 'line', x1: 0, y1: 0, x2: textWidth * 0.3, y2: 0, lineWidth: 0.4 },
                    ],
                    margin: [0, 0, 0, 3],
                  },
                  ...here.map((n) => ({
                    text: [{ text: `${n.n} `, sup: true }, n.text],
                    fontSize: noteSize,
                    margin: [0, 0, 0, 2],
                  })),
                ]
              : []),
            ...(l.pageNumbers && page > 2
              ? [
                  {
                    text: String(page),
                    alignment: 'center',
                    fontSize: size * 0.85,
                    margin: [0, 4, 0, 0],
                  },
                ]
              : []),
          ],
        };
      },
      pageBreakBefore: (node) => {
        const page = node.pageNumbers?.[0];
        const chapter = /^ch-(\d+)$/.exec(node.id ?? '')?.[1];
        if (chapter && page && !seenChapters.has(Number(chapter)))
          seenChapters.set(Number(chapter), page);
        if (Array.isArray(node.text))
          for (const run of node.text)
            if (typeof run?.footnote === 'number' && page && !seenNotes.has(run.footnote))
              seenNotes.set(run.footnote, page);
        return false;
      },
    };
    const doc = pdfMake.createPdf(definition);
    buffer = await doc.getBuffer();
    pageCount = (new TextDecoder('latin1').decode(buffer).match(/\/Type \/Page\b/g) ?? []).length;
    passTimes.push(Math.round(performance.now() - tp));
    // Place des notes : la plus grande d'une page, la même partout (les marges sont fixes).
    const pages = new Map();
    for (const [key, page] of seenNotes)
      pages.set(page, [...(pages.get(page) ?? []), notes[key].text]);
    const reserve = Math.max(
      layout.reserve,
      ...[...pages.values()].map((t) => notesHeight(t, textWidth, noteSize)),
    );
    // Chapitres sur page impaire : une page blanche avant ceux qui tombent sur une page paire.
    const blanks = new Set(layout.blanks);
    if (l.chaptersOnRecto)
      for (const [chapter, page] of seenChapters)
        if (page % 2 === 0) {
          if (blanks.has(chapter)) blanks.delete(chapter);
          else blanks.add(chapter);
        }
    const stable =
      reserve === layout.reserve &&
      blanks.size === layout.blanks.size &&
      [...blanks].every((b) => layout.blanks.has(b)) &&
      notes.every((n) => seenNotes.get(n.key) === layout.notePages.get(n.key));
    layout = { notePages: seenNotes, chapterPages: seenChapters, blanks, reserve };
    if (stable) break;
  }
  return {
    pages: pageCount,
    passes,
    passTimes,
    hyphenationMs: Math.round(tBody - t0),
    totalMs: Math.round(performance.now() - t0),
    reservePt: Math.round(layout.reserve),
    bytes: buffer.length,
    pdfBase64: btoa(Array.from(buffer, (b) => String.fromCharCode(b)).join('')),
  };
}

globalThis.renderBook = renderBook;
