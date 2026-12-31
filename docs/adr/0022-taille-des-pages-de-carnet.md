# 0022. Taille et orientation des pages de carnet

- Statut : **accepté** (7 décembre 2026 ; proposé le même jour). Les neuf décisions prises à l'acceptation
  sont en fin de fichier. **Amendement des § 1 et § 4 accepté** le 8 décembre 2026, après le lot 1 : bornes de
  `size` validées par le cœur, carnets gardés entiers par une version d'avant rangés à l'ouverture, carnet au
  schéma 3 en lecture seule dans l'interface jusqu'au lot 2.
- Épique : G1 « Reprise d'une sauvegarde GoodNotes » (#557), ticket #563 (`scripts/github/backlog.mjs`,
  [ROADMAP](../ROADMAP.md)).
- Touche : le contenu d'une page de carnet (un champ de plus), le schéma des carnets, le format des fichiers du
  journal du coffre pour les carnets concernés, l'éditeur de carnet, les miniatures, tous les exports d'un carnet
  et le moteur de démonstration. Ne change ni les tables de la base, ni l'en-tête du coffre, ni la forme des
  versions de pages, ni les pièces jointes. Lié aux ADR [0005](0005-synchronisation-crdt.md),
  [0006](0006-repartition-rust-typescript.md), [0007](0007-cibles-de-performance.md),
  [0009](0009-plateformes.md), [0018](0018-versions-des-pages.md) et [0020](0020-images-en-pieces-jointes.md).

## Constat

Une page de carnet mesure toujours 1000 × 1414 unités, les proportions d'un A4 en portrait. La page d'un PDF y
est « contenue » : centrée si elle est en portrait, posée en haut si elle est en paysage. C'était voulu au
ticket #108 (« la place libre en dessous sert aux notes, comme sous une diapositive »,
`src/features/ink/pdfBackground.ts:3-8`). Pour les planificateurs de l'auteur, tous en paysage, le résultat est
une page à moitié vide : un A4 en paysage occupe 1000 × 707 unités, et il reste 707 unités de papier dessous.

Ce que fait le code :

| Sujet                          | Aujourd'hui                                                                                                                                         | Où                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Taille d'une page              | Deux constantes, 1000 et 1414. Aucune page ne porte de taille                                                                                       | `src/features/ink/strokes.ts:5-6`                                              |
| Enregistrement                 | Table `notebook_pages`, une ligne par page : position, nombre de tracés, `meta` (JSON) et tracés. `pages.content` garde le papier par défaut        | `crates/inkoi-core/src/notebook_pages.rs:4-8` et `:40-51`                      |
| Champs d'une page              | `meta` porte l'identifiant, le papier, les décorations, les images, les textes, le fond PDF, et tout champ inconnu : le cœur ne l'interprète pas    | `notebook_pages.rs:105-119`                                                    |
| Ce que l'interface lit         | À l'ouverture : le `meta` et le nombre de tracés de toutes les pages, les tracés de la première. Les autres tracés viennent à l'affichage           | `notebook_pages.rs:155-194` et `:198-219`                                      |
| Fond PDF                       | `pdf = { ref, page, width, height }` : pièce jointe, numéro de page, taille en points lue à l'import. Placé par `pdfFrame`                          | `pdfBackground.ts:9-18` et `:44-54`, `pdfDocument.ts:124-155`                  |
| Encre et objets                | Points, épaisseurs, images, zones de texte et décorations sont en unités de page                                                                    | `crates/inkoi-core/src/ink.rs:1-4`, `lasso.ts`, `pageObjects.ts`               |
| Affichage d'une page           | Largeur et hauteur de la page et de ses canevas : les deux constantes, multipliées par l'échelle                                                    | `NotebookPageView.tsx:122-123` et `:215-216`                                   |
| Défilement                     | Échelle ajustée à la largeur de la colonne. Les pages à l'écran se calculent par une division : « toutes ont la même hauteur »                      | `NotebookEditor.tsx:234`, `:240-255`, `:579`, `:775-776`                       |
| Miniatures                     | Proportion A4 écrite dans la feuille de style et dans le dessin ; toutes les miniatures sont montées                                                | `notebook.css:272`, `PageStrip.tsx:122` et `:208`                              |
| Collage, images, décorations   | Posés et ramenés dans la page d'après les deux constantes                                                                                           | `NotebookEditor.tsx:485-489`, `:654-657`, `:672`                               |
| Papiers                        | Les motifs se dessinent pour une taille donnée, mais aucun appelant ne la donne                                                                     | `paper.ts:98` et `:406-422`                                                    |
| Export PDF                     | Une feuille A4 par page (pdfmake), puis la page du PDF d'origine glissée dessous (pdf-lib)                                                          | `export/pdf.ts:854-874`, `export/annotatedPdf.ts:49-75`                        |
| Export SVG, HTML, impression   | Pages de 1414 unités empilées ; feuilles de 210 × 297 mm                                                                                            | `export/svg.ts:183-195`, `export/html.ts:389-390` et `:439`, `export/print.ts` |
| Versions (ADR 0018)            | Une page de carnet est un morceau de version ; la comparaison dessine des miniatures A4                                                             | `crates/inkoi-core/src/versions.rs:746`, `versions/CompareView.tsx:291`        |
| Recherche                      | Le contenu d'un carnet n'est pas indexé (documents, bases et projets seulement)                                                                     | `crates/inkoi-core/src/search.rs:93-95`                                        |
| Cœur                           | Ne lit aucune dimension de page : ni 1414 ni les deux constantes n'apparaissent dans `crates/` ou `src-tauri/`                                      |                                                                                |
| Journal, modèles, aperçus      | Les feuilles de suivi du journal sont dessinées pour une page de 1000 × 1414 ; les aperçus de papier sont en A4                                     | `journal/trackerSheets.ts:12`, `notebook.css:129`                              |
| Synchronisation                | Une version de page (avec son schéma), plus des états Yjs : un pour le carnet (ses champs, l'ordre des pages), un par page (ses champs, ses tracés) | `crates/inkoi-core/src/ynotebook.rs:4-15`, `docs/SYNC-FORMAT.md` § 4 et 5      |
| PDF d'un carnet                | Une pièce jointe, chiffrée dans le coffre comme les autres                                                                                          | `docs/SYNC-FORMAT.md`                                                          |
| Champ inconnu, version d'avant | Le cœur le garde. L'interface garde un champ inconnu d'une page, mais reconstruit la racine du carnet avec les seuls champs qu'elle connaît         | `ynotebook.rs:79-108`, `src/lib/notebook.ts:28-31` et `:43-45`                 |

Deux faits tirés de ce relevé décident de la suite.

1. **Une page en paysage est déjà dans le bon repère.** Pour tout PDF plus large que haut, `pdfFrame` rend le
   cadre `(0, 0, 1000, 1000 × hauteur / largeur)` : le PDF prend toute la largeur, à partir du haut. Une page
   de cette hauteur montrerait la même chose, sans la bande vide, et sans qu'un seul point d'encre change de
   coordonnées.
2. **Le schéma de la page ne protège pas un carnet synchronisé.** Depuis #109, tout carnet synchronisé reçoit
   ses états Yjs sur chaque appareil (`ynotebook.rs:386-399`, `crates/inkoi-sync/src/engine.rs:361-367`). Pour
   un tel carnet, un appareil garde son contenu et son schéma à lui, quel que soit celui de la version reçue
   (`engine.rs:795-806`), et le contenu lui arrive par le journal, que les carnets écrivent au format 1
   (`crates/inkoi-core/src/ydoc.rs:964-973`). C'est la situation que l'ADR 0020 § 7 a rencontrée pour les
   documents.

Contraintes qui s'appliquent (CLAUDE.md, ADR 0006, 0007, 0018, 0020) :

- **aucune perte** : un carnet annoté ne change ni d'allure ni d'alignement entre l'encre et le fond ;
- **versions d'avant** : elles ne doivent rien pouvoir abîmer ;
- **le cœur est la source de vérité** des règles d'intégrité ; la mise en page reste à l'interface ;
- **performances** : un carnet de 200 pages s'ouvre en moins de 400 ms (2 à 7 ms mesurés,
  [PERFORMANCE.md](../PERFORMANCE.md)), et #564 vise 2 000 pages ;
- **pas de régression** : un export rend au moins ce qu'il rendait.

## Options

### Le repère de la page

|                                       | A. Largeur de 1000 unités, hauteur variable                                | B. Dimensions libres, une unité de taille fixe (0,21 mm)                   |
| ------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| A4 en paysage                         | 1000 × 707                                                                 | 1414 × 1000                                                                |
| Encre d'une page en paysage existante | Inchangée : mêmes coordonnées                                              | À multiplier par 1,414, tracé par tracé, ou page laissée à l'ancien format |
| Épaisseur d'un trait                  | Proportionnelle à la largeur de la page : la même à l'écran sur toute page | La même en millimètres sur toute page                                      |
| Ajustement à la largeur, zoom         | Inchangés : une seule échelle pour toutes les pages                        | Une échelle par page, ou des pages plus larges que la colonne              |
| Réglages écrits en unités             | Inchangés (gomme, lasso, tailles de texte, marges et pas des papiers)      | À revoir un par un : ils supposent une page de 1000 de large               |
| Défilement                            | Hauteurs variables                                                         | Hauteurs et largeurs variables                                             |
| Version d'avant, en lecture seule     | Une page en paysage s'y dessine juste, encre et fond alignés               | L'encre au-delà de 1000 unités sort de la page                             |
| Travail                               | Moyen                                                                      | Élevé                                                                      |

Ce que l'option A coûte : à l'impression, un trait de 3 unités fait 0,63 mm sur un A4 en portrait et 0,89 mm
sur un A4 en paysage. C'est déjà vrai aujourd'hui d'une page en paysage, dont le PDF s'affiche sur 1000 unités :
l'option A ne change donc l'allure d'aucun carnet existant.

### Qui porte la taille

|                                 | La page seule                            | Le carnet seul                                              | Les deux : défaut du carnet, exception par page                    |
| ------------------------------- | ---------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------ |
| PDF de pages de tailles variées | Oui                                      | Non                                                         | Oui                                                                |
| Import GoodNotes (#559 à #561)  | Oui                                      | Non                                                         | Oui                                                                |
| Versions, corbeille, archive    | La taille voyage avec l'encre de la page | La taille et l'encre peuvent se désaccorder                 | Idem pour toute page qui suit le défaut                            |
| Deux appareils en même temps    | Un champ par page, dernier écrivain      | Un champ pour tout le carnet                                | Changer le défaut ailleurs déplace le fond sous une encre en cours |
| Champ à la racine du carnet     | Aucun                                    | Un, qu'une version d'avant efface en enregistrant (constat) | Un, effacé de la même façon                                        |

## Décision : la taille est une propriété de la page, dans un repère de 1000 unités de large

### 1. Le modèle

- **Un champ de plus sur la page** : `size = { width, height }`, en points (1/72 de pouce). C'est l'unité et la
  convention de `pdf.width` et `pdf.height` : la taille affichée, rotation comprise. La page porte ainsi son
  format réel, dont les exports ont besoin.
- **Sans `size`, la page est un A4 en portrait** : 1000 × 1414 unités, 595,28 × 841,89 points à l'export,
  exactement comme aujourd'hui. C'est le cas de toutes les pages existantes, qu'aucune mise à jour ne réécrit.
- **Le repère** : la largeur vaut toujours 1000 unités. La hauteur vaut `1000 × height / width`, arrondie au
  dixième, comme `pdfFrame` arrondit déjà. Un A4 en paysage donne 1000 × 707,1.
- **Le fond PDF** reste « contenu » dans sa page, par la même fonction, qui reçoit désormais la taille de la
  page. Quand la page a les proportions de son PDF, le PDF la remplit. Il n'y a pas de second mode de
  placement.
- **Bornes** : une hauteur comprise entre 354 et 2 828 unités, soit le quart et le double d'un A4. Un PDF plus
  étiré est contenu dans une page à la borne, jamais refusé : c'est l'import, dans l'interface, qui choisit une
  taille à la borne avant d'écrire (lot 4). La valeur haute est à confirmer au lot 2 (voir « Ce qui n'a pas été
  vérifié »).
- **Qui reçoit une taille** : une page créée depuis un PDF dont les proportions ne sont pas celles d'un A4 en
  portrait, à 2 unités près. Une page de PDF en A4 portrait reste sans `size` : son carnet garde son schéma, et
  les versions d'avant continuent de le modifier (§ 4).
- **Le carnet n'a pas de format à lui.** Aucun champ ne s'ajoute à sa racine. Ce que deviennent les pages
  vierges est au § 6.
- **Le cœur valide la forme et les bornes** (`content::validate`, amendement du 8 décembre 2026) : deux nombres
  finis et strictement positifs, une hauteur de 354 à 2 828 unités, ou pas de champ. Il refuse, il ne corrige
  pas ; il ne calcule aucune autre géométrie (ADR 0006).
  - La règle ne vaut que pour **ce qu'on demande d'écrire sur l'appareil** (interface, commandes, version
    restaurée). Un contenu **reçu** n'est jamais refusé : mise à jour du journal d'un autre appareil,
    synchronisation, archive, corbeille. Le refuser arrêterait chaque passage de synchronisation sur ce carnet,
    sans rien protéger.
  - Une taille refusée **que la page porte déjà** est tolérée telle quelle : l'interface renvoie les champs de
    chaque page à chaque enregistrement, et le carnet doit rester modifiable. La changer pour une autre taille
    refusée reste interdit.
- **L'interface lit la taille par une seule fonction**, qui rend la page en unités et en points ; un test
  refuse l'usage direct de la hauteur fixe ailleurs, comme un test refuse déjà les couleurs en dur.

Ce que ce choix fait à l'existant :

- **encre déjà tracée** : rien, aucune coordonnée ne change ;
- **épaisseurs** : elles restent en unités, donc identiques à l'écran d'une page à l'autre au même zoom ;
- **alignement** : le fond et l'encre partagent le repère de la page. Remplir la page, c'est donner à la page
  la hauteur du cadre que le PDF occupait déjà.

### 2. Les carnets existants

- **Rien n'est converti d'office.** Un carnet existant garde ses pages sans `size` : même géométrie, même
  rendu. Les essais actuels de `pdfBackground.test.ts` restent tels quels et en sont la preuve.
- **Une action à lancer soi-même**, « Ajuster les pages au PDF », sur une page ou sur tout le carnet. Elle
  concerne les pages dont le PDF est en paysage, celles qui sont « contenues en haut ».
- **Règle pour l'encre : rien ne bouge.** La page est raccourcie à la hauteur de son PDF, et c'est tout
  (constat, fait n° 1). Ni tracé, ni image, ni zone de texte, ni décoration n'est réécrit.
- **Une page qui porte quelque chose sous son PDF est laissée telle quelle** : des notes prises dans la bande
  libre sortiraient de la page. Le compte rendu dit combien de pages ont été ajustées et combien ont été
  laissées, et pourquoi.
- **Avant** : une version « avant une conversion » du carnet (`VersionOrigin::BeforeConvert`, ADR 0018).
  **Après** : l'action inverse, « Revenir à une page A4 », retire `size` et rend la page exactement comme
  avant, puisque rien d'autre n'a changé.
- **Par où** : l'interface, par l'enregistrement ordinaire. Savoir si une zone de texte dépasse demande de
  mesurer son texte, ce que seule l'interface sait faire (`textMeasure.ts`). Pour la synchronisation, c'est une
  modification ordinaire d'un seul champ de la page : deux appareils qui ajustent la même page convergent, et
  un tracé ajouté ailleurs au même moment garde sa place.
- **Les pages en portrait d'un autre format** (Letter, par exemple) ne sont pas converties par cet ADR. Leur
  encre devrait être déplacée (de 60 unités pour une page Letter) ou agrandie (pour un PDF plus étroit qu'un
  A4), donc chaque tracé réécrit. Pour Yjs, un tracé réécrit est retiré puis réinséré
  (`ynotebook.rs:121-176`) : un tracé ajouté au même moment sur un autre appareil resterait à l'ancienne place.
  Le gain, lui, est faible : deux bandes de 60 unités pour une page Letter.

### 3. Migration

**Aucune.** L'absence de `size` vaut « A4 en portrait », et le champ se range dans `meta`, que le cœur garde
tel quel : ni table, ni colonne, ni réécriture des carnets. Aucun carnet existant ne change de schéma.

- Ce qui se teste à la place, sur la base v0.1 réelle (`crates/inkoi-core/tests/migrations.rs`) : après
  ouverture par la nouvelle version, chaque ligne de `notebook_pages` et le schéma de chaque carnet sont ceux
  d'avant.
- La seule écriture sur des carnets existants est l'action du § 2 : lancée par l'utilisateur, précédée d'une
  version, réversible.
- Si #564 a besoin de la hauteur des pages sans lire leur `meta` (§ 7), une colonne s'ajoutera alors à
  `notebook_pages`. Ce sera une migration d'ajout seul, recalculable depuis `meta`, qui suivra les règles
  habituelles : transaction, sauvegarde avant, essai sur la base v0.1.

### 4. Synchronisation et versions d'avant

Ce qui s'ajoute au format synchronisé :

| Élément                                              | Changement                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| Champ `size` d'une page                              | Nouveau, dans les champs de la page (état Yjs de la page, contenu de la version) |
| Schéma d'un carnet                                   | 3 dès qu'une de ses pages porte `size` ; 2 sinon, comme aujourd'hui              |
| Fichiers du journal de ce carnet                     | Format 3 pour tous ses états : celui du carnet et celui de chacune de ses pages  |
| En-tête du coffre, versions de pages, pièces jointes | Inchangés                                                                        |

Ce qu'une version d'avant ferait sans garde-fou : son cœur garderait `size`, son interface aussi, mais elle
dessinerait la page en A4, et laisserait écrire. Sur une page en paysage, un tracé posé dans la bande du bas
tomberait hors de la page des autres appareils ; sur une page d'un autre format, l'encre serait décalée du
fond. Le garde-fou reprend donc les deux moitiés de l'ADR 0020 § 7.

- **Schéma 3 du carnet.** Une version qui reçoit un schéma plus récent que le sien ouvre la page en lecture
  seule et refuse de l'écrire (`src/lib/pageKinds.ts:27-29`, `crates/inkoi-core/src/store.rs:788-790`). Cette
  moitié couvre un carnet que l'ancien appareil ne tient pas en Yjs : un carnet nouveau pour lui, ou reçu par
  une archive.
- **Format 3 du journal.** Pour un carnet qu'elle tient en Yjs, donc tout carnet déjà synchronisé, une version
  d'avant garde son schéma local. C'est le journal qui doit s'arrêter devant elle : elle lit au plus le
  format 2 (`crates/inkoi-sync/src/journal.rs:63`), pas le 3. Elle ne reçoit alors ni les pages à taille
  propre, ni rien de ce qui suit dans ce carnet. Ses autres pages se synchronisent normalement.
- **Tout le carnet passe au format 3**, l'ordre de ses pages compris, et pas seulement les pages concernées.
  Une version d'avant qui recevrait l'ordre sans les pages retirerait de cet ordre, à son premier
  enregistrement, les pages qu'elle n'a pas pu lire (`ynotebook.rs:126-150` et `:483-508`).
- **Posé par le cœur**, à l'écriture, d'où qu'elle vienne (éditeur, import, synchronisation, version
  restaurée, corbeille) : `content::schema_after` fait passer un carnet à 3 dès que le contenu écrit porte une
  page avec `size`, et `ydoc::update_format` en déduit le format du journal. Un carnet neuf naît au schéma 2.
- **Il ne redescend pas** quand la dernière page à taille propre disparaît : une version (ADR 0018) peut
  encore la porter, et un journal passé au format 3 y reste.
- **Fusion.** Entre les schémas 2 et 3, la forme du carnet ne fait que gagner un champ : le schéma se fusionne
  au plus grand, comme celui des documents. Un carnet reçu au schéma 1 reste converti d'abord
  (`store.rs:1020-1027`). C'est l'hypothèse écrite à l'ADR 0020 § 7, respectée.
- **Avant toute écriture.** Aucune page ne reçoit de `size` tant que le garde-fou n'est pas en place : le
  lot 1 précède tous les autres.

Ce que cela coûte, sur un appareil resté en arrière et tant qu'Inkoi n'y est pas mis à jour :

- **lecture seule** pour un carnet qu'il ne tient pas en Yjs. L'aperçu le dessine en A4 : une page en paysage
  y est juste, avec sa bande vide ; une page d'un autre format y montre son fond décalé de l'encre, à
  l'affichage seulement ;
- **copie figée** pour un carnet déjà synchronisé : il reste tel qu'il était avant la première page à taille
  propre, encore modifiable. Ce qu'on y écrit arrive chez les autres et fusionne. Rien ne le dit sur le
  carnet ; les réglages de synchronisation comptent des « versions d'une version plus récente d'Inkoi » ;
- **c'est tout le carnet** qui est figé ou en lecture seule, ses pages A4 comprises : le schéma est celui du
  carnet ;
- un tracé écrit sur la copie figée, sous le PDF d'une page ajustée ailleurs (§ 2), arrive hors de la page sur
  les appareils à jour. Il n'est pas perdu : « Revenir à une page A4 » le remontre ;
- **le carnet reçu au schéma 3 reste entier dans le JSON de sa page** (amendement du 8 décembre 2026, relevé
  par l'essai du lot 1) : la version d'avant ne le range pas, et la table `notebook_pages` peut garder ses
  pages d'avant, que plus rien ne lit. Une fois Inkoi à jour, ses pages sont rangées à l'ouverture de la base,
  après une sauvegarde, avec les précautions de l'ADR 0020 § 7 (essai à blanc, rien de rangé sans sauvegarde,
  base ouverte quoi qu'il arrive) ; le JSON de la page fait foi, jusqu'aux tracés. Tant que ce rangement n'a
  pas pu se faire, le carnet se lit avec tous ses tracés et sa première écriture le range.

**Version publiée entre le lot 1 et le lot 2** (amendement du 8 décembre 2026). Le lot 1 apprend le schéma 3
au cœur, et le lot 2 apprend à l'interface à dessiner une page à sa taille. Entre les deux, une interface qui
se fierait au seul schéma du cœur ouvrirait un carnet au schéma 3 dans son éditeur, toutes ses pages dessinées
en A4, et laisserait écrire : exactement ce que le garde-fou empêche chez une version d'avant.

- L'interface garde donc, à côté du dernier schéma que le cœur sait ranger, **le dernier qu'elle sait
  dessiner** (`drawnSchema`, `src/lib/pageKinds.ts`) : 2 pour un carnet tant que le lot 2 n'est pas là. Un
  carnet au schéma 3 s'ouvre **en lecture seule**, par l'écran des pages d'une version plus récente (aperçu,
  invitation à mettre Inkoi à jour) ; aucun éditeur ne s'ouvre, donc rien ne s'y écrit.
- **Le cœur n'est pas concerné** : il reçoit, range, fusionne et synchronise ces carnets, et le schéma qu'il
  annonce reste 3. Seul l'éditeur ne s'ouvre pas.
- **Le lot 2 lève cette lecture seule**, quand l'interface lit `size`.
- **Les exports** d'une version intermédiaire sortiraient une page à taille propre en A4 : une sortie fausse,
  sans écriture. Aucune garde n'y est ajoutée ; le lot 3 les met à la taille de chaque page.

Trois autres voies sont écartées. Passer le coffre au format 3 arrêterait toute synchronisation des anciens
appareils, pour toutes leurs pages. Ne rien écrire tant que tous les appareils ne sont pas à jour demande de
connaître la version de chacun, ce que le coffre ne dit pas. Se passer de garde-fou laisserait une version
d'avant écrire hors de la page ou à côté du fond.

### 5. Conséquences écran par écran

| Écran ou fonction             | Ce qui change                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Page (`NotebookPageView`)     | Sa hauteur et celle de ses canevas viennent de la taille de la page. La largeur, l'échelle et la conversion du pointeur en unités ne changent pas                                                                                    |
| Fond PDF (`PdfLayer`)         | Placé par `pdfFrame` avec la taille de la page. Les liens d'un PDF (#562) se placent par la même fonction                                                                                                                            |
| Défilement et virtualisation  | Une table des positions, construite une fois depuis les `meta` déjà chargés à l'ouverture. Pages à l'écran et page en cours par recherche dichotomique ; « aller à une page » par lecture de la table                                |
| Zoom, ajustement à la largeur | Inchangés : toutes les pages ont la même largeur, donc la même échelle. Une page en paysage tient entière sur un écran en paysage                                                                                                    |
| Miniatures (`PageStrip`)      | Même largeur, hauteur selon la page. La bande monte encore toutes ses miniatures : sa virtualisation relève de #564, avec la même table                                                                                              |
| Lasso                         | Inchangé : il travaille en unités, dans la page                                                                                                                                                                                      |
| Collage, images, décorations  | Posés et ramenés dans la page d'après sa hauteur. Un collage plus haut que la page d'arrivée se cale en haut, sans être réduit                                                                                                       |
| Zones de texte                | Inchangées : position et taille en unités. Le format enrichi de #565 est indépendant                                                                                                                                                 |
| Export PDF                    | Chaque page à sa taille en points. pdfmake (0.3.13) ne change que l'orientation d'une page à l'autre, pas sa taille : l'assemblage final passe par pdf-lib, qui sert déjà aux carnets annotés                                        |
| Export SVG                    | Pages l'une sous l'autre, à la même largeur, chacune à sa hauteur                                                                                                                                                                    |
| Export HTML et impression     | Une page par feuille, ajustée à la feuille, en paysage pour une page plus large que haute. Sans page à taille propre, la sortie est celle d'aujourd'hui                                                                              |
| Comparaison de versions       | Miniatures à la taille de chaque page. Restaurer une version rend à la page sa taille avec son encre : les deux sont dans le même morceau                                                                                            |
| Recherche                     | Rien : le contenu d'un carnet n'est pas indexé                                                                                                                                                                                       |
| Cœur                          | Les comparaisons « schéma égal à 2 » deviennent « schéma de carnet rangé » (`notebook_pages.rs:80`, `:124`, `:157`, `ynotebook.rs:391-396`, `versions.rs:746`) : sans cela, un carnet au schéma 3 ne serait plus rangé page par page |
| Journal et modèles            | Inchangés : leurs pages sont des A4 en portrait, sans `size`                                                                                                                                                                         |
| Moteur de démonstration       | Mêmes règles que le cœur pour le schéma (`demo.ts:1443`, `demoSchema.ts`), et un carnet d'exemple avec une page en paysage, pour les captures                                                                                        |

**Dimensions physiques de l'export SVG** (décidé par l'auteur le 10 décembre 2026, à la relecture du lot 3) : le
SVG prend la largeur de la page la plus large du carnet, et la hauteur à la même échelle. Un carnet tout en A4
garde ses 210 mm de large ; un carnet qui a une page en A4 paysage en prend 297.

### 6. Pages vierges et papiers

- **Une page vierge prend la taille de la page qu'elle suit**, comme elle prend déjà son papier
  (`notebookPages.ts:78-89`). Dans un carnet sans PDF, c'est un A4 en portrait, comme aujourd'hui. Dans un
  planificateur en paysage, c'est une page en paysage. C'est la lecture retenue de « les pages vierges
  gardent celles du carnet » (#563) ; l'autre lecture, « toujours un A4 en portrait », est écartée
  (décision 3).
- **Le papier d'une page à taille propre** se dessine à sa taille : les fonctions le savent déjà
  (`paper.ts:406-422`). Lignes, quadrillages et points gardent leur pas en unités, donc le même écartement à
  l'écran sur toutes les pages.
- **Un papier fait de cadres** doit suivre la hauteur. Le storyboard dessine toujours trois rangées
  (`paper.ts:271-299`), qui dépassent d'une page de 707 unités : il en dessinera autant que la page en
  contient, comme le font déjà les portées et les hexagones.
- **Une page que son PDF remplit** ne montre plus son papier. Le choix du papier y est désactivé, avec son
  motif en info-bulle.
- Les aperçus du sélecteur de papier restent en A4 : ce sont des échantillons.

### 7. Ce que cela prépare

- **Import GoodNotes (#559 à #561).** Chaque page importée porte son fond PDF, donc sa taille en points, et
  reçoit `size` par la règle du § 1. Les tracés (#560) se convertissent par une seule multiplication,
  `1000 / size.width`, pour les points comme pour les épaisseurs. Ordre conseillé : les lots 1 à 3 avant #560,
  pour que l'encre soit calculée une seule fois dans le repère final. Si #559 arrive plus tôt, ses pages en
  paysage sont des pages « contenues en haut », que l'action du § 2 ajuste ensuite sans toucher à l'encre.
- **Carnets de 2 000 pages (#564).** La taille vient avec le `meta` que l'ouverture lit déjà : aucun PDF n'est
  ouvert et aucune page n'est parcourue de plus pour connaître les hauteurs. La table des positions se
  construit en un passage sur des nombres déjà en mémoire, puis se lit par recherche dichotomique. Deux parcours de
  toutes les pages existent déjà et restent à mesurer par #564 : la lecture de tous les `meta` à l'ouverture,
  et leur relecture à chaque enregistrement (`notebook_pages.rs:236-242`). Si #564 charge les pages par
  fenêtre, il lui faudra la somme des hauteurs sans les `meta` : c'est la colonne évoquée au § 3.
- **Liens d'un PDF (#562)** et **plan, signets, aller à une page (#566)** : les zones de lien se placent par
  `pdfFrame`, et tout saut vers une page passe par la table des positions. Aucun des deux ne doit multiplier
  un numéro de page par une hauteur fixe.
- **Zones de texte enrichies (#565)** : si elles demandent aussi un garde-fou, elles prennent le schéma
  suivant, ou partagent le 3 si elles sortent dans la même version. La règle « ne fait qu'ajouter à la forme »
  vaut pour les deux.

## Conséquences

- Un PDF en paysage importé après cet ADR remplit sa page. Un carnet existant ne change pas tant que
  l'utilisateur ne lance pas l'action du § 2.
- La disposition « une diapositive, des notes dessous » n'est plus créée par l'import. Les pages qui l'ont
  déjà la gardent. L'import ne la propose plus (décision 8).
- Un carnet qui reçoit une page à taille propre ne peut plus être modifié par une version d'avant, en entier
  (§ 4). Un carnet dont toutes les pages sont en A4 portrait n'est pas concerné.
- Le critère d'acceptation « migration en transaction, précédée d'une sauvegarde » de #563 n'a plus d'objet :
  il n'y a pas de migration. Il est remplacé par l'essai du § 3.
- `docs/ARCHITECTURE.md` (« Carnets de plusieurs pages », « PDF à annoter ») et `docs/SYNC-FORMAT.md` (§ 4 et
  § 5 : schéma 3 des carnets, format 3 du journal) sont mis à jour dans les lots qui changent le code.
- Dimensions libres (option B) : toujours possibles plus tard, par un nouveau schéma. Cet ADR ne les prépare
  pas.

## Découpage

Une PR par lot, chacune relisible seule. Les tickets seront ajoutés à `scripts/github/backlog.mjs` et à la
ROADMAP après l'acceptation.

1. **Garde-fou** (cœur et synchronisation). Validation de `size`, schéma 3 des carnets, format 3 du journal,
   fusion du schéma, carnets au schéma 3 rangés page par page, types générés, moteur de démonstration. Rien
   n'écrit encore `size`. À l'écran, une seule chose : un carnet au schéma 3 s'ouvre en lecture seule (§ 4,
   « Version publiée entre le lot 1 et le lot 2 »).
   - Tests : un essai sur le code d'avant, comme aux lots M1.1 et M1.6 de l'ADR 0020, pour constater ce que
     fait une version actuelle ; trois appareils dont un resté en arrière
     (`crates/inkoi-sync/tests/`) ; le schéma ne redescend pas ; corbeille, archive et versions gardent
     `size` ; base v0.1 inchangée (§ 3).
   - Mesures (`perf --run`) : ouverture du carnet de 200 pages, enregistrement d'un tracé, passage de
     synchronisation sans changement, avant et après.
   - **Résultat de l'essai sur le code d'avant** (8 décembre 2026, commit `84ef55a`, version 0.2.0-beta.11 ;
     `crates/inkoi-sync/tests/fixtures/sonde_taille_avant.rs`) : la lecture du § 4 est confirmée sur chaque
     point.
     - Sans garde-fou, le cœur d'avant garde `size`, accepte n'importe quelle valeur, laisse le carnet au
       schéma 2 et ses journaux au format 1 : un tracé posé à 1 200 unités sur une page en paysage arrive
       chez l'autre appareil.
     - Carnet nouveau pour l'appareil d'avant, reçu au schéma 3 : lecture seule, écriture refusée
       (`readOnlyContent`), passages suivants calmes, corbeille et retour sans perte.
     - Carnet qu'il tient en Yjs, journaux au format 3 : il garde le schéma 2 et sa copie, compte trois
       journaux arrêtés (`newer`) à chaque passage sans rien renvoyer ; le tracé qu'il écrit ensuite (format 1)
       fusionne chez l'appareil à jour, qui garde ses pages, ses tracés et `size`.
     - Ordre des pages laissé au format 1, seule la page à taille propre au format 3 : l'appareil d'avant
       reçoit l'ordre sans la page, écrit, et la page disparaît de l'ordre chez l'appareil à jour. « Tout le
       carnet passe au format 3 » est donc nécessaire.
     - **Ce que le § 4 ne disait pas** : le carnet reçu au schéma 3 par l'appareil d'avant reste entier dans le
       JSON de sa page. S'il le tenait déjà sans Yjs, la table `notebook_pages` garde en plus ses pages d'avant,
       que plus rien ne lit. Une fois Inkoi à jour, l'interface lirait les tracés dans la table, les anciens,
       et un enregistrement les garderait. Le lot 1 range donc ces carnets à l'ouverture de la base, après une
       sauvegarde, comme l'ADR 0020 le fait pour les lignes d'une base (`settle_inline_notebooks`), et avant
       toute écriture s'il n'a pas pu le faire.
2. **Géométrie à l'écran** (lecture seule de `size`). Fonction unique de taille, page, fond PDF, table des
   positions, défilement, miniatures, collage et pose d'objets, comparaison de versions, carnet d'exemple du
   moteur de démonstration. **Lève la lecture seule du carnet au schéma 3** posée au lot 1 (`drawnSchema`,
   `src/lib/pageKinds.ts`), une fois l'éditeur capable de dessiner chaque page à sa taille.
   - Tests : fonctions pures (taille, cadre du PDF, table et recherche) ; une page existante en paysage avec
     de l'encre rend le même SVG qu'avant le lot ; test qui refuse la hauteur fixe hors de son module.
   - Mesures : défilement rapide du carnet de 200 pages (tâches longues), latence du trait avec l'outil du
     mode développeur, construction de la table pour 2 000 pages ; taille maximale d'un canevas sur iPad.
   - Captures à 1 280 px et à 390 px, en clair et en sombre.
   - **Résultat du lot 2** (9 décembre 2026) :
     - Une seule fonction lit la taille (`pageSize`, `src/features/ink/pageSize.ts`), et la hauteur d'un A4
       n'est écrite que là. L'essai `pageSize.guard.test.ts` refuse `PAGE_HEIGHT`, `1414` et `1.414` ailleurs,
       ainsi qu'un appel de `pdfFrame` ou d'`outsideFrame` sans la taille de la page. Ses exceptions sont
       nommées, avec leur nombre de lignes : les trois exports laissés au lot 3 (`export/svg.ts`,
       `export/html.ts`, `export/pdf.ts`), le réexport de `strokes.ts` que `pdfBackground.test.ts` (gelé par
       le § 2) lit encore, et les vignettes du sélecteur de papier.
     - Écrans passés à la fonction : page et ses canevas, papier, fond PDF et liens du PDF, table des
       positions (`pageTable.ts` : pages montées, page en cours, « aller à une page », page sous le stylet),
       miniatures, collage et pose d'objets, comparaison de versions, carnet d'exemple de la démonstration.
       La lecture seule du carnet au schéma 3 est levée (`drawnSchema`).
     - Ce qui reste un A4 jusqu'au lot 3 : les feuilles des exports (PDF, SVG, HTML, impression), et avec eux
       l'aperçu d'une version et celui d'une page en lecture seule, qui passent par l'export HTML. Le dessin
       d'une page que les exports partagent avec l'écran (`notebookPageSvgBody`) est déjà à la taille de la
       page : une page en paysage y est donc bien proportionnée, en haut d'une feuille A4. Une page qui
       porte une taille ne peut venir, avant le lot 4, que d'une version plus récente sur un autre appareil,
       d'une archive ou d'un contenu écrit à la main.
     - Une taille hors bornes, que le cœur tolère sur un contenu reçu (§ 1), est **dessinée à la borne** :
       la page garde `size` tel quel, rien n'est corrigé dans le contenu. Un `size` mal formé est lu comme
       l'absence de taille. Ces deux lectures ne sont pas dans le § 1 : elles sont à confirmer ou à amender.
     - Mesures (`docs/PERFORMANCE.md`, « Pages de carnet dessinées à leur taille ») : table de 2 000 pages
       construite en 0,4 à 0,5 ms et jamais reconstruite par un tracé ; défilement et tracé dans les mêmes
       plages qu'avant le lot. Plus grand canevas : voir « Ce qui n'a pas été vérifié ».
3. **Exports et impression.** PDF à la taille de chaque page, SVG, HTML, impression.
   - Tests : tailles des pages du PDF produit, relues par pdf-lib ; un carnet sans page à taille propre donne
     la même sortie qu'avant le lot.
   - **Résultat du lot 3** (10 décembre 2026) :
     - Chaque export pose une page par feuille, à la taille de la page, d'après une seule liste (`notebookSheets`,
       `export/svg.ts` : le dessin et la `pageSize` de chaque page). Le garde-fou n'a plus d'exception dans les
       exports.
     - **PDF** : la définition pdfmake dessine chaque page à sa taille en points, en haut à gauche d'une feuille
       qui les contient toutes ; puis pdf-lib ramène chaque feuille à sa page (`export/pdfSheets.ts`) : le
       dessin est descendu à l'origine par une translation, et la boîte (`MediaBox`) devient
       `[0 0 largeur hauteur]`, sans rien redessiner. Une boîte qui ne part pas de l'origine, essayée d'abord,
       est valide mais rendue blanche par `sips`, l'outil de conversion de macOS (relecture du lot). Le carnet annoté, que pdf-lib assemblait déjà, crée
       chaque page à sa taille et y reprend ce rectangle de la feuille. Un carnet sans page à taille propre ne
       passe pas par pdf-lib : son PDF est celui de pdfmake, comme avant.
     - **SVG** : pages l'une sous l'autre, 40 unités entre deux. Dimensions physiques, écrites au § 5 après la
       relecture : la largeur de la page la plus large (297 mm pour un A4 en paysage), la hauteur à la même
       échelle ; un carnet tout en A4 garde ses 210 mm.
     - **HTML et impression** : un `<svg>` par page, au `viewBox` de la page ; à l'impression il occupe une feuille
       A4 et s'y ajuste, centré. Une page plus large que haute prend une feuille en paysage par une page nommée
       de CSS (`@page landscape`), ajoutée au seul carnet qui en a une. L'aperçu d'une version et la page en
       lecture seule suivent : ils passent par cet export.
     - **Même sortie qu'avant** : quatre carnets sans page à taille propre, relevés sur `main` avant le lot (SVG,
       HTML, définition pdfmake, opérations de dessin du PDF produit et du PDF annoté), sortent à l'identique ;
       le PDF de pdfmake est rendu tel quel, à l'octet près hors dates et identifiant.
     - Mesures (`docs/PERFORMANCE.md`, « Exports d'un carnet à la taille de chaque page ») : sur le carnet de
       200 pages, l'étape pdf-lib d'un carnet sans fond PDF coûte 236 à 296 ms pour un export de 17,2 à 18,1 s
       (pdfmake) ; l'export entier, avec ou sans fond PDF, ne se distingue pas d'avant le lot.
4. **Écriture.** L'import d'un PDF pose `size`, une page vierge prend la taille de sa voisine, papiers à la
   taille de la page, choix du papier désactivé sur une page remplie par son PDF.
   - Tests : opérations pures de `notebookPages.ts` ; papiers à 707 unités de haut.
   - Captures, dont un planificateur en paysage sur un écran en paysage.
   - **Résultat du lot 4** (17 décembre 2026) :
     - **Deux fonctions écrivent `size`**, dans le module qui la lit (`pageSize.ts`) : `sizeForPdf` pour la page
       créée depuis une page de PDF, `sizeToCopy` pour la page vierge. Tout PDF passe par `insertPdfPages`
       (import en carnets des Réglages, bouton PDF, PDF déposé) et toute page vierge par `insertPage` ; carnet
       neuf, modèles, journal et carnet converti du schéma 1 ne posent aucune taille.
     - **Import** : la taille affichée de la page du PDF, rotation comprise, toujours (décision 8). Une page aux
       proportions d'un A4 en portrait reste sans `size` et s'écrit comme avant le lot, au caractère près
       (relevé pris sur `main`, `notebookWrites.before.test.ts`) : son carnet reste au schéma 2.
     - **Page vierge** : la taille de la page qu'elle suit (la dernière quand on ajoute à la fin), dans un objet
       à elle.
     - **Papiers** : le storyboard dessine autant de rangées que la page en contient (trois sur un A4, une sur
       un A4 en paysage) ; sur un A4, les seize papiers sortent au caractère près comme avant.
     - **Choix du papier** : éteint sur une page que son PDF remplit, atteignable au clavier, son motif en
       info-bulle, en description pour un lecteur d'écran et en message à l'appui.
     - **Toujours acceptée par le cœur** : une suite de cas est lue des deux côtés
       (`crates/inkoi-core/tests/fixtures/pdf_page_size_cases.json`), et ce que l'interface écrit après un
       import et une page vierge (`importedPdf.json`) est rejoué par le cœur et entre deux appareils
       (`crates/inkoi-sync/tests/notebook_pdf_sizes.rs`). Le moteur de démonstration refuse désormais les
       mêmes tailles que le cœur.
     - **Ce que le lot précise, et que cet ADR ne disait pas** (à confirmer ou à amender, comme les lectures du
       lot 2) :
       - « À 2 unités près » (§ 1) est compté depuis la hauteur de la page sans taille, 1 414 unités, bornes
         comprises : de 1 412 à 1 416. Un A4 arrondi au point (595 × 842, 1 415,1 unités) et un A3 (1 414,1)
         restent sans taille ; un A5 (148 × 210 mm, 1 418,9 unités) et un B5 en reçoivent une.
       - « Une page à la borne » (§ 1) est la plus petite page à la borne qui contient le PDF **à sa taille
         réelle** : un PDF trop haut garde sa hauteur et reçoit une page plus large que lui, où il est centré ;
         un PDF trop large garde sa largeur et reçoit une page plus haute, où il est posé en haut. Le côté
         calculé est arrondi au centième de point, vers le haut : arrondi au plus proche, il repasserait la
         borne pour certaines tailles. L'autre lecture, garder la largeur du PDF et réduire celui-ci dans une
         page de 2 828 unités, change son échelle à l'export.
       - Une page vierge qui suit une page à la taille hors bornes (tolérée sur un contenu reçu, § 1) prend la
         taille **dessinée**, à la borne (lecture du lot 2) : elle a la hauteur de sa voisine à l'écran, et le
         carnet s'enregistre. Après une page à la taille illisible, lue comme un A4, elle n'en reçoit aucune.
       - « Une page que son PDF remplit » (§ 6) : plus aucune bande de papier de plus d'une demi-unité autour
         du PDF, la règle que les exports suivent déjà. Une page partiellement remplie (PDF en paysage
         d'avant le lot, posé en haut d'un A4 ; PDF plus étiré que les bornes ; PDF à une ou deux unités d'un
         A4) garde son papier dans les bandes libres, et son choix.
       - « Un papier fait de cadres doit suivre la hauteur » (§ 6) a été appliqué à la page Cornell aussi : son
         résumé de 260 unités remontait au-dessus de l'en-tête sur une page de moins de 380 unités ; il prend
         au plus la moitié de la place sous l'en-tête. Sur une page trop basse pour un cadre (moins de 488
         unités), le storyboard ne garde que son en-tête.
     - Mesures (`docs/PERFORMANCE.md`, « Écriture de la taille des pages ») : import d'un PDF fabriqué de 200
       pages en paysage, ouverture et défilement dans les mêmes plages qu'avant le lot ; la colonne des pages
       est moitié moins haute.
5. **Pages existantes.** Actions « Ajuster les pages au PDF » et « Revenir à une page A4 », version d'avant,
   compte rendu, textes dans les trois langues.
   - Tests : une page avec des notes sous le PDF est laissée ; aller et retour rendent la page à l'identique ;
     deux appareils qui ajustent la même page convergent.

Les lots 1 à 3 précèdent le lot 4 : aucune page à taille propre n'est écrite sans le garde-fou, ni avant que
chaque écran et chaque export sache la lire. Le lot 5 ne dépend que des lots 1 et 2 pour son code, mais sort
après le lot 3.

## Décisions prises à l'acceptation

L'auteur a accepté l'ADR le 7 décembre 2026 avec les réponses proposées aux neuf questions restées ouvertes.

1. Repère : **largeur de 1000 unités et hauteur variable**, plutôt que des dimensions libres.
2. Qui porte la taille : **la page seule**, sans format du carnet ni exception par page.
3. Page vierge ajoutée après une page en paysage : **comme la page qu'elle suit**, plutôt que toujours un A4
   en portrait. C'est le seul point où l'ADR s'écarte de la lettre de #563 (« les pages vierges gardent celles
   du carnet ») : la lecture du § 6 est désormais une décision de l'auteur.
4. PDF en A4 portrait : **page sans taille propre**. Son carnet reste modifiable par les versions d'avant.
5. Pages en paysage déjà importées : **une action à lancer soi-même**, ni d'office à la mise à jour, ni jamais.
6. Page en paysage avec des notes sous le PDF : **laissée telle quelle**, plutôt qu'ajustée avec ses notes hors
   de la page.
7. Pages existantes en portrait d'un autre format (Letter) : **laissées**, sans déplacer leur encre.
8. Import d'un PDF en paysage : **toujours à la taille du PDF**, sans choix « avec de la place pour les
   notes ».
9. Versions d'avant : **la copie figée d'un carnet déjà synchronisé est acceptée**, comme pour les documents de
   l'ADR 0020, plutôt que d'attendre que tous les appareils soient à jour.

### Amendement des § 1 et § 4, après le lot 1

Le lot 1 (PR 641) a proposé deux amendements le 8 décembre 2026, et sa relecture a soulevé un troisième point.
L'auteur a tranché les trois le même jour (« Oui, les trois »).

1. **Bornes de `size` dans le cœur : gardées.** Le § 1 disait « le cœur valide la forme » ; il valide aussi
   les bornes, pour ce qu'on demande d'écrire sur l'appareil. Un contenu reçu n'est jamais refusé, et une
   taille refusée que la page porte déjà est tolérée. L'import borne avant d'écrire (§ 1).
2. **Rangement des carnets gardés entiers à l'ouverture : gardé.** L'essai sur le code d'avant a montré qu'un
   carnet reçu au schéma 3 par une version d'avant reste entier dans le JSON de sa page ; il est rangé une
   fois Inkoi à jour, après une sauvegarde (§ 4, « Ce que cela coûte »).
3. **Version publiée entre le lot 1 et le lot 2 : lecture seule dans l'interface.** Un carnet au schéma 3 ne
   s'ouvre pas dans l'éditeur tant que l'interface ne sait pas dessiner une page à sa taille (§ 4). Le lot 2
   lève cette lecture seule.

## Ce qui n'a pas été vérifié

- **Le comportement d'une version d'avant** (§ 4) était établi par lecture du code, pas par un essai. L'essai a
  été fait au lot 1, sur le code d'avant (« Découpage », lot 1) : il confirme le § 4 et y ajoute le rangement
  des carnets gardés entiers. La relecture du lot 1 a fait une vraie mise à jour : une base écrite par le code
  d'avant, qui avait reçu deux carnets au schéma 3, rouverte par le code du lot. Reste non vérifié : l'arrivée
  partielle des fichiers du coffre (un ordre des pages sans l'état d'une page ; une version de page sans son
  journal, qui défait un renommage fait ailleurs au même moment).
- **La taille maximale d'un canevas** dans la WebView de l'iPad (ADR 0009) et sous WebKitGTK. La borne haute
  de 2 828 unités en dépend. Au zoom maximal, une page A4 demande déjà un grand canevas ; rien dans le dépôt ne
  dit si une limite est atteinte aujourd'hui. **Mesuré au lot 2 dans Chromium seulement** (Chromium 158,
  conteneur Linux, rendu logiciel ; `docs/PERFORMANCE.md`) : dans la disposition ordinaire (zone de 1 000 px),
  une page de 2 828 unités au zoom de 300 % se dessine aux densités 1, 2 et 3 (jusqu'à 9 000 × 25 452 px).
  En pleine largeur (échelle 1,4), la même page à la densité 3 demanderait 12 600 × 35 633 px, plus que la
  surface qu'un canevas de Chromium peut avoir (268 435 456 px) ; à l'échelle 1,274, l'onglet se ferme faute de
  mémoire dès un A4 à la densité 3, avant le lot comme après. Le lot 2 ne plafonne pas la résolution des
  canevas. Restent non mesurés : WebKit sur iPad et sur macOS, WebKitGTK, et la mémoire d'un vrai appareil.
  **Ce que le lot 4 y change** (calcul, `docs/PERFORMANCE.md`) : jusqu'à lui, seule une page fabriquée ou
  reçue pouvait être plus haute qu'un A4 ; importer un PDF plus haut qu'un A4 en proportion crée désormais une
  page jusqu'à deux fois plus haute, et ses canevas avec elle. La question laissée ouverte au lot 2 devient
  donc atteignable par un geste ordinaire ; le lot 4 ne plafonne toujours rien. Une page en paysage, elle,
  demande des canevas moitié moins grands qu'avant.
- **L'impression de feuilles d'orientations différentes** dans un même travail : elle repose sur les pages
  nommées de CSS, à essayer dans les trois WebView. À défaut, une page en paysage s'imprime ajustée dans une
  feuille en portrait. **Essayé au lot 3** (`docs/PERFORMANCE.md`) :
  - Chromium 153 (le moteur de WebView2, la WebView de Windows, qui n'a pas été essayée elle-même) : les pages
    nommées tiennent, chaque page en paysage sort sur une feuille A4 en paysage, les autres en portrait.
  - WebKit de macOS 27.3 (la WebView de Tauri sur macOS, imprimée par `WKWebView.printOperation`) :
    `CSS.supports('page', 'landscape')` répond oui, mais l'orientation n'est pas appliquée ; toutes les feuilles
    sortent en portrait. Le WebKit de Playwright (Safari 27.2), qui ne s'imprime pas sans écran, répond oui lui
    aussi, sans propriété `page` dans le style calculé. La solution de repli de l'ADR s'applique donc à WebKit :
    la page en paysage reste dans la largeur d'une feuille en portrait (`max-width`) et s'y ajuste. Sans cette
    règle, ses 297 mm débordaient et WebKit réduisait tout le document, pages A4 comprises : `@supports` ne
    suffit pas à choisir.
  - Restent non essayés : WebKitGTK, la vraie WebView de Windows (WebView2), une vraie imprimante, et la
    feuille blanche que le WebKit de macOS ajoute après chaque page A4 dans l'essai (déjà sur `main`, à
    vérifier dans l'application). **Corrigé par #675** : une page en portrait s'imprime sur
    296,5 mm de haut au lieu de 297 (docs/PERFORMANCE.md).
- **Le repère des tracés de GoodNotes** : l'étude du format (#558) n'est pas faite. Le § 7 suppose des
  coordonnées en points dans la page, ce que l'étude confirmera ou non ; dans tous les cas, la conversion
  reste une mise à l'échelle et un décalage.
- **L'assemblage du PDF par pdf-lib pour un carnet sans fond PDF** : il n'est fait aujourd'hui que pour les
  carnets annotés. Son coût sur un carnet de 200 pages est à mesurer au lot 3. **Mesuré au lot 3** (Mac à
  puce Apple M4 Pro, Chromium 153 sans écran, moteur de démonstration ; `docs/PERFORMANCE.md`) : 236 à 296 ms
  pour ramener les 200 feuilles d'un PDF de 70 Mo à leur page, soit 1,5 % environ des 16,6 à 18,1 s de pdfmake ;
  il ne redessine rien (une translation autour de chaque flux, une boîte à l'origine, 1 ko de plus pour le
  fichier). Il ne se fait que si une page porte sa taille.
- **L'écriture de la taille dans l'application elle-même** (lot 4) : les essais passent par les opérations
  pures, par l'éditeur monté dans jsdom avec le moteur de démonstration, par le cœur et par la synchronisation
  de deux appareils, qui rejouent ce que l'interface écrit ; les mesures et les captures sont prises dans
  Chromium, avec le moteur de démonstration. N'ont pas été essayés : un import dans l'application Tauri (WebKit
  sur macOS et iPad, WebView2, WebKitGTK), un vrai planificateur du commerce, un PDF dont les pages portent une
  boîte de recadrage différente de leur boîte de page (pdf.js rend la taille affichée ; le PDF fabriqué n'a
  qu'une boîte), et la lecture du motif du choix du papier par un vrai lecteur d'écran (VoiceOver, NVDA).
