// Génère src/styles/fonts.css (#90) depuis le CSS des paquets Fontsource : woff2 seulement,
// alphabets latin et latin étendu (français, anglais, serbe latin). À relancer après une mise à
// jour d'un paquet de police : `node scripts/fonts.mjs && npx prettier --write src/styles/fonts.css`.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Paquet, puis fichiers CSS dont on garde les déclarations. */
const SOURCES = [
  ['@fontsource-variable/caveat', ['wght.css']],
  [
    '@fontsource/kalam',
    ['latin-400.css', 'latin-ext-400.css', 'latin-700.css', 'latin-ext-700.css'],
  ],
  ['@fontsource/patrick-hand', ['latin.css', 'latin-ext.css']],
  ['@fontsource-variable/literata', ['wght.css', 'wght-italic.css']],
  ['@fontsource-variable/fraunces', ['wght.css', 'wght-italic.css']],
];

const HEADER = `/*
 * Polices manuscrites et de journal (#90, DESIGN §4), embarquées : aucune requête réseau. Sous
 * licence SIL Open Font License 1.1 (THIRD_PARTY.md), fichiers des paquets Fontsource.
 * Fichier généré par scripts/fonts.mjs : woff2 seulement, alphabets latin et latin étendu
 * (français, anglais, serbe latin). Une police n'est téléchargée par la WebView qu'à son premier
 * usage (\`unicode-range\`).
 */
`;

const blocks = [];
const seen = new Set();
for (const [pkg, files] of SOURCES) {
  for (const file of files) {
    const css = readFileSync(path.join(root, 'node_modules', pkg, file), 'utf8');
    for (const [, name, body] of css.matchAll(/\/\* ([^*]+) \*\/\s*@font-face \{([\s\S]*?)\}/g)) {
      if (!/-latin(-ext)?-/.test(name) || seen.has(name)) continue;
      seen.add(name);
      const src = /src: ([^;]+);/.exec(body)[1];
      const woff2 = src
        .split(/,\s*(?=url\()/)
        .filter((part) => part.includes('.woff2'))
        .map((part) => part.replace(/url\(\.\/files\/([^)]+)\)/, `url('${pkg}/files/$1')`))
        .join(', ');
      blocks.push(`/* ${name} */\n@font-face {${body.replace(src, woff2).trimEnd()}\n}\n`);
    }
  }
}
writeFileSync(path.join(root, 'src/styles/fonts.css'), [HEADER, ...blocks].join('\n'));
console.log(`fonts.css : ${blocks.length} déclarations`);
