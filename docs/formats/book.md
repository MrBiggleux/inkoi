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
  `index`) s'ouvrent comme un chapitre ; l'index sera généré par L1.7.
- **Polices** : les piles de l'application (`serif`, `literata`, `fraunces`, `inter`…) deviennent des familles ;
  Literata, Fraunces et Inter sont intégrées, les autres (`slab`, `mono`, manuscrites) sont cherchées sur le système
  avec une police intégrée en repli.
- **Langue** : `language` réduit à son code principal (`fr-CA` → `fr`), sinon celle de l'interface ; elle choisit la
  césure.
