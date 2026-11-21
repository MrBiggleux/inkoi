# 0016. Projets Livre : parties, notes de bas de page, export PDF et EPUB

- Statut : **proposé** (21 novembre 2026). Rien ne s'implémente avant l'acceptation.
- Épique : L1 « Projets Livre » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).

## Constat

Les écrivains quittent souvent les outils de notes pour Scrivener, Vellum ou Word, pour deux
raisons. Ils veulent **organiser l'œuvre en morceaux** (chapitres, parties, annexes) et **sortir
un livre propre** (PDF imprimable, EPUB). Inkoi a déjà l'essentiel des briques :

- arbre de pages imbriquées, réordonnables au clavier et par glisser-déposer ;
- documents riches : styles de texte, alignement, retrait, polices par bloc (#317), sauts de
  page (#316) ;
- métadonnées de page synchronisées (`page_meta`, #81 et #86), couvertures, cartes de l'accueil
  qui affichent une image ;
- exports PDF (pdfmake), DOCX, HTML et Markdown, archive ZIP (fflate) ;
- recherche par bloc (#5), pour compter les mots sans relire les documents.

Il manque une structure qui fasse d'un ensemble de pages **un livre**, les **notes de bas de
page**, un **assemblage** paginé (table des matières, en-têtes, index) et le **suivi de
l'écriture** (compteur de mots, objectifs).

## Décisions proposées

### 1. Un type de page « Livre », des parties qui restent des documents

- Nouveau type `PageKind::Book`. Une version antérieure le lit comme un type inconnu, conservé
  tel quel (`PageKind::Unknown`).
- Son contenu est **un réglage de mise en page**, versionné (`docs/formats/book.md`), validé par
  le cœur Rust (ADR 0006) :
  - métadonnées de l'œuvre : auteur, langue, sous-titre, éditeur, ISBN facultatif ;
  - format : A5, 6 × 9 pouces, A4, ou dimensions libres ;
  - marges intérieures et extérieures, police du texte et des titres, corps, interligne ;
  - numérotation des notes : par chapitre ou sur tout le livre ;
  - chapitres qui commencent sur une page impaire, en-têtes et pieds courants.
- Ses enfants sont des **documents ordinaires**. Leur **rôle** dans le livre est une métadonnée
  de page (`page_meta.bookRole`, synchronisée comme les autres) :
  - `cover`, `titlePage`, `dedication`, `introduction`, `toc` ;
  - `part`, `chapter`, `appendix`, `index`, `acknowledgements`, `backCover`.
- Une page sans rôle est un chapitre. L'ordre du livre est **l'ordre de l'arbre** ; une partie
  (`part`) regroupe les chapitres qu'elle contient.
- Retirer le rôle ou sortir une page du livre ne perd rien : elle redevient un document.
- `toc` et `index` sont **générés** à l'export. Leur page ne garde qu'un titre et un texte
  d'introduction facultatif.

**Écarté :** un seul grand document. Il serait lourd à éditer et à synchroniser (ADR 0005 :
2 000 blocs déjà mesurés), et il ferait perdre l'arbre, le déplacement des chapitres et les
couvertures par partie.

### 2. Notes de bas de page : un nœud en ligne de l'éditeur

- Nœud TipTap `footnote`, en ligne et atomique. Son texte est un attribut (`content`, JSON
  ProseMirror en ligne : texte, marques, liens, mentions), édité dans une petite fenêtre au clic
  ou au clavier.
- Le numéro n'est **pas enregistré** : il découle de l'ordre (dans le document, ou dans le livre
  à l'export).
- Utilisable dans **tous les documents**, pas seulement les livres. L'export HTML/Markdown/DOCX
  rend les notes en fin de document, le PDF d'un document seul les met en bas de page.
- Le cœur Rust l'apprend aussi :
  - conversion Yjs (attribut d'un `XmlElement`) ;
  - recherche (texte de la note indexé avec son bloc) ;
  - import Notion et Markdown (`[^1]`).

### 3. Assemblage : un modèle commun, deux rendus

- L'assemblage lit les parties dans l'ordre de l'arbre. Il construit un **modèle de livre**
  neutre : parties, chapitres, blocs, notes rattachées à leur appel, termes d'index. Ce modèle
  est fait en Rust (travail lourd hors du fil de l'interface), et il est testé.
- **PDF** : le moteur se choisit par un spike mesuré (issue L1.4). Candidats :
  - **Typst** (crate Rust, Apache-2.0) : vraie composition typographique, notes de bas de page,
    table des matières paginée, en-têtes, césure, polices embarquées. Hors ligne, dans le cœur.
    Candidat recommandé.
  - **pdfmake** (déjà utilisé) : table des matières et en-têtes oui, mais pas de vraies notes de
    bas de page ni de césure. Suffisant pour un document, juste pour un livre.
  - **Paged.js** (CSS Paged Media dans la WebView) : bon rendu, mais l'impression en PDF dépend
    de la WebView (WebKitGTK, WKWebView, WebView2) et n'est pas uniforme.

  Critères du spike : notes de bas de page, numéros de page dans la table des matières, polices
  de la suite et polices choisies, poids ajouté à l'installateur, durée pour 300 pages
  (cible : moins de 10 s, hors du fil de l'interface).

- **EPUB 3** : XHTML par chapitre, `content.opf`, `nav.xhtml` (table des matières),
  `toc.ncx` pour les vieilles liseuses, et la couverture. Les notes deviennent des notes
  `epub:type="footnote"` en fin de chapitre, avec lien retour. Le format se construit avec
  fflate, sans nouvelle dépendance. Il est validé par **EPUBCheck** dans les tests, en local
  (outil Java, hors de l'installateur).
- Les images des parties sont reprises des pièces jointes. Aucune ressource réseau n'est lue à
  l'export.

### 4. Index : manuel d'abord

- Marque d'index sur un mot ou une expression (marque TipTap `indexTerm`, avec une entrée et une
  sous-entrée facultatives). La page `index` est générée à l'export : entrées triées selon la
  langue du livre, avec les numéros de page en PDF et des liens en EPUB.
- L'index automatique (fréquences, noms propres) reste hors du périmètre ; il pourra passer par
  l'IA, désactivée par défaut.

### 5. Compteur de mots et objectifs

- Le nombre de mots d'un document est calculé par le cœur à l'écriture, à partir du texte déjà
  extrait pour la recherche (#5). Il ne coûte donc rien de plus, et aucun document n'est relu.
- Il s'affiche dans la barre d'état du document (mots, signes, temps de lecture). Pour un livre,
  il donne un total et le détail par partie.
- Objectifs facultatifs : un total pour le livre, et un objectif par jour.
- L'historique est une table `writing_days(page_id, day, words)`. Elle garde le total du jour
  (pas de suivi au caractère) et alimente un petit graphique et une série de jours. Elle ne se
  synchronise pas : chaque appareil compte ce qu'on y écrit. Une migration en transaction, avec
  sauvegarde, comme les autres.
- Ce qui est privé reste privé : le journal verrouillé (ADR 0012) n'entre dans aucun compte
  partagé.

### 6. Accueil et bibliothèque

- Une carte « Livre » montre la page `cover` du livre en image. À défaut, elle montre la
  couverture de la page. Si aucune n'existe, elle montre une couverture dessinée avec le titre et
  l'auteur, aux couleurs de contenu (`contentColors.ts`).
- Les modèles « Roman » et « Essai » créent un livre prêt à écrire : couverture, page de titre,
  table des matières, trois chapitres, plus une introduction et un index pour l'essai.

## Conséquences

- Nouveau type de page et nouvelle métadonnée : contrat TS (`backend/index.ts`), moteur de
  démonstration (un livre d'exemple), types générés (ts-rs). Le type est un texte de la table
  `pages` : il ne demande pas de migration. Seule la table `writing_days` en demande une, en
  transaction et après une sauvegarde.
- Le moteur PDF retenu peut ajouter quelques mégaoctets à l'installateur (Typst et ses polices) ;
  c'est mesuré dans le spike, avant tout choix.
- Les notes de bas de page profitent à tous les documents : elles se livrent en premier, seules.
- Textes en trois langues, accessibilité au clavier (ajouter une partie, insérer une note,
  ouvrir l'export), « réduire les animations » respecté.
- Hors périmètre pour l'instant : mise en page manuelle page par page, impression à la demande
  (fichiers prêts pour l'imprimeur, fonds perdus), révisions et suivi des modifications.
