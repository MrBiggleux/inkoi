// Poids des deux moteurs du tableau blanc dans le build (#618, #620) : ce que chacun ajoute au lot
// chargé au démarrage, en octets minifiés et gzip (niveau 9). À lancer depuis la racine du dépôt
// après `npm run build` : `node spikes/whiteboard/bundle.mjs`.
//
// « Ajouté » : le morceau et tout ce qu'il importe statiquement, moins ce que l'entrée de
// l'application charge déjà (React, le kit, les styles communs…).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = 'dist/assets';
const files = readdirSync(dir).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
const code = new Map(files.map((f) => [f, readFileSync(join(dir, f))]));
const imports = (f) =>
  f.endsWith('.js')
    ? [
        ...code
          .get(f)
          .toString()
          .matchAll(/(?:from|import)\s*["'`]\.\/([\w.-]+\.(?:js|css))["'`]/g),
      ].map((m) => m[1])
    : [];
const closure = (start) => {
  const seen = new Set();
  const stack = [...start];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !code.has(f)) continue;
    seen.add(f);
    stack.push(...imports(f));
  }
  return seen;
};
const html = readFileSync('dist/index.html', 'utf8');
const entry = [...html.matchAll(/assets\/([\w.-]+\.(?:js|css))/g)].map((m) => m[1]);
const loaded = closure(entry);
const find = (prefix) => files.filter((f) => f.startsWith(`${prefix}-`));
const size = (set) => {
  let raw = 0;
  let gz = 0;
  for (const f of set) {
    raw += code.get(f).length;
    gz += gzipSync(code.get(f), { level: 9 }).length;
  }
  return { files: [...set].sort(), raw, gzip: gz };
};
const added = (prefixes) =>
  size(new Set([...closure(prefixes.flatMap(find))].filter((f) => !loaded.has(f))));
const ko = (n) => `${(n / 1024).toFixed(1)} Ko`;

const rows = {
  'Vue du tableau blanc (WhiteboardView, moteur, session, styles)': added(['WhiteboardView']),
  'Mode board (DiagramEditor, React Flow, styles)': added(['DiagramEditor']),
  'Banc de mesure et instruments (hors produit)': size(
    new Set([...find('PrototypeWindow'), ...find('probe')]),
  ),
  'Tableau de référence (générateur, hors produit)': size(new Set(find('referenceBoard'))),
};
for (const [label, s] of Object.entries(rows))
  console.log(`${label} : ${ko(s.raw)} minifiés, ${ko(s.gzip)} gzip — ${s.files.join(', ')}`);
