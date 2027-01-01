# Format d'une sauvegarde GoodNotes (étude #558)

GoodNotes ne documente pas son format. Ce document décrit ce que l'étude de #558 (épique #557) a
établi sur une sauvegarde réelle de l'auteur, restée hors du dépôt : 16 carnets, 4 dossiers,
3 129 pages, 2 057 tracés vivants, 744 images vivantes, 224 éléments supprimés, schémas 24 à 26.
Le lecteur est la crate `crates/inkoi-goodnotes` ; ses essais ne lisent que des carnets fabriqués
par `inkoi_goodnotes::fabrique`.

Chaque champ porte un statut :

- **prouvé** : vérifié sur toute la sauvegarde (compte exact donné), ou par la superposition à un
  export PDF de GoodNotes (voir « Validation ») ;
- **supposé** : cohérent avec tout ce qui a été vu, mais sans preuve directe ;
- **inconnu** : vu, non compris ; le lecteur l'ignore sans rien perdre de ce qu'il rend.

Les numéros sont ceux des champs protobuf. « Réel » est un `float` de 4 octets, « réel double »
un `double`, « entier » un entier variable, « id » un UUID en capitales de 36 caractères.

## 1. Sauvegarde

Une archive ZIP (« Sauvegarde » de GoodNotes) :

| Entrée                      | Contenu                                          | Statut |
| --------------------------- | ------------------------------------------------ | ------ |
| `.goodnotesmeta`            | JSON des dossiers (ci-dessous)                   | prouvé |
| `<dossier>/<nom>.goodnotes` | un carnet ; le chemin donne le dossier et le nom | prouvé |
| `<nom>.goodnotes`           | carnet à la racine                               | prouvé |
| `.DS_Store`                 | fichier de macOS, à ignorer                      | prouvé |

`.goodnotesmeta` :

```jsonc
{
  "items": [{ "path": "Dossier", "symbol": "star", "color": "green" }],
  "compatibilityVersion": 1,
}
```

`symbol` et `color` sont des noms propres à GoodNotes (un nom de symbole, un nom de couleur en
anglais ; exemple fictif ci-dessus). Une autre `compatibilityVersion` est refusée (`parse_meta`).
Les carnets sont des ZIP rangés dans le ZIP : le lecteur demande `Read + Seek`, l'import (#559)
copie donc chaque carnet dans un fichier temporaire (lu en mémoire, le plus gros carnet fait
passer la mémoire du relevé de 18 à 141 Mo).

## 2. Carnet (`.goodnotes`)

Une archive ZIP, toutes ses entrées en « deflate » (4 019 sur 4 019) :

| Entrée                 | Contenu                                                               | Statut  |
| ---------------------- | --------------------------------------------------------------------- | ------- |
| `schema.pb`            | `{ 1: version }` : 24, 25 ou 26                                       | prouvé  |
| `index.events.pb`      | journal d'évènements du carnet (§3)                                   | prouvé  |
| `index.notes.pb`       | enregistrements `{ 1: id, 2: "notes/<id>" }`, dans l'ordre des pages  | prouvé  |
| `index.attachments.pb` | enregistrements `{ 1: id, 2: "attachments/<id'>" }`                   | prouvé  |
| `notes/<id>`           | éléments d'une page (§4) ; fichier vide pour une page sans élément    | prouvé  |
| `attachments/<id>`     | PDF de fond (59 entrées pour 30 fichiers), PNG (268), JPEG 2000 (480) | prouvé  |
| `thumbnail.jpg`        | vignette de la couverture                                             | prouvé  |
| `document.info.pb`     | vide dans les 16 carnets                                              | inconnu |
| `index.search.pb`      | vide dans les 16 carnets (sans doute l'index de l'écriture reconnue)  | supposé |

Un fichier `*.pb` est une **suite d'enregistrements préfixés par leur longueur** (entier variable),
chacun un message protobuf. Une version de `schema.pb` hors de 24 à 26 est refusée.

**Pièces jointes partagées** : dans `index.attachments.pb`, 772 entrées sur 807 nomment le fichier
de leur propre id ; 35 nomment le fichier d'un autre id (supposé : un même fichier servant plusieurs fois). Le
lecteur identifie une pièce jointe par l'id de l'index et la lit par le chemin.

**Unités** : une page mesure, dans le repère des éléments, 11/6 de sa taille en points PDF
(1/132 de pouce par unité) : une page A4 fait 1 091,35 × 1 543,46. Origine en haut à gauche, `y`
vers le bas. Prouvé : rapport de 1,83333 entre la taille déclarée et l'export PDF sur les trois
pages comparées, écart d'aspect inférieur à 10⁻⁴ point.

## 3. Journal du carnet (`index.events.pb`)

Chaque enregistrement est `{ 1: id visé, N: évènement }` : un seul autre champ (prouvé sur les
7 818 enregistrements), dont le **numéro est le type**. Champs communs à presque tous : 10 horodatage (réel double, millisecondes depuis
1970 ; 7 818 évènements datés d'avril 2024 au jour de la sauvegarde, supposé), 11 id de
l'évènement, un grand nombre constant (13, 14 ou 15 selon le type ; supposé : appareil ou compte,
le même dans plusieurs carnets), un compteur croissant (14, 15 ou 16 ; supposé : horloge logique),
et en dernier la version du format.

Un champ **daté** est `{ 1: valeur, 2: version }`, où une version est `{ 1: compteur, 2: acteur }`
(acteur : entier aléatoire de l'appareil). La plus grande version l'emporte (compteur, puis
acteur) : supposé (le cas d'un conflit n'apparaît pas dans la sauvegarde), cohérent avec les 8
renommages vus.

| Type | Rôle                                                                                                                                                                                                                                              | Nombre | Statut               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------- |
| 30   | création du carnet : 1 id, 2 titre daté, 3 id daté (supposé : couverture), 6 `"P"` daté (supposé : orientation de la couverture), 7 id daté, 9 langue (`fr_FR`, `en_US`, `auto`…)                                                                 | 16     | prouvé (1, 2, 9, 10) |
| 31   | nouveau titre : 2 titre daté                                                                                                                                                                                                                      | 8      | prouvé               |
| 6    | pièce jointe : 1 id de l'enregistrement, 2 id du fichier, 5 taille en octets, 6 id du carnet                                                                                                                                                      | 807    | prouvé               |
| 2    | **papier** d'une page : 2 id, 4 pièce jointe de fond (id d'un évènement 6), 5 page du PDF (à partir de 1), 8 taille `{1 l, 2 h}`, 9 modèle (`<id>_a4_1_2 - White`, `standard_1_1 - Blue` ou un id seul), 7, 12, 13, 17, 18, 19 (réglure, supposé) | 3 129  | prouvé (4, 5, 8)     |
| 54   | **page** du carnet : 2 id, 3 papier daté (id d'un évènement 2), 4 clé de tri datée, 17 couleurs (inconnu)                                                                                                                                         | 3 129  | prouvé               |
| 3    | change le papier d'une page : 2 id de la page, 3 papier daté                                                                                                                                                                                      | 3      | supposé              |
| 10   | état de l'affichage (`PagingViewServiceUpdater:<id>`)                                                                                                                                                                                             | 17     | inconnu              |
| 33   | met à jour les champs 3, 6 et 7 de l'évènement 30                                                                                                                                                                                                 | 5      | supposé              |
| 62   | étiquette d'une page d'un planificateur (un mois, un jour…) et sa cible                                                                                                                                                                           | 652    | supposé              |
| 102  | contenu d'une page modifié (1 id du fichier de contenu)                                                                                                                                                                                           | 27     | supposé              |
| 106  | liste des éléments d'une page et de leurs versions (redondante avec la page)                                                                                                                                                                      | 25     | supposé              |

Aucun autre type dans la sauvegarde. Un type inconnu est compté dans `Notebook::unknown_events`.
Ni suppression ni réordonnancement de page n'a été vu : leurs évènements sont inconnus.

**Ordre des pages** : clé de tri de l'évènement 54 (courtes chaînes de lettres et de chiffres), comparée octet par
octet. Prouvé : identique à l'ordre de `index.notes.pb` dans les 16 carnets.

**Fichier de contenu d'une page** : `notes/<id>` où `<id>` est l'id de la page (évènement 54) dont
le dernier octet est augmenté de 1, modulo 256 (`…C8` → `…C9`, `…FF` → `…00`). Prouvé sur les
3 129 pages. Le lecteur signale en anomalie une page sans contenu ou un contenu sans page.

**Fond** : toutes les pages de la sauvegarde ont un PDF de fond (3 129 sur 3 129) ; le « papier »
(ligné, quadrillé, couleur) est lui-même un PDF. Le texte du modèle n'est qu'un nom.

**Dates** : création = champ 10 de l'évènement 30, modification = le plus grand champ 10 du
journal (supposé).

## 4. Page (`notes/<id>`)

Les enregistrements vont **par paires** : un en-tête, puis un corps (prouvé : 3 129 pages sur
3 129, 3 025 paires). Un nombre impair d'enregistrements est une page tronquée.

### En-tête

| Champ | Contenu                                                           | Statut  |
| ----- | ----------------------------------------------------------------- | ------- |
| 1     | id de l'élément (le même que dans le corps)                       | prouvé  |
| 2     | version `{ 1 compteur, 2 acteur }` (égale au champ 15 du corps)   | prouvé  |
| 3     | 1 = supprimé                                                      | prouvé  |
| 4     | id de la pièce jointe (images)                                    | prouvé  |
| 8     | nombre constant (comme le champ 13 du journal)                    | inconnu |
| 9     | compteur (suit l'ordre d'empilement, supposé : ordre de création) | supposé |
| 14    | grand nombre sur 2 146 éléments sur 3 025                         | inconnu |
| 16    | version du format (24 ou 25)                                      | prouvé  |

### Journal d'une page

**Dans la sauvegarde, chaque élément n'apparaît qu'une fois** (3 025 ids pour 3 025 paires) : le
fichier est l'état final, pas un historique. Un élément modifié ou déplacé après coup porte une
version plus grande (compteurs jusqu'à 38) et sa position finale : prouvé par la superposition
(les images de la page 3 sont à leur place finale). Un élément **supprimé** reste en pierre
tombale : en-tête 3 = 1 et corps 14 = 1 (224 éléments, toujours les deux ensemble), géométrie
vidée. Prouvé pour les tracés : les 216 tracés supprimés ont une géométrie vide, aucun tracé vivant
n'en a. Pour les images, la pierre tombale garde cadre et pièce jointe.

Règle du lecteur : pour un id écrit plusieurs fois, la plus grande version l'emporte (à égalité,
la dernière du fichier) ; supposé, jamais vu. Les éléments supprimés ne sont pas rendus et sont
comptés (`PageContent::deleted`), les anciennes versions aussi (`superseded`).

### Corps

Un seul champ, dont le numéro est le type : **7 tracé**, **8 zone de texte**, **1 image** (prouvé,
aucun autre type dans la sauvegarde). Son champ 1 est l'id de l'en-tête. Un autre type est rendu
dans `PageContent::unknown`. Aucun « ruban » (ruban adhésif de GoodNotes) dans la sauvegarde.

Couleur : `{ 1 r, 2 v, 3 b, 4 alpha }`, réels de 0 à 1 ; une composante nulle est omise (règle de
protobuf). Ordre d'empilement (tracé 7, texte et image 5) : `{ 1: { 1 a, 2 b, 3 c } }`, comparé
dans l'ordre (supposé : identifiant de liste à la Logoot ; non vérifié, la superposition ne
mesure pas l'ordre de deux éléments qui se recouvrent).

## 5. Tracé (corps 7)

| Champ | Contenu                                                                                                                                                                            | Statut                    |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 1     | id                                                                                                                                                                                 | prouvé                    |
| 2     | géométrie : flux « bv4 » (§7) contenant une image « tpl » (§8)                                                                                                                     | prouvé                    |
| 3     | code d'outil : **1** stylo (les 2 057 tracés vivants) ; 0 (absent) sur les formes et les traits au surligneur ; **5** sur 2 traits supprimés d'une autre géométrie (outil inconnu) | 1 prouvé, autres inconnus |
| 4     | couleur                                                                                                                                                                            | prouvé                    |
| 5     | 1 sur 2 traits jaunes à 50 % de transparence (supposé : surligneur)                                                                                                                | supposé                   |
| 6     | toujours vide                                                                                                                                                                      | inconnu                   |
| 7     | ordre d'empilement                                                                                                                                                                 | supposé                   |
| 9     | forme reconnue (ci-dessous), vide pour un tracé à main levée                                                                                                                       | supposé                   |
| 14    | 1 = supprimé                                                                                                                                                                       | prouvé                    |
| 15    | version                                                                                                                                                                            | prouvé                    |
| 18    | 1 sur 19 tracés                                                                                                                                                                    | inconnu                   |
| 20    | message vide                                                                                                                                                                       | inconnu                   |
| 21    | version du format                                                                                                                                                                  | prouvé                    |

Les styles de stylo de GoodNotes (plume, stylo à bille, pinceau) ne se distinguent pas : un seul
code (1) dans toute l'encre vivante. Le lecteur en déduit `Tool` : forme si le champ 9 est rempli,
surligneur si le champ 5 vaut 1 (supposé), stylo pour le code 1, `Other(code)` sinon ; le code
brut reste dans `tool_code`. Les traits au surligneur et au code 5 de la sauvegarde sont supprimés,
géométrie vidée : leur géométrie vivante est inconnue, et le lecteur la rend « inconnue ».

### Géométrie (image tpl `vA(v)A(u)A(u)A(v)A(v)A(u)A(u)A(u)A(u)A(v)`)

Les `u` portent des réels simple précision (bits du `float`).

| Valeur | Contenu                                                                                                                     | Statut  |
| ------ | --------------------------------------------------------------------------------------------------------------------------- | ------- |
| `v`    | version : 2 (1 vu seulement sur des tracés supprimés, tableaux vides)                                                       | prouvé  |
| [1]    | type de chaque morceau : 4 départ, 5 courbe                                                                                 | prouvé  |
| [2]    | départs, 4 réels : x, y, largeur, angle                                                                                     | prouvé  |
| [3]    | courbes, 9 réels : contrôle (x, y, largeur), fin (x, y, largeur), angle du contrôle, angle de la fin, rapport (0,6 partout) | prouvé  |
| [4]    | nombre de commandes du contour par courbe                                                                                   | prouvé  |
| [5]    | commandes du contour : 0 départ, 2 cubique, 6 arc                                                                           | prouvé  |
| [6]    | points des départs du contour (x, y)                                                                                        | prouvé  |
| [7]    | toujours vide                                                                                                               | inconnu |
| [8]    | cubiques du contour, 6 réels : contrôle 1, contrôle 2, fin                                                                  | prouvé  |
| [9]    | arcs du contour, 7 réels : centre x, y, rayon, largeur, angle de début, angle de fin, angle                                 | prouvé  |
| [10]   | un drapeau par arc (toujours 1)                                                                                             | prouvé  |

**Ligne médiane** : une suite de courbes de Bézier **quadratiques**, chacune depuis la fin de la
précédente. Chaque point porte sa largeur (de 0,23 à 3,65 unités ; la pression du stylet y est
déjà appliquée, il n'y a pas de pression à part) et un angle de −2,65 à 3,67 radians (supposé :
orientation du stylet ; sans effet mesurable sur le contour). Les comptes concordent sur 2 056
tracés sur 2 057 ; le dernier a deux départs (deux morceaux).

**Contour** : GoodNotes range le contour qu'il remplit. Chaque courbe en donne un morceau fermé :
départ, cubiques le long d'un bord, arc autour de la fin, cubiques le long de l'autre bord, arc
autour du début. Prouvé : les comptes concordent sur les 2 057 tracés (`[8]` = 6 × nombre de
codes 2, `[6]` = 2 × codes 0, `[9]` = 7 × codes 6). Les tracés vivants comptent **102 683 arcs** :
le rayon vaut **0,6 × la 4ᵉ valeur de l'arc** sur tous ; 102 320 ont pour centre un point de la
ligne médiane (à 10⁻³ près) et 102 313 d'entre eux ont la largeur de ce point (le centre des 363
autres n'est pas compris). L'épaisseur visible du trait est donc **1,2 × largeur**.

Tracé d'un arc, prouvé par la superposition (§9) : dans le repère de la page (`y` vers le bas),
le point d'angle `a` est `(cx + r cos a, cy + r sin a)`, et l'arc se parcourt de l'angle de début
vers l'angle de fin **en angle décroissant** (modulo 2π ; le drapeau vaut toujours 1). C'est le
sens **anti-horaire à l'écran** : `ctx.arc(cx, cy, r, début, fin, true)` sur un canevas (le dernier
argument est `anticlockwise`), `sweep-flag` à 0 en SVG, `clockwise: true` pour CoreGraphics dans un
contexte retourné pour avoir `y` vers le bas (le sens de CoreGraphics est celui de son repère `y`
vers le haut). Dans l'autre sens, le rendu ne couvre que 72 % de la surface d'encre de l'export
(69,9 % mesurés par le relecteur sur un autre canevas).

**Le début d'un arc n'est pas le point courant** : 102 676 arcs sur 102 683 commencent ailleurs
que la fin de la cubique précédente (à environ une largeur du centre). Le chemin les joint par un
segment droit implicite, ce que font `arc` d'un canevas et `addArc` de CoreGraphics ; en SVG, il
faut écrire ce segment (`L` vers le début de l'arc) avant la commande `A`. Un `moveTo` à la place
ouvrirait un autre sous-chemin et donnerait un autre remplissage. Remplir le tout en règle non
nulle redonne l'export de GoodNotes (§9).

### Formes reconnues (champ 9)

Une forme garde une géométrie tpl vide (`vuA(v)A(S(uu))A(S(uuuu))vA(f)`) et décrit son tracé dans
le champ 9 : 1 polygone `{ 1: point }*`, 2 trois points (supposé : arc ou ligne brisée), 4 ellipse
`{ 1 centre, 2 rayons, 3 rotation }`, 5 `{ 2: 1 }` (inconnu), 15 épaisseur. Point : `{ 1 x, 2 y }`.
**Supposé** : les 10 formes de la sauvegarde sont toutes supprimées, aucune n'a pu être comparée
à un export.

## 6. Zone de texte (corps 8) et image (corps 1)

Zone de texte (3 dans la sauvegarde, **toutes supprimées** : rien n'est vérifié sur un export) :

| Champ              | Contenu                                                                     | Statut  |
| ------------------ | --------------------------------------------------------------------------- | ------- |
| 2                  | cadre `{ 1 origine, 2 taille }`                                             | supposé |
| 3                  | cadre du texte (le cadre en retrait de 5 ou 10 de chaque côté)              | supposé |
| 4                  | transformation `{ 1 a, 2 b, 3 c, 4 d, 5 tx, 6 ty }` (identité : 1 et 4 à 1) | supposé |
| 5                  | ordre d'empilement                                                          | supposé |
| 6                  | texte en RTF de Cocoa (`{\rtf1\ansi\ansicpg1252\cocoartf2568…`), en clair   | prouvé  |
| 7, 9               | couleurs (9 supposé : fond)                                                 | supposé |
| 10, 16, 18, 19, 22 | réels et id (supposé : arrondi, marges, ombre)                              | inconnu |
| 15, 27             | version, version du format                                                  | prouvé  |

Image (749, dont 744 vivantes) :

| Champ      | Contenu                                                                                             | Statut  |
| ---------- | --------------------------------------------------------------------------------------------------- | ------- |
| 2          | cadre avant rotation `{ 1 origine (haut gauche), 2 taille }`                                        | prouvé  |
| 3          | `{ 1 centre, 2 taille, 3 rotation en radians }` ; centre = origine + taille / 2 (à 10⁻³ près)       | prouvé  |
| 4          | id de la pièce jointe (dans `index.attachments.pb`)                                                 | prouvé  |
| 5          | ordre d'empilement                                                                                  | supposé |
| 6          | 2 sur 480 images, absent sur les autres (supposé : 2 = JPEG 2000, autant que de fichiers JPEG 2000) | supposé |
| 7          | id, sur une seule image                                                                             | inconnu |
| 14, 15, 18 | supprimé, version, version du format                                                                | prouvé  |

Les 480 fichiers JPEG 2000 ne s'affichent pas hors des systèmes d'Apple : #561 les convertit.

## 7. Compression « bv4 »

Le LZ4 de la bibliothèque `Compression` d'Apple : une suite de blocs `bv41` (taille décompressée
u32, taille compressée u32, bloc LZ4), terminée par `bv4$`. Prouvé sur les 2 273 géométries de
tracés (2 314 blocs, de 1 à 3 par flux). Le bloc non compressé `bv4-` (taille u32, octets bruts)
vient de la documentation d'Apple : **supposé**, aucun dans la sauvegarde ; seul le fabricant
l'exerce. Les autres algorithmes d'Apple (`bvx2` LZFSE, `bvxn` LZVN) ne sont pas lus : erreur
`goodnotes.unsupported`. Les zones de texte de la sauvegarde ont leur RTF en clair ; un RTF en
`bv4` est accepté (supposé).

## 8. Image « tpl »

Format de la bibliothèque C `tpl` (Troy D. Hanson) : `tpl`, un octet d'options (0 :
petit-boutiste), longueur totale (u32), chaîne de format terminée par un zéro, puis les valeurs dans
l'ordre du format ; un tableau `A(…)` est son nombre d'éléments (u32) suivi des éléments. `v` u16,
`u` u32, `f` réel double. Prouvé : longueur déclarée exacte et lecture qui finit au dernier octet
sur les 3 025 géométries. Trois formats rencontrés : celui du tracé, celui de la forme et
`vuA(v)A(S(uuuuu))A(S(uuuuuuuuuuu))A(S(uu))A(v)A(S(uu))A(S(uuuu))A(u)` (2 traits supprimés au
code d'outil 5, inconnu). Le format des formes sert aussi aux 2 traits au surligneur ; vidé, il ne
dit rien de leur géométrie. Un autre format, ou celui des formes sans champ 9, rend l'élément
« inconnu ».

## 9. Validation

**Superposition** : trois pages redessinées depuis le décodage, comparées à leur export PDF par
GoodNotes (« Exporter cette page »), en local (CoreGraphics), sans capture dans le dépôt. On rend
l'export, le fond seul et la reconstruction (fond + contours + images) ; l'encre est ce qui diffère
du fond de plus de 48/255.

| Page                                   | Contenu                  | Encre à 1 px de l'autre rendu (précision / rappel) | Décalage optimal | Écart moyen |
| -------------------------------------- | ------------------------ | -------------------------------------------------- | ---------------- | ----------- |
| notes, page 2 sur 3 (455 × 588 pt)     | 496 tracés, 50 supprimés | 100,0 % / 100,0 % (à 3 px par point)               | 0, 0             | 0,91 / 255  |
| planificateur paysage (842 × 595 pt)   | 18 tracés sur fond PDF   | 100,0 % / 100,0 % (à 3 px par point)               | 0, −1 px (⅓ pt)  | 0,13 / 255  |
| planificateur paysage (1 243 × 696 pt) | 4 images, 4 supprimées   | 100,0 % / 100,0 % (à 2 px par point)               | 0, 0             | 0,10 / 255  |

Le recouvrement strict (intersection sur union) vaut 87 %, 79 % et 99,9 % : la différence vient du
lissage des bords. Arcs dans l'autre sens : voir §5. Ligne médiane tracée à
1,2 × largeur (ce qu'un tracé d'Inkoi saurait faire) : 99,9 % et 96,6 % de l'encre de l'export à
1 px, pour 85 à 89 % de sa surface (le contour de GoodNotes est un peu plus plein).

**Relevé** : le lecteur passe sur toute la sauvegarde (dossier décompressé ou ZIP d'origine), sans
élément inconnu ni erreur : 16 carnets, 3 129 pages (toutes avec un fond PDF), 2 057 tracés
(51 256 points de ligne médiane), 744 images, 224 éléments supprimés, aucun évènement inconnu.

```bash
cargo run --release -p inkoi-goodnotes --example releve -- <dossier ou sauvegarde.zip>
```

`--page <carnet> <page> <sortie.json>` écrit une page décodée, hors du dépôt, pour une comparaison.

## 10. Robustesse du lecteur

Toute taille est bornée (`Limits`) avant d'allouer. Valeurs par défaut, comparées au plus gros cas
de la sauvegarde :

| Borne                   | Ce qu'elle borne                                                   | Défaut     | Sauvegarde |
| ----------------------- | ------------------------------------------------------------------ | ---------- | ---------- |
| `max_entries`           | entrées de l'archive                                               | 200 000    | 2 606      |
| `max_index_size`        | un index ou une page, décompressés (taille déclarée, puis lue)     | 256 Mio    | 2,7 Mo     |
| `max_element_size`      | un élément décompressé (bloc `bv4`)                                | 8 Mio      | 86 Ko      |
| `max_tpl_values`        | valeurs d'une image tpl (32 octets chacune décodée)                | 2 millions | 23 445     |
| `max_page_decompressed` | somme des éléments décompressés d'une page : son **travail total** | 64 Mio     | 3,1 Mo     |

Le format d'une image tpl est vérifié **avant** de décoder ses valeurs : seuls ceux du tracé et de
la forme sont lus, une image d'une autre forme ne coûte que ses octets. Le nombre d'éléments d'un
tableau est comparé aux octets restants et au nombre de valeurs encore permis avant de réserver la
mémoire. Une page coûte donc au plus sa taille, plus 64 Mio de données décompressées, plus, pour
un seul élément à la fois, 2 millions de valeurs (64 Mio) : mesuré, une image de 6 Mio d'un format
inconnu ou de 3 millions de valeurs laisse le pic de mémoire sous 24 Mio.

Une structure fausse rend une erreur structurée (`Error::code`) : archive illisible, entrée
manquante, version inconnue, données tronquées, données invalides, taille hors limite, structure
non prise en charge. Un carnet est reconnu à son contenu (archive ZIP, puis `schema.pb` et sa
version), jamais à son extension.

**Ce qui fait tomber une page** (`page_content` rend une erreur) : la page au-delà de
`max_index_size`, absente de l'archive ou abîmée dans le ZIP ; un enregistrement dont la longueur
dépasse les données ; un nombre impair d'enregistrements (page tronquée). **Tout le reste reste à
l'élément** : un en-tête ou un corps illisible, un identifiant qui n'est pas un UUID ou qui
diffère de l'en-tête, un corps à plusieurs champs, une géométrie fausse, une compression abîmée,
une borne dépassée, une image dont la pièce jointe manque à l'index ou à l'archive vont dans
`PageContent::errors` (avec l'identifiant de l'élément quand il se lit) ; un type, un format ou une
version inconnus dans `PageContent::unknown`. `PageContent::is_complete` le dit.

Dans le journal du carnet, un enregistrement à plusieurs évènements est lu en entier et compté
dans `Notebook::anomalies`.

**Limites connues** :

- une page coupée **exactement** entre deux éléments ne se distingue pas d'une page qui en a
  moins ; de même, un journal `index.events.pb` coupé entre deux évènements donne un titre ou un
  fond plus anciens, sans anomalie. La somme de contrôle du ZIP (CRC-32, vérifiée à la lecture)
  protège de ces cas tant que l'archive n'a pas été réécrite ;
- deux entrées de même nom dans l'archive : la dernière est lue, sans rien dire (comportement du
  lecteur ZIP) ;
- une page créée par un évènement 3 seul, sans évènement 54, a une clé de tri vide et passe en
  tête ;
- tracés, zones de texte et images sont rendus en trois listes, chacune dans l'ordre d'empilement :
  l'appelant qui les dessine ensemble doit les refusionner selon `z` ;
- `attachment_reader` lit une pièce jointe en flux sans borne, et un carnet tiré d'une sauvegarde
  ZIP (`backup_entries`) n'est pas copié par le lecteur : à l'appelant de borner ces lectures
  (l'import les borne, § 14) ;
- un fond nommé par le papier d'une page mais absent de l'archive est dit à la page
  (`Page::background_missing`), en plus de l'anomalie du carnet.

## 11. Ce que le fabricant et le lecteur ne prouvent qu'entre eux

Le fabricant (`fabrique`) écrit le format tel que ce document le décrit, et le lecteur le relit :
leur accord ne prouve rien sur GoodNotes. Sans référence extérieure (ni la sauvegarde, ni un
export), ils ne se confirment que l'un l'autre sur :

- le compresseur LZ4 du fabricant et les blocs `bv4-` (aucun dans la sauvegarde) ;
- les zones de texte et les formes reconnues (seules des pierres tombales dans la sauvegarde) ;
- le champ 6 d'une image (`kind_code`) et le champ 5 d'un tracé (surligneur supposé) ;
- l'ordre d'empilement ;
- le journal à plusieurs versions d'un élément, les évènements 3 (changement de papier) et 31
  (nouveau titre) au-delà des quelques cas de la sauvegarde ;
- une page dont l'identifiant finit par `FF` (14 pages réelles l'ont vérifiée, le fabricant la
  reproduit).

Ce qui est prouvé hors du fabricant : la lecture de toute la sauvegarde (§9, relevé) et la
superposition des trois pages exportées.

## 12. Ce qui n'est pas compris, et ce qu'il faudrait pour avancer

- **Styles de stylo, surligneur, code d'outil 5, formes, zones de texte, ruban** : aucun vivant
  dans la sauvegarde.
  Il faudrait un carnet d'essai de GoodNotes avec un trait de chaque outil et de chaque style
  (plume, bille, pinceau, surligneur, formes reconnues), une zone de texte mise en forme, une image
  tournée et un ruban, sauvegardé puis exporté en PDF page par page.
- **Journal à plusieurs versions** d'un élément, suppression et réordonnancement de pages : jamais
  vus ; la règle de la plus grande version est supposée.
- **Ordre d'empilement** : supposé (la superposition ne mesure pas l'ordre de deux éléments qui
  se recouvrent).
- **Champs inconnus** listés plus haut (en-tête 8, 14 ; tracé 5, 6, 18, 20 ; géométrie [7] ;
  zone de texte 10, 16, 18, 19, 22 ; papier 7, 12, 13, 17, 18, 19 ; évènements 10, 33, 62).
- **Versions** : schémas 24 à 26 seulement (11, 2 et 3 carnets), journaux datés d'avril 2024 à
  décembre 2026, donc GoodNotes 6 (supposé : la version de l'application n'est écrite nulle
  part). Une autre version est refusée plutôt que lue au hasard.

## 13. Conclusion

**Lecture fiable** pour ce que la sauvegarde contient : dossiers, carnets, ordre et taille des
pages, fonds PDF, tracés au stylo et images, sur les schémas 24 à 26 (GoodNotes 6). Les trois
superpositions le prouvent ; le relevé passe sur les 3 129 pages sans élément inconnu ni erreur.
Ce qui se perd ou reste incertain : la mise en forme du texte (RTF ramené au texte brut), le style
du stylo (un seul code vu), la géométrie vivante du surligneur, des formes et du code d'outil 5,
le ruban, et tout ce qu'une version suivante du format ajoutera (refusée, pas devinée).

Pour les imports :

- **#559** (dossiers, carnets, fonds) : fait, § 14.
- **#560** (tracés) : géométrie décodée et vérifiée. Conversion en `InkStroke` : coordonnées
  divisées par 11/6 (points du PDF), points = `Stroke::polyline`, taille = 1,2 × la plus grande
  largeur, pression = largeur / plus grande largeur. Le « carnet de 713 tracés sur 3 pages » de
  l'issue compte les supprimés : 654 sont vivants. Le surligneur et les styles ne peuvent être
  vérifiés qu'avec un carnet d'essai (§12) : à ajouter à l'issue. Taille : M.
- **#561** (textes, images) : images prouvées (cadre, centre, rotation, pièce jointe) ; 480 en
  JPEG 2000 à convertir dans le cœur (aucune crate actuelle ne les lit : décision à prendre). Zones
  de texte décodées mais jamais vues vivantes : le même carnet d'essai est nécessaire. Taille : M.

## 14. Import (#559)

`inkoi_core::goodnotes` (Réglages › Imports › Goodnotes › « Choisir une sauvegarde ») écrit ce que le
lecteur lit. Essais : `crates/inkoi-core/src/goodnotes/tests.rs`, sur des sauvegardes fabriquées
(`fabrique::FakeBackup`, `fake_pdf`) ; mesures : `docs/PERFORMANCE.md`, « Import d'une sauvegarde
Goodnotes ».

### Ce qui est repris

| GoodNotes                                          | Inkoi                                                                                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| la sauvegarde                                      | un dossier « Importé de Goodnotes — date » (titre dans la langue de l'interface), créé seulement si un carnet y arrive                                                      |
| un dossier (chemin des carnets, `.goodnotesmeta`)  | un dossier, même arborescence ; icône d'après `symbol`, sinon `color`, sinon 📁 (`goodnotes/icons.rs`)                                                                      |
| un fichier `.goodnotes`                            | un carnet : titre du journal (§ 3), sinon nom du fichier ; dates de création et de modification                                                                             |
| une page (évènement 54)                            | une page de carnet, dans l'ordre des clés de tri (§ 3), papier blanc uni                                                                                                    |
| son fond (évènement 2 : pièce jointe, page du PDF) | `pdf = { ref, page, width, height }` ; largeur et hauteur : la taille du papier (champ 8) × 6/11, en points, au centième                                                    |
| sa taille                                          | `size` par la règle de l'ADR 0022 (`notebook_pages::size_for_pdf`, la même que `sizeForPdf` de l'interface, tenue par la même suite de cas) : aucune pour un A4 en portrait |
| un PDF de fond                                     | une pièce jointe `<uuid v5 de son empreinte BLAKE3>.pdf`, gardée **une fois** quel que soit le nombre de pages, de carnets ou d'imports qui la citent (ADR 0020)            |

Une page sans fond lisible prend la même règle de taille d'après sa taille GoodNotes ; sans taille
lisible, c'est un A4 en portrait. Un carnet sans page est créé vide.

**Vérifié sur une sauvegarde réelle** (relecture de la PR 751) : pour ses 3 129 pages, la taille
écrite dans `pdf.width` / `pdf.height` (papier × 6/11) est celle de la page du PDF de fond, lue par
PDFKit rotation comprise, à 1 point près ; aucune autre proportion, aucune page tournée. C'est vrai
de cette sauvegarde, pas prouvé pour toutes : le cœur ne lit pas les PDF. Si un fond avait
d'autres proportions que son papier, l'interface le dessinerait contenu dans la page
(`pdfFrame`), sans déformation.

### Ce qui n'est pas repris à ce stade

Tracés (#560), zones de texte et images (#561), éléments inconnus ou illisibles : comptés par
carnet au bilan (`NotTaken`), rien n'en est écrit. Le nom du modèle de papier, la couverture, les
vignettes, la langue, les évènements 10, 33, 62 (étiquettes d'un planificateur : #562, #566), 102
et 106 ne sont pas repris.

**Compléter un carnet importé** (#560, #561) : l'identifiant d'une page d'Inkoi se recalcule depuis
ceux de GoodNotes, `page_id(carnet, page)` (UUID v5 de `page:<carnet>:<page>`, en capitales), et
celui du carnet par `notebook_page_id(carnet)`. Un lot suivant relit la sauvegarde, retrouve chaque
page sans rien recréer, et y ajoute ses éléments ; l'empreinte retenue (ci-dessous) lui dit si la
page a changé dans Inkoi depuis.

### Ce que l'import retient

Rien dans le format des carnets : un réglage local par carnet, `imports.goodnotes.<carnet>`
(`Record`), écrit dans la transaction du carnet : l'identifiant GoodNotes, le titre écrit et, pour
chaque page écrite, l'**empreinte** de ce qui a été écrit (`signature` : papier, fond, taille,
objets et nombre de tracés, sans l'identifiant ni ce que l'éditeur ajoute de lui-même, listes vides
ou `null`, nombres écrits `600` ou `600.0`). Comme `page_imports`, il reste sur l'appareil : ni
synchronisé, ni dans l'archive. Il reste aussi après une suppression définitive du carnet, pour
que le réimport sache qu'il a été supprimé exprès.

### Règles

- **Identité** : tirée des identifiants GoodNotes, jamais d'un nom de fichier (un carnet renommé ou
  déplacé dans GoodNotes est le même). Deux carnets de même identifiant dans une sauvegarde (carnet
  dupliqué) : le second prend un identifiant tiré de son chemin, et le bilan le dit.
- **Noms** : caractères de contrôle et d'inversion du sens d'écriture retirés, espaces resserrés,
  120 caractères au plus (puis « … »), « Sans titre » s'il ne reste rien. Deux dossiers qui ne
  diffèrent que par la casse sont deux dossiers ; deux carnets de même titre sont gardés tous deux.
- **Chemins** : segments `.`, `..` et vides retirés (remarque `suspiciousPath`) ; un chemin ne sert
  qu'à nommer des dossiers, jamais à écrire sur le disque. Deux entrées de même chemin : le
  lecteur ZIP n'en garde qu'une, la dernière (§ 10). Un dossier sans carnet n'est pas créé
  (remarque `emptyFolder`).
- **Réimport** (même sauvegarde ou plus récente) :

| Cas                                      | Sans option      | « Mettre à jour… »                     | « Remplacer aussi… »                 |
| ---------------------------------------- | ---------------- | -------------------------------------- | ------------------------------------ |
| carnet déjà importé                      | laissé, pas relu | fusionné page par page                 | fusionné page par page               |
| page identique                           | —                | rien                                   | rien                                 |
| page intacte dans Inkoi, fond changé     | —                | fond, taille et papier mis à jour      | idem                                 |
| page annotée ou modifiée dans Inkoi      | —                | gardée, comptée                        | fond, taille, papier ; tracés gardés |
| page nouvelle dans GoodNotes             | —                | ajoutée à sa place                     | idem                                 |
| page supprimée exprès dans Inkoi         | —                | pas remise, comptée                    | remise                               |
| page absente de la sauvegarde            | —                | gardée, comptée                        | gardée, comptée                      |
| carnet sans suivi ici (importé ailleurs) | —                | pages nouvelles pas ajoutées, comptées | ajoutées                             |
| carnet à la corbeille                    | laissé           | laissé                                 | laissé                               |
| carnet supprimé pour de bon              | pas recréé       | pas recréé                             | recréé                               |

Un carnet mis à jour garde sa version d'avant (`VersionOrigin::BeforeImport`) ; son titre change
s'il n'a pas été renommé dans Inkoi. Une page ajoutée se place après la page de GoodNotes qui la
précède, sinon avant celle qui la suit.

- **Fonds** : un fichier déjà là (autre carnet, import précédent) n'est jamais remplacé ni retiré,
  même si sa date n'a pas pu être remise (fichier en lecture seule). Un réimport (« Mettre à
  jour… » ou « Remplacer aussi… ») recopie le fond disparu d'une page, même inchangée, et le compte
  au bilan : un fichier écrit reste s'il est cité par une page du carnet tel qu'il est écrit ou
  laissé.
- **Un import à la fois** : un second import lancé pendant le premier est refusé
  (`GoodnotesImportRunning`), rien n'en est lu ; les deux se retireraient l'un à l'autre leurs
  fichiers en cours.
- **Interruption** : chaque carnet s'écrit en une transaction, décision revue sous l'écrivain
  (carnet mis à la corbeille ou supprimé entre-temps, carnet dont l'état attend un autre
  appareil) ; ce qui est arrivé est complet. Annulation entre deux pages : le carnet en cours ne s'écrit pas, le
  reste est listé (`remaining`). Carnet illisible (ZIP abîmé, tronqué, version plus récente) : une
  ligne `failed` avec son code, l'import continue. Disque plein : l'import s'arrête, le reste est
  listé. Application quittée : la transaction en cours n'a rien écrit ; le carnet copié et un fond à
  moitié copié sont retirés au lancement suivant de l'application, en tâche de fond, ainsi que les
  fonds écrits pour un carnet jamais arrivé (liste `goodnotes-en-cours.liste`, relue par
  `recover_interrupted` ; la base n'est lue que s'il reste une liste). Ce nettoyage ne tourne pas
  pendant un import, qui le fait lui-même en commençant. Un second
  lancement reprend les carnets manquants (les autres sont « déjà là ») dans un nouveau dossier daté.
- **Bornes** : un carnet de plus de 2 Gio ou un fond de plus de 1 Gio ne sont pas copiés (taille
  déclarée, puis réelle pendant la copie : une bombe de décompression s'arrête à la borne). Les
  `Limits` du lecteur sont celles par défaut, non relevées ; `max_entries` borne aussi la sauvegarde.

### Limites connues

- **Ordre des pages** : un réimport ne suit pas un changement d'ordre des pages dans GoodNotes.
  Seules les pages ajoutées sont placées (après leur voisine de la sauvegarde) ; les pages déjà
  là gardent leur place dans Inkoi.
- **Deux appareils** qui importent chacun la même sauvegarde puis se synchronisent : aucun carnet
  ni page en double (mêmes identifiants), et les fonds sont les mêmes fichiers (15 de chaque côté
  sur la sauvegarde fabriquée, vérifié par la relecture de la PR 751). Mais chaque appareil crée
  son dossier daté « Importé de Goodnotes — date » et ses dossiers : ils sont en double après la
  synchronisation, et l'un d'eux reste vide (les carnets sont rangés dans l'autre).
- **Icônes de dossier** (`goodnotes/icons.rs`) : les noms vus sur une sauvegarde réelle sont dans
  la table ; les autres sont supposés, et un nom inconnu est signalé au bilan (`folderIconUnknown`).
