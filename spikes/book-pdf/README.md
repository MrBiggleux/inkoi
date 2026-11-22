# Spike L1.4 : moteur de composition du livre en PDF

Ce spike prépare l'ADR 0016 §3. Il compare trois moteurs sur un même livre de référence :
Typst (crate Rust), pdfmake (déjà dans Inkoi) et Paged.js (CSS Paged Media dans la WebView). La
conclusion et les chiffres sont dans [l'ADR 0016](../../docs/adr/0016-projets-livre.md), section
« Résultat du spike L1.4 ».

Ce code reste hors de l'application. Il n'est ni compilé ni testé par les vérifications
d'Inkoi, et il a son propre espace de travail Cargo et son propre `package.json`. On le garde
pour pouvoir refaire les mesures, par exemple avant L1.5 ou après une mise à jour de Typst.

## Livre de référence

`gen-book.mjs` construit `out/book.json`. C'est le modèle neutre de l'ADR : des parties avec
leur rôle, des blocs, et des notes rattachées à leur appel.

- Contenu :
  - une couverture, une page de titre, une dédicace, une table des matières ;
  - 24 chapitres de trois sections chacun ;
  - une quatrième de couverture.
- Volume : 85 000 mots et 405 notes, soit environ 300 pages en A5.
- Texte français déterministe, avec des mots longs pour mettre la césure à l'épreuve.
- Mise en page : A5, marges 20 / 15 / 18 / 20 mm, Literata 11 pt, interligne 1,4, titres en
  Fraunces, notes par chapitre, chapitres sur page impaire, en-têtes courants et numéros de page.

`fonts.py` tire des TTF statiques (graisses 400 et 700, droit et italique) des polices
embarquées d'Inkoi (`@fontsource-variable`, licence OFL). Typst et pdfmake ne lisent ni le WOFF2
ni bien les polices variables.

## Refaire les mesures

```bash
cd spikes/book-pdf
pip install fonttools brotli && python3 fonts.py ../../node_modules out/fonts
npm install && node gen-book.mjs
# Typst : bibliothèque Rust, sans la CLI
cargo run --release --manifest-path typst/Cargo.toml -- out/book.json out/fonts out/typst.pdf
# pdfmake et Paged.js dans Chromium (Playwright)
npx esbuild pdfmake/render.js --bundle --format=iife --outfile=out/pdfmake.bundle.js
node measure-web.mjs all 3   # SANS_CESURE=1 pour pdfmake sans césure
```

## Fichiers

- `typst/` : le livre devient une source Typst. Les réglages de page et les styles y sont
  appliqués : en-têtes qui suivent le chapitre, notes remises à zéro par chapitre, chapitres sur
  page impaire. La source est ensuite compilée par un `World` minimal (une source, des polices en
  mémoire, aucun fichier ni paquet), puis exportée en PDF.
- `pdfmake/render.js` : le livre avec pdfmake, en plusieurs passes, comme l'export PDF d'un
  document (L1.1). La première passe dit où tombent les appels de note et les débuts de chapitre.
  La passe suivante réserve la place des notes et ajoute une page blanche devant les chapitres qui
  tombent sur une page paire.
- `paged/build-html.mjs` : le livre en HTML, avec une feuille CSS Paged Media
  (`@page :left / :right`, `float: footnote`, `string-set`, `target-counter`, `hyphens: auto`).
- `measure-web.mjs` : la durée, les pages, le poids, le pic du tas JS et les nœuds DOM, dans
  Chromium.
