// Spike L1.4 : livre de référence d'environ 300 pages A5, commun aux trois prototypes.
// Modèle neutre (celui que L1.5 construira en Rust) : parties avec rôle, blocs, notes rattachées
// à leur appel. Texte français déterministe (graine fixe) avec des mots longs, pour la césure.
// Usage : node gen-book.mjs [mots par chapitre] > out/book.json
import { writeFileSync, mkdirSync } from 'node:fs';

const WORDS = (
  'le la les un une des du de et à au aux en dans sur sous pour par avec sans entre vers chez ' +
  'qui que dont où mais ou donc or ni car il elle ils elles on nous vous son sa ses leur leurs ' +
  'maison phare brume mer rivage lumière gardien nuit matin hiver navire tempête silence village ' +
  'mémoire lettre carnet souvenir horizon falaise vague vent sel marée écume regard voix chemin ' +
  'regardait marchait attendait écrivait pensait racontait découvrait entendait comprenait ' +
  'lentement doucement soudain toujours jamais encore presque longtemps autrefois aujourd’hui ' +
  'extraordinairement incompréhensible particulièrement constitutionnellement anticonformiste ' +
  'reconnaissance émerveillement enchevêtrement renouvellement accomplissement ' +
  'grand petit vieux nouvelle sombre clair profond lointain fragile immense silencieux étrange ' +
  'cœur œuvre sœur nœud être était avait fut sera serait pouvait devait voulait savait'
).split(' ');

let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = (a) => a[Math.floor(rnd() * a.length)];

function sentence() {
  const n = 8 + Math.floor(rnd() * 18);
  const w = Array.from({ length: n }, () => pick(WORDS));
  w[0] = w[0][0].toUpperCase() + w[0].slice(1);
  if (n > 14) w[Math.floor(n / 2)] += ',';
  return w.join(' ') + pick(['.', '.', '.', ' ?', ' !', '…']);
}

let notes = 0;
function paragraph() {
  const inlines = [];
  const n = 3 + Math.floor(rnd() * 5);
  for (let i = 0; i < n; i++) {
    const s = sentence();
    if (rnd() < 0.08) inlines.push({ text: s + ' ', italic: true });
    else inlines.push({ text: s + ' ' });
    if (rnd() < 0.1) {
      notes++;
      inlines.push({ note: [{ text: sentence() + ' ' + (rnd() < 0.4 ? sentence() : '') }] });
    }
  }
  return { type: 'paragraph', inlines };
}

const perChapter = Number(process.argv[2] ?? 3500);
const parts = [
  { role: 'cover', title: 'Le Phare des brumes', blocks: [] },
  { role: 'titlePage', title: 'Le Phare des brumes', blocks: [] },
  {
    role: 'dedication',
    title: 'Dédicace',
    blocks: [
      { type: 'paragraph', inlines: [{ text: 'À ceux qui gardent les lumières.', italic: true }] },
    ],
  },
  { role: 'toc', title: 'Table des matières', blocks: [] },
];
let words = 0;
for (let c = 1; c <= 24; c++) {
  const blocks = [];
  let w = 0;
  let section = 1;
  while (w < perChapter) {
    if (w > 0 && w / perChapter > section / 3) {
      blocks.push({
        type: 'heading',
        level: 2,
        text: `${['I', 'II', 'III'][section - 1]}. ${sentence()
          .slice(0, 40)
          .replace(/[ ,.?!…]+$/, '')}`,
      });
      section++;
    }
    const p = paragraph();
    blocks.push(p);
    w += p.inlines.reduce((n, i) => n + (i.text ? i.text.split(' ').length : 0), 0);
  }
  words += w;
  parts.push({
    role: 'chapter',
    title: `Chapitre ${c} — ${sentence()
      .split(' ')
      .slice(0, 4)
      .join(' ')
      .replace(/[,.?!…]$/, '')}`,
    blocks,
  });
}
parts.push({ role: 'backCover', title: 'Quatrième de couverture', blocks: [paragraph()] });

const book = {
  title: 'Le Phare des brumes',
  subtitle: 'Roman',
  author: 'Camille Martin',
  lang: 'fr',
  layout: {
    format: { width: 148, height: 210 },
    margins: { inner: 20, outer: 15, top: 18, bottom: 20 },
    fonts: { body: 'Literata', headings: 'Fraunces', size: 11, lineHeight: 1.4 },
    noteNumbering: 'chapter',
    chaptersOnRecto: true,
    runningHeads: true,
    pageNumbers: true,
  },
  parts,
};
mkdirSync('out', { recursive: true });
writeFileSync('out/book.json', JSON.stringify(book));
console.error(`${words} mots, ${notes} notes, ${parts.length} parties`);
