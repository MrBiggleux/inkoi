# 0016. Projets Livre : parties, notes de bas de page, export PDF et EPUB

- Statut : **accepté** (22 novembre 2026 ; proposé le 21 novembre 2026).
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
    Candidat recommandé, **retenu** par le spike (voir « Résultat du spike L1.4 »).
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

  _Mise en œuvre (L1.6)_ : le modèle neutre étant construit par le cœur Rust (L1.5), l'archive
  y est écrite aussi, avec la crate `zip` déjà employée par le cœur, plutôt qu'avec fflate dans
  l'interface : le livre ne traverse pas le pont une seconde fois.

- Les images des parties sont reprises des pièces jointes. Aucune ressource réseau n'est lue à
  l'export.

### 4. Index : manuel d'abord

- Marque d'index sur un mot ou une expression (marque TipTap `indexTerm`, avec une entrée et une
  sous-entrée facultatives). La page `index` est générée à l'export : entrées triées selon la
  langue du livre, avec les numéros de page en PDF et des liens en EPUB.
- L'index automatique (fréquences, noms propres) reste hors du périmètre ; il pourra passer par
  l'IA, désactivée par défaut.
- _Mise en œuvre (L1.7)_ : le tri est fait par le cœur (Typst n'a pas de tri selon la langue) ;
  le gabarit ne fait que retrouver la page de chaque ancre.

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
- _Mise en œuvre (L1.8)_ : la table garde aussi les mots d'avant la première écriture du jour
  (`start`), pour que seuls les mots ajoutés dans l'éditeur comptent (un import n'est pas une
  journée d'écriture). La barre d'état du document compte dans l'interface, 400 ms après la
  frappe ; le cœur compte pour l'historique et les livres.

### 6. Accueil et bibliothèque

- Une carte « Livre » montre la page `cover` du livre en image. À défaut, elle montre la
  couverture de la page. Si aucune n'existe, elle montre une couverture dessinée avec le titre et
  l'auteur, aux couleurs de contenu (`contentColors.ts`).
- Les modèles « Roman » et « Essai » créent un livre prêt à écrire : couverture, page de titre,
  table des matières, trois chapitres, plus une introduction et un index pour l'essai.

## Résultat du spike L1.4 (22 novembre 2026)

Statut : **accepté** (fusion de la PR du spike, #374, le 22 novembre 2026), mis en œuvre par
L1.5 (`crates/inkoi-book`). Les prototypes et la méthode de mesure sont dans
[`spikes/book-pdf/`](../../spikes/book-pdf/README.md).

### Méthode

- Un même livre de référence pour les trois prototypes :
  - modèle neutre de §3 : parties avec leur rôle, blocs, notes rattachées à leur appel ;
  - 85 000 mots, 24 chapitres, 405 notes de bas de page ;
  - mise en page de L1.2 par défaut : A5, marges 20 / 15 / 18 / 20 mm, Literata 11 pt,
    interligne 1,4, titres en Fraunces, notes numérotées par chapitre, chapitres sur page impaire,
    en-têtes courants et numéros de page.
- Polices : celles de la suite (Literata, Fraunces), tirées des polices embarquées en TTF
  statique.
- Typst est appelé en bibliothèque Rust (`typst` 0.15.1, `typst-pdf`), sans la CLI ni aucun
  fichier.
- pdfmake (0.3.13) et Paged.js (0.4.3) tournent dans Chromium par Playwright, au plus près d'une
  WebView.
- Mesures sur Linux, 4 cœurs, trois essais chacune ; on donne la plage.

### Chiffres

|                 | Typst                                          | pdfmake                            | Paged.js                                       |
| --------------- | ---------------------------------------------- | ---------------------------------- | ---------------------------------------------- |
| Pages produites | 362                                            | 624                                | 404                                            |
| Durée totale    | **1,2 à 1,3 s**                                | 9,8 à 11,1 s (5 passes)            | 8,2 à 9,4 s                                    |
| Détail          | composition 1,1 s, PDF 0,13 s                  | 1,8 à 2,5 s par passe              | pagination 6,7 à 7,1 s, impression 1,5 à 2,3 s |
| Fil d'exécution | hors de l'interface (commande `async`)         | WebView (ou un Worker)             | fil de l'interface, obligatoirement (DOM)      |
| Mémoire         | pic de 244 Mo (processus)                      | tas JS de 290 à 306 Mo             | 80 000 nœuds DOM gardés pendant l'export       |
| Poids ajouté    | +36 Mo au binaire (10 Mo en xz, 14 Mo en gzip) | aucun (+20 Ko de motifs de césure) | +0,5 Mo (97 Ko en gzip)                        |
| Poids du PDF    | 2,2 Mo                                         | 2,7 Mo                             | 2,1 Mo                                         |

Pour la marge de manœuvre, Typst a aussi composé un livre trois fois plus long : 1 006 pages et
1 166 notes en 4,0 s, avec un pic de 657 Mo.

### Critères

|                                         | Typst                                            | pdfmake                                                                                              | Paged.js                                                                                                                      |
| --------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Notes de bas de page                    | natives ; place prise page par page              | pas de notes ; place fixe réservée en pied de **chaque** page (52 mm ici), d'où 624 pages            | natives (`float: footnote`) ; numéro du repère faux (répété)                                                                  |
| Table des matières paginée              | native, avec liens                               | native, avec liens                                                                                   | `target-counter`, avec liens                                                                                                  |
| En-têtes courants                       | oui (titre du chapitre courant)                  | oui, par des passes                                                                                  | oui (`string-set`)                                                                                                            |
| Chapitres sur page impaire              | oui (`pagebreak(to: "odd")`)                     | par des passes ; **ne se stabilise pas** en 5 passes                                                 | oui (`break-before: right`)                                                                                                   |
| Marges miroir (intérieure / extérieure) | oui                                              | **non** (marges fixes : on prend la moyenne)                                                         | oui                                                                                                                           |
| Césure française                        | intégrée (motifs TeX), sans dépendance           | par traits d'union conditionnels : la justification les écarte (« re con nais sance »), inutilisable | selon la WebView : Chromium oui, WebKitGTK selon libhyphen, WKWebView oui                                                     |
| Polices de la suite et polices choisies | TTF / OTF, embarquées en sous-ensemble           | TTF en mémoire (base64)                                                                              | `@font-face`, embarquées à l'impression                                                                                       |
| PDF produit                             | balisé (accessible), texte sélectionnable, liens | texte sélectionnable, liens                                                                          | texte sélectionnable, liens                                                                                                   |
| Même résultat sur les trois systèmes    | oui                                              | oui                                                                                                  | **non** : seule WebView2 (Windows) imprime en PDF sans dialogue ; WebKitGTK et WKWebView passent par le dialogue d'impression |

### Décision proposée : Typst

- **Typst est le seul moteur qui remplit tous les critères.** C'est aussi le seul qui tient la
  cible de 10 s avec une marge large (×8), et le seul qui travaille hors du fil de l'interface
  comme le demandent les règles du cœur.
- **pdfmake** reste le moteur des exports d'un document seul. Pour un livre, il lui manque les
  notes de page en page, les marges miroir et une césure utilisable, et les passes ne
  convergent pas.
- **Paged.js** rend bien dans Chromium, mais il bloque l'interface pendant 7 s et il dépend de
  la WebView de chaque système. Pas d'export PDF silencieux sous Linux et macOS.

### Mise en œuvre (pour L1.5)

- Une nouvelle crate `crates/inkoi-book` porte :
  - le modèle de livre (§3, partagé avec l'EPUB) ;
  - la composition Typst.

  Elle est sans Tauri, comme les autres, et la compilation de `inkoi-core` reste rapide.
  L'appel passe par une commande `async` qui utilise `db::blocking`.

- Le texte de l'auteur n'est **jamais interprété comme du code Typst**. Le modèle est passé en
  JSON par un fichier virtuel du `World` (`json(...)`), et un gabarit Typst fixe, versionné et
  testé le parcourt. Le prototype échappait le texte, ce qui n'est pas assez sûr.
- Le `World` n'ouvre aucun fichier ni aucun paquet : pas de réseau, pas d'accès au disque depuis
  le livre. Les images viennent des pièces jointes, lues par le cœur.
- Polices :
  - les polices de la suite sont livrées en TTF statiques (environ 50 Ko par style) ;
  - les polices choisies parmi celles du système sont trouvées par `fontdb` ;
  - si une police manque, l'export se fait avec une police de repli et le dit à l'auteur.
- Typst est épinglé sur une version exacte (`=0.15.1`), parce que son API change d'une version
  0.x à l'autre. Une montée de version refait les mesures du spike.
- Typst 0.15 demande Rust 1.92 : le `rust-version` de l'espace de travail (1.80) monte avec L1.5.
- Le poids ajouté (environ 10 à 14 Mo téléchargés) est le prix du choix. Une partie est partagée
  avec ce qu'Inkoi embarque déjà (serde, image, regex…), et il est mesuré sur l'installateur
  réel à L1.5.
- Plus tard, sans autre moteur : PDF/A (`typst-pdf` le sait) et un aperçu des premières pages en
  SVG (`typst-svg`).

## Conséquences

- Nouveau type de page et nouvelle métadonnée : contrat TS (`backend/index.ts`), moteur de
  démonstration (un livre d'exemple), types générés (ts-rs). Le type est un texte de la table
  `pages` : il ne demande pas de migration. Seule la table `writing_days` en demande une, en
  transaction et après une sauvegarde.
- Le moteur PDF retenu (Typst) ajoute environ 10 à 14 Mo à l'installateur ;
  mesuré par le spike L1.4, à confirmer sur l'installateur réel.
- Les notes de bas de page profitent à tous les documents : elles se livrent en premier, seules.
- Textes en trois langues, accessibilité au clavier (ajouter une partie, insérer une note,
  ouvrir l'export), « réduire les animations » respecté.
- Hors périmètre pour l'instant : mise en page manuelle page par page, impression à la demande
  (fichiers prêts pour l'imprimeur, fonds perdus), révisions et suivi des modifications.
