# Format des livres (schéma 1)

Contenu JSON d'une page de type `book` (ADR 0016, L1.2) : la **mise en page** du livre. Les
parties du livre (couverture, chapitres, index…) ne sont pas dans ce contenu : ce sont les pages
enfants du livre, des documents le plus souvent, dans l'ordre de l'arbre.

Le cœur Rust lit et valide ce contenu (`crates/inkoi-core/src/book.rs`, `BookContent`) : une
écriture hors bornes est refusée (`InvalidContent`). Tous les champs sont facultatifs ; les champs
inconnus sont gardés tels quels, si bien qu'une version plus ancienne ne perd rien de ce qu'une
version plus récente a ajouté.

```jsonc
{
  "author": "Camille Martin",
  "subtitle": "Roman",
  "language": "fr", // BCP 47 : césure, EPUB
  "publisher": "Éditions du Phare",
  "isbn": "978-2-07-036822-8", // ISBN-10 ou ISBN-13, clé de contrôle vérifiée
  "format": { "preset": "a5" }, // "a5" | "6x9" | "a4" | "custom"
  // "format": { "preset": "custom", "width": 130, "height": 200 },  // mm, de 70 à 500
  "margins": { "inner": 20, "outer": 15, "top": 18, "bottom": 20 }, // mm, de 0 à 80
  "fonts": { "body": "serif", "headings": "serif", "size": 11, "lineHeight": 1.4 }, // 6–24 pt, 0,8–3
  "noteNumbering": "chapter", // "chapter" | "book"
  "chaptersOnRecto": true, // chapitres sur page de droite (impaire)
  "runningHeads": true, // en-têtes courants
  "pageNumbers": true, // numéros de page en pied
}
```

Valeurs par défaut (`BookContent::effective`) : A5, marges 20 / 15 / 18 / 20 mm, police à
empattements de 11 pt, interligne 1,4, notes numérotées par chapitre, chapitres sur page de
droite, en-têtes et numéros de page.

## Rôle des parties

Le rôle d'une page dans le livre est une métadonnée de la page, rangée dans son apparence
(`page_meta.appearance.bookRole`) et synchronisée avec elle :

`cover`, `titlePage`, `dedication`, `introduction`, `toc`, `part`, `chapter`, `appendix`,
`index`, `acknowledgements`, `backCover`.

- Une page **sans rôle**, ou d'un rôle inconnu de cette version, est un **chapitre**.
- Une partie (`part`) regroupe les pages qu'elle contient dans l'arbre.
- `toc` et `index` seront générés à l'export (L1.5, L1.7) : leur page ne garde qu'un titre et un
  texte d'introduction facultatif.
- Retirer le rôle, ou sortir la page du livre, ne perd rien : elle redevient un document.

## Plan du livre

`books_outline` (`SqliteStore::book_outline`) rend les parties dans l'ordre de l'arbre (parcours
en profondeur), avec leur type, leur rôle, leur profondeur (0 pour un enfant direct du livre) et
leur nombre de mots. Les mots viennent du texte déjà indexé pour la recherche (`search_text`,
sans les titres) : aucun contenu n'est relu.

## Objectifs d'écriture (L1.8)

`goalWords` (mots du livre entier) et `dailyGoal` (mots écrits par jour) : entiers facultatifs, au plus 100 000 000.
Les mots écrits ne sont pas dans le livre : ils restent sur l'appareil (table `writing_days`).

## Versions antérieures

Une version d'Inkoi d'avant L1.2 lit `book` comme un type inconnu (`PageKind::Unknown`) : la page
reste dans l'arbre, en lecture seule, et son contenu est conservé tel quel. Ses parties restent des
documents ordinaires.

## Export PDF (L1.5)

Le livre est composé par le cœur (`crates/inkoi-book`, Typst) à partir de cette mise en page et de ses parties :

- **Rôles** : `cover` (première image de la page en pleine page, sinon titre, sous-titre et auteur), `titlePage`
  (auteur, titre, sous-titre, éditeur ; au verso, mentions et ISBN), `dedication` (seule, à droite), `toc` (titre de
  la page, texte facultatif, puis la table des matières générée), `part` (titre sur une page de droite),
  `backCover` (dernière page, paire). Les autres rôles (`chapter`, `introduction`, `appendix`, `acknowledgements`,
  `index`) s'ouvrent comme un chapitre ; la partie `index` reçoit en plus l'index généré (L1.7, ci-dessous).
- **Polices** : les piles de l'application (`serif`, `literata`, `fraunces`, `inter`…) deviennent des familles ;
  Literata, Fraunces et Inter sont intégrées, les autres (`slab`, `mono`, manuscrites) sont cherchées sur le système
  avec une police intégrée en repli.
- **Langue** : `language` réduit à son code principal (`fr-CA` → `fr`), sinon celle de l'interface ; elle choisit la
  césure.

## Index (L1.7)

Un terme de l'index est une marque `indexTerm` sur le texte d'une partie :

```jsonc
{
  "type": "text",
  "text": "phare",
  "marks": [{ "type": "indexTerm", "attrs": { "entry": null, "sub": "gardien" } }],
}
```

- `entry` : l'entrée de l'index ; `null` (ou vide) : le texte marqué. Des textes voisins portant la même marque
  forment une seule occurrence (un mot en gras au milieu d'un terme).
- `sub` : sous-entrée facultative.
- Les entrées se regroupent sans tenir compte de la casse ni des espaces ; l'ordre suit la langue du livre.
- La page est générée dans la partie au rôle `index` (son titre et son texte d'abord) : numéros de page en PDF, une
  page citée une fois par entrée ; liens vers les chapitres en EPUB. Sans partie `index`, les marques sont sans effet.
- Une version d'Inkoi d'avant L1.7 ne connaît pas la marque : le texte reste intact, mais la marque peut se perdre si
  la partie y est modifiée.

## Export EPUB 3 (L1.6)

Même assemblage que le PDF (`inkoi_book::epub`), sans composition :

- **Archive** : `mimetype` (premier, sans compression), `META-INF/container.xml`, `OEBPS/content.opf`,
  `OEBPS/nav.xhtml`, `OEBPS/toc.ncx`, `OEBPS/style.css`, `OEBPS/text/part-NNN.xhtml` (une partie par fichier, dans
  l'ordre du plan) et `OEBPS/images/…` (images incorporées aux parties).
- **Métadonnées** : titre, auteur (`dc:creator`), langue, éditeur, sous-titre (`dc:description`), date de l'export
  (`dcterms:modified`). Identifiant : `urn:isbn:` suivi de l'ISBN s'il est renseigné, sinon l'identifiant du livre.
- **Rôles** : `cover` (première image de la page, déclarée `cover-image`, sinon titre et auteur), `titlePage`,
  `dedication`, `toc` (titre, texte facultatif puis la table des matières en liens) hors de la table des matières ;
  les autres parties y figurent, imbriquées selon leur profondeur. Repères (`landmarks`) : couverture, page de titre,
  table des matières, début du texte.
- **Notes** : appel `epub:type="noteref"`, note `aside epub:type="footnote"` en fin de partie avec un lien retour ;
  numérotation par chapitre ou sur tout le livre (`notesPerChapter`), comme le PDF.
- **Tableaux blancs, diagrammes et dessins** (#700, #709) : des PNG rendus par l'interface, en `figure` avec leur texte de
  remplacement et leur légende ; une phrase à la place de ce qui n'a pas pu être rendu.
- **Citations de bloc et blocs synchronisés** (#709) : le bloc cité, en `blockquote` suivi de sa source pour une
  citation.
- **Mise en page** : une feuille de style sobre (alinéas, titres, citations, tableaux) sans police incorporée : la
  liseuse garde la police et la taille choisies par le lecteur. Les réglages de page (format, marges, en-têtes) ne
  s'appliquent qu'au PDF.

Vérification locale : `cargo run --release -p inkoi-book --example perf -- livre.pdf livre.epub [figure.png]`, puis
`java -jar epubcheck.jar livre.epub` (EPUBCheck 5, hors de l'installateur).
