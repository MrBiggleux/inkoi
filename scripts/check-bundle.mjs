// Repris de Gitsune `scripts/check-bundle.mjs`.
// Vérifie le découpage du build : les moteurs (`tauri`, `demo`) sont chargés par un
// `await import` depuis lib/backend/index.ts. Si l'un d'eux importait (même indirectement)
// le morceau qui l'attend, les deux s'attendraient et l'interface ne démarrerait jamais :
// page blanche, sans erreur, dans l'application de bureau ou dans le navigateur.
// Vérifie aussi qu'une vue lourde chargée à la demande (le tableau blanc) reste dans son morceau.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist/assets';
const chunks = new Map(
  readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => [f, readFileSync(join(dir, f), 'utf8')]),
);
// Imports statiques d'un morceau (`import … from "./x.js"`, `import "./x.js"`), guillemets
// simples, doubles ou obliques (le minifieur choisit).
const staticImports = (code) =>
  [...code.matchAll(/(?:from|import)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].map((m) => m[1]);
const reachable = (start) => {
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !chunks.has(f)) continue;
    seen.add(f);
    stack.push(...staticImports(chunks.get(f)));
  }
  return seen;
};

let problems = 0;
for (const engine of ['tauri', 'demo']) {
  // Le moteur lui-même : le morceau qui définit son objet (`tauriBackend`, `demoBackend`…), un
  // autre morceau pouvant porter le même préfixe (module partagé du même nom).
  const file = [...chunks.keys()].find(
    (f) => f.startsWith(`${engine}-`) && chunks.get(f).includes(`${engine}Backend`),
  );
  if (!file) {
    console.error(`check-bundle : morceau « ${engine} » introuvable dans ${dir}`);
    problems++;
    continue;
  }
  // Morceaux qui le chargent dynamiquement : ils ne doivent pas être atteignables depuis lui.
  const loaders = [...chunks].filter(([, code]) =>
    new RegExp(`import\\(\\s*["'\`]\\./${file.replace(/[.$]/g, '\\$&')}["'\`]`).test(code),
  );
  const deps = reachable(file);
  for (const [loader] of loaders) {
    if (deps.has(loader)) {
      console.error(
        `check-bundle : « ${file} » dépend de « ${loader} », qui le charge par un await import (blocage au démarrage).`,
      );
      problems++;
    }
  }
}

// Vues chargées à la demande : leur morceau existe et n'est pas atteignable par des imports
// statiques depuis l'entrée de l'application, sinon il serait téléchargé au démarrage. Le tableau
// blanc (ADR 0023, lot W1.2) : son canevas (tuiles, gestes, lecture par régions) ne sert qu'à qui
// ouvre un tableau. `marker` : un texte que seul ce code porte, cherché dans ce que l'entrée charge.
const html = readFileSync('dist/index.html', 'utf8');
const entry = [...html.matchAll(/assets\/([\w.-]+\.js)/g)].map((m) => m[1]);
const atStart = new Set(entry.flatMap((f) => [...reachable(f)]));
// Les exports du tableau blanc (lot W1.5, `export/whiteboard.ts`) : la scène, ses trois formats
// et leurs workers ne servent qu'à qui exporte un tableau.
for (const { name, marker } of [
  { name: 'WhiteboardView', marker: 'wb-canvas' },
  { name: 'whiteboard', marker: 'pdfWorker' },
]) {
  const lazy = [...chunks.keys()].filter((f) => f.startsWith(`${name}-`));
  if (!lazy.length) {
    console.error(`check-bundle : morceau « ${name} » introuvable dans ${dir}`);
    problems++;
  }
  for (const file of lazy)
    if (atStart.has(file)) {
      console.error(`check-bundle : « ${file} » est chargé au démarrage, pas à la demande.`);
      problems++;
    }
  for (const file of atStart)
    if (chunks.get(file).includes(marker)) {
      console.error(
        `check-bundle : le code de « ${name} » est dans « ${file} », chargé au démarrage.`,
      );
      problems++;
    }
}
if (problems) process.exit(1);
console.log('check-bundle : découpage des moteurs et des vues à la demande correct');
