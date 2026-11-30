# 0021. Une ligne de base s'ouvre comme une page

- Statut : **accepté** (29 novembre 2026 ; proposé le même jour). Complété le même jour, après le lot R1.1 :
  forme enregistrée de la couverture (§ 2).
- Épique : R1 « Lignes ouvertes comme des pages » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).
- Touche : le modèle d'une ligne de base, sa fiche, les onglets, les mentions et les liens, les tâches,
  l'import Notion. Ne change ni le stockage des lignes ni le format du coffre. Lié aux ADR
  [0003](0003-modele-de-domaine-relations-recherche.md), [0007](0007-cibles-de-performance.md),
  [0018](0018-versions-des-pages.md), [0019](0019-coque-immersive.md) et
  [0020](0020-images-en-pieces-jointes.md).

## Constat

Comparaison faite le 29 novembre 2026 sur la base « Carnet de notes simple », importée de Notion par l'API,
ligne « Recommandations de lecture par Sarah ». Dans Notion, cette ligne est une page : une icône, un titre,
ses propriétés, puis son contenu en blocs, ouverte en volet ou en pleine page. Dans Inkoi, elle s'ouvre dans
une « fiche » : son contenu est bien là, mais l'icône a disparu, la couverture ne s'y voit pas, et rien ne
permet de l'ouvrir dans un onglet ni de la citer.

Ce que fait le code :

| Sujet              | Aujourd'hui                                                                                                                                | Où                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Stockage           | Un enregistrement de `db_rows` par ligne : `data` (identifiant, cellules, dates) et `content` (document), chargé à l'ouverture de la fiche | `crates/inkoi-core/src/db_rows.rs`            |
| Modèle             | `Row` : `id`, `cells`, `cover` (une chaîne, pour les cartes), `preview`, dates. Ni icône, ni entrée dans `pages`                           | `src/features/database/model.ts:102`          |
| Fiche              | Tiroir dans la page de la base : titre en champ de saisie, propriétés, contenu avec toute la commande « / »                                | `src/features/database/RowDrawer.tsx`         |
| Fiche agrandie     | Un calque sur toute la fenêtre, qui masque la barre de titre, les onglets et le panneau de droite                                          | `RowDrawer.tsx:131` (`row-drawer-full`)       |
| Onglets            | Un onglet désigne une page (`{ pageId }`) ; une ligne n'en a pas                                                                           | `src/features/tabs/model.ts`                  |
| Panneau de droite  | Insérer et Format suivent l'éditeur du document ouvert ; l'éditeur d'une fiche ne s'y déclare pas                                          | `src/features/editor/activeEditor.ts`         |
| Recherche          | Titre, cellules et contenu indexés (`r:<id>`) ; un résultat ouvre la fiche                                                                 | `search.rs`, `src/store/searchTarget.ts`      |
| Mentions et liens  | Une mention vise une page (`pageId`) ; les liens écrits dans une ligne sont attribués à la base                                            | `pageLinks.tsx:248`, `links.rs`               |
| Tâches             | Les dates des cellules y entrent ; les cases à cocher du contenu d'une ligne, non                                                          | `crates/inkoi-core/src/tasks.rs`              |
| Versions           | La ligne et son contenu forment un morceau de la version de la base                                                                        | `crates/inkoi-core/src/versions.rs`           |
| Import Notion, API | Le corps devient le contenu de la ligne, la couverture va dans `cover` ; l'icône est perdue ; un lien vers une ligne mène à la base        | `crates/inkoi-connectors/src/notion/fetch.rs` |
| Import Notion, ZIP | Une ligne qui a un corps devient un document à part, enfant de la base, sans lien avec sa ligne                                            | `crates/inkoi-core/src/notion/export.rs`      |

D'où vient ce modèle :

- l'ADR 0003 a sorti les lignes du JSON de la page vers `db_rows`, pour tenir des bases de 20 000 lignes ;
- le ticket #163 (B2.6) a donné à chaque ligne un contenu riche, rangé dans sa ligne et chargé à la demande,
  plutôt qu'une page par ligne.

Aucune décision n'a écarté l'idée qu'une ligne ait l'allure d'une page : elle n'a simplement pas été traitée.

Contraintes qui s'appliquent (CLAUDE.md, ADR 0006, 0007 et 0019) :

- **performances** : les cibles sont 5 000 pages et une base de 20 000 lignes ; l'arbre et les résumés
  chargent toutes les pages ;
- **aucune perte** : une ligne existante se relit telle quelle ;
- **le cœur est la source de vérité** des liens, des tâches et de la recherche ;
- **coque immersive** : pas de barre de plus, la page sur la surface arrondie, un panneau de droite à quatre
  onglets.

## Options

|                                                      | A. Habiller la fiche | B. La ligne garde son stockage et s'ouvre comme une page | C. Chaque ligne devient une page (`pages`)                 |
| ---------------------------------------------------- | -------------------- | -------------------------------------------------------- | ---------------------------------------------------------- |
| Icône, couverture, en-tête de page                   | Oui                  | Oui                                                      | Oui                                                        |
| Onglet, pleine page dans la coque, panneau de droite | Non                  | Oui                                                      | Oui                                                        |
| Liens vers la ligne, rétroliens, tâches              | Non                  | Oui, par lots                                            | Oui, d'emblée                                              |
| Étiquettes, apparence, versions et synchronisation   | Celles de la base    | Celles de la base                                        | Propres à chaque ligne                                     |
| Stockage                                             | Inchangé             | Inchangé, deux champs en plus dans `data`                | Toutes les lignes migrées vers `pages`                     |
| Base de 20 000 lignes                                | Inchangée            | Inchangée                                                | 20 000 pages de plus : arbre, résumés et coffre à revoir   |
| Risque                                               | Faible               | Moyen, réparti en lots                                   | Élevé : migration, format du coffre, relations entre bases |

## Décision : option B

### 1. L'adresse d'une ligne

- Une ligne se désigne par le couple base et ligne : `{ pageId, rowId }`. La recherche, l'ouverture d'une
  fiche (`setOpenRow`) et les relations entre bases s'en servent déjà ; elle devient l'adresse unique, pour
  les onglets, les mentions et les liens. `rowId` n'est unique que dans sa base.
- Une ligne n'entre pas dans `pages` : l'arbre, les résumés et le format du coffre ne changent pas.

### 2. Icône et couverture

- `Row` gagne `icon`, sous les mêmes formes que l'icône d'une page (emoji ou image).
- Une ligne a la couverture d'une page (`PageCover` : dégradé, couleur ou image, position, hauteur), rangée
  dans deux champs :
  - `cover` reste une chaîne, comme avant : l'image, pièce jointe ou adresse ;
  - `coverLook` porte le reste : avec une image, sa position et la hauteur du bandeau ; sans image, le
    dégradé ou la couleur.
- Une seule lecture, `rowCover` (`src/features/database/rowLook.ts`), rend une couverture de page à partir
  de ces deux champs : cartes, fiche, photo d'une recette et livre de recettes y passent. Une couverture de
  page rangée dans `cover` est lue aussi, mais Inkoi ne l'écrit pas.
- L'option « titre sur la couverture » d'une page n'est pas proposée pour une ligne.
- Une image choisie pour la couverture ou pour l'icône passe par une pièce jointe (ADR 0020), jamais par une
  `data:` rangée dans la ligne. Celle qu'une ligne porte déjà reste lue.
- Ce sont des champs optionnels du JSON `data` : aucune migration SQL, une ligne qui ne les a pas ne change
  pas, et retirer l'icône ou la couverture rend la ligne à sa forme d'origine.
- L'icône s'affiche devant le titre dans toutes les vues, dans les relations et dans la recherche.

### 3. La fiche a l'en-tête d'une page

- De haut en bas : couverture, icône, titre dans la typographie des pages, propriétés, contenu.
- Mêmes composants que l'en-tête d'une page (couverture, choix de l'icône, titre) : pas de second en-tête à
  maintenir.
- La mise en page « recette » (D7.4) reste une variante de la fiche.

### 4. Trois façons d'ouvrir une ligne

- **En volet**, comme aujourd'hui : le tiroir, par-dessus la base.
- **En pleine page** : sur la surface de la page, dans la coque. La barre de titre, les onglets et le panneau
  de droite restent ; un fil d'Ariane « base › ligne » ramène à la base ; précédent et suivant sont gardés. Le
  calque actuel disparaît.
- **Dans un onglet** : `Tab` devient `{ pageId, rowId? }`, et l'onglet porte l'icône et le titre de la ligne.
  Fermer l'onglet de la base ne ferme pas celui d'une de ses lignes.
- Le panneau de droite suit la ligne ouverte : Insérer et Format agissent sur son contenu, Infos montre son
  sommaire et ses rétroliens.

### 5. Liens, mentions et tâches

- La mention (`[[`) et le bloc « page » acceptent un `rowId` : ils affichent l'icône et le titre de la ligne,
  et l'ouvrent. La recherche de `[[` propose les lignes, que l'index connaît déjà.
- Table `links` : la cible peut être une ligne, et un lien écrit dans le contenu d'une ligne garde cette ligne
  pour source. Les rétroliens se lisent alors par ligne. Changement additif, en transaction ; la forme exacte
  est fixée au lot.
- Les cases à cocher du contenu d'une ligne entrent dans la vue Tâches, avec leur ligne pour source.
- Ces index restent calculés par le cœur (ADR 0006).

### 6. Import Notion

- Par l'API : l'icône d'une ligne est gardée, et un lien vers une ligne mène à cette ligne.
- Par l'export ZIP : le corps d'une ligne va dans la ligne, comme par l'API. Les documents créés par un import
  précédent ne sont ni déplacés ni supprimés.

### 7. Ce qui ne change pas

- Le stockage des lignes, le chargement du contenu à la demande, le format du coffre et la synchronisation :
  la ligne et son contenu voyagent avec la base.
- Les versions : celles de la base, dont chaque ligne est un morceau.
- Les étiquettes et l'apparence : celles de la base. Les propriétés de la base tiennent lieu d'étiquettes
  pour une ligne.
- Les sous-pages créées depuis une ligne : elles restent rangées sous la base.
- Inkoi n'a pas de commentaires ; cet ADR n'en ajoute pas.

## Conséquences

- Écart assumé avec Notion : une ligne n'apparaît pas dans l'arbre des pages, et n'a ni versions ni
  synchronisation à elle. En échange, une base de 20 000 lignes garde ses temps.
- `Tab`, la mention et `links` apprennent ce qu'est une ligne : chaque endroit qui lit un `pageId` pour
  ouvrir, citer ou lister doit accepter l'adresse complète.
- Un appareil resté sur une version antérieure garde les champs qu'il ne connaît pas (`icon`, `coverLook`)
  quand il réécrit une ligne, et lit `cover` comme avant. Il n'affiche ni l'icône, ni le dégradé, ni la
  position de l'image, et sa copie d'une ligne n'a ni icône ni couverture. Vérifié au lot R1.1 : voir
  « Décision prise après le lot R1.1 ».
- L'ADR 0003 (table `links`) et le ticket #163 sont complétés, pas contredits.
- « Convertir une page en ligne », et l'inverse, devient possible plus tard : l'adresse et l'en-tête existent.

## Découpage

Une PR par lot. Les tickets sont dans `scripts/github/backlog.mjs` et dans la ROADMAP (épique R1).

1. **R1.1** Icône et couverture d'une ligne : modèle, en-tête de page dans la fiche, icône dans les vues,
   moteur de démonstration, comportement d'un ancien appareil.
2. **R1.2** Ouverture en pleine page dans la coque et dans un onglet ; panneau de droite actif sur la ligne.
3. **R1.3** Liens : mention et bloc « page » vers une ligne, rétroliens par ligne, lien à copier.
4. **R1.4** Tâches du contenu d'une ligne dans la vue Tâches.
5. **R1.5** Import Notion : icône et liens des lignes par l'API, corps des lignes par l'export.

Le lot R1.1 se suffit à lui-même. Le lot R1.2 précède le lot R1.3 : un lien doit pouvoir ouvrir la ligne
seule.

## Décisions prises à l'acceptation

L'auteur a accepté l'ADR le 29 novembre 2026 avec les réponses proposées aux questions restées ouvertes.

1. Ouverture par défaut d'une ligne : **en volet**, comme aujourd'hui. Un réglage par vue pourra suivre.
2. Favoris et pages récentes : **plus tard**, hors de cet ADR.
3. Sous-pages d'une ligne : **rangées sous la base**.
4. Versions : **l'historique de la base suffit**.
5. Convertir une page en ligne et une ligne en page : **hors de cet ADR**.

## Décision prise après le lot R1.1

Le lot R1.1 (#491) a vérifié le point laissé ouvert à l'acceptation, par une sonde sur le code d'avant le lot
puis par des tests : ce que fait un appareil resté sur une version antérieure d'Inkoi devant une ligne qui
porte une icône ou une couverture.

- Il garde les champs qu'il ne connaît pas quand il modifie une cellule, déplace une ligne, change ou
  supprime une propriété. La synchronisation, les versions, la corbeille et l'archive les gardent aussi : le
  cœur ne lit pas ces champs.
- Avec une couverture de page (un objet) dans `cover`, il ne plante pas, mais la carte perd son image, la
  photo d'une recette ne s'affiche plus, et **le livre de recettes échoue** : le cœur y attend une chaîne.

L'ADR prévoyait que `cover` prenne la forme d'une couverture de page. L'auteur a retenu le 29 novembre 2026
la forme du § 2 : `cover` reste une chaîne, le reste va dans `coverLook`. Un ancien appareil lit alors
`cover` exactement comme avant.

Reste vrai sur un ancien appareil, sans correction possible depuis une version plus récente : sa copie d'une
ligne n'a ni icône ni couverture.

## Précisions de mise en œuvre du lot R1.3

Le § 5 laissait au lot la forme exacte de la table des liens. Retenu au lot R1.3 (30 novembre 2026) :

- **`links` n'est pas touchée**, ni dans sa forme ni dans son sens : « la page `source` cite la page
  `target` ». Une base y cite toujours, comme avant, les pages que citent ses lignes.
- **Une table de plus**, `row_links (source, source_row, target, target_row, kind)`, porte la précision par
  ligne de tout lien dont la source ou la cible est une ligne ; `''` vaut « la page elle-même ». Index par
  cible (`target`, `target_row`). C'est un ajout pur : la migration ne modifie aucune ligne existante.
- Une mention ou un bloc « page » qui vise une ligne n'entre pas dans `links` : il cite la ligne, pas sa
  base. Les rétroliens d'une base ne changent donc pas.
- Les bases existantes sont nommées par leurs lignes au premier lancement, à partir de `links` (celles qui y
  ont un lien venu d'une ligne), sans parcours des pages.
- L'autre forme envisagée, deux colonnes de plus dans `links`, demandait de reconstruire la table (sa clé
  primaire change) : une seule table, mais plus un ajout.

Conséquence constatée, à ajouter à celles de l'ADR : un appareil resté sur une version d'avant ne connaît
pas `rowId`. Il affiche la mention comme une mention de la base, au titre de la ligne ; ouvrir le document n'y
change rien ; mais à sa première modification dans ce document, toutes les mentions de ligne du document
perdent leur ligne et deviennent des mentions de la base, sur tous les appareils après synchronisation. Le
texte et le titre de la mention restent.

**Décision de l'auteur, le 30 novembre 2026 : l'accepter et le documenter.** Le schéma du contenu n'est pas
relevé. L'autre voie, étudiée au lot et écartée, était la lecture seule : faire passer une page qui cite une
ligne au schéma 2 de l'ADR 0020 § 7, avec le format 2 de son journal. Aucune version d'Inkoi n'étant publiée,
elle ne demandait pas de schéma 3 ; elle rendait en revanche la page, ou la base entière dès qu'une seule de
ses fiches cite une ligne, non modifiable sur un appareil resté en arrière. Tant que tous les appareils ne
sont pas à jour, citer une ligne dans un document qu'un ancien appareil modifie fait donc perdre la ligne
visée, sans correction possible depuis une version récente.

## Précisions de mise en œuvre du lot R1.4

Le § 5 demandait que les cases à cocher du contenu d'une ligne entrent dans la vue Tâches, avec leur ligne pour
source. Retenu au lot R1.4 (30 novembre 2026) :

- **Les mêmes tâches qu'un document** : case à cocher datée, date écrite dans une tâche, date avec rappel. Une case
  sans échéance n'entre pas dans la vue Tâches, pas plus que dans un document : la vue range les tâches par date.
- **Une colonne de plus**, `tasks.source_row` (migration n° 26, ajout seul) : la ligne qui porte la tâche. Écrire le
  contenu d'une ligne ne réécrit que ses tâches, sans relire celui des autres lignes.
- **Cocher depuis la vue Tâches** réécrit le contenu de la ligne, sous le gel des éditeurs de la base de l'ADR 0020
  § 4 : une fiche ouverte sur cette ligne relit son contenu, et rien de ce qui venait d'y être tapé ne se perd.
- **Ouvrir une tâche** ouvre la fiche de sa ligne et y sélectionne la case. Les tâches d'un document s'ouvrent comme
  avant, sur le document.

## Précisions de mise en œuvre du lot R1.5

Le § 6 demandait que l'import Notion garde l'icône et les liens d'une ligne, et mette son corps dans la ligne.
Retenu au lot R1.5 (30 novembre 2026) :

- **Par l'API** : l'icône d'une ligne est gardée ; une image hébergée par Notion devient une pièce jointe préparée
  comme une image de bloc (une ligne n'écrit jamais d'image `data:`), un emoji ou une image externe restent tels
  quels. Un lien vers une ligne (mention, lien dans le texte, bloc « lien vers une page ») mène à la ligne : une
  mention ou un bloc « page » avec `rowId`, au titre de la ligne, jamais une vue de toute la base.
- **Par l'export ZIP** : le CSV ne porte pas l'identifiant des lignes ; une ligne et son fichier se retrouvent par
  le titre entier, emoji compris, puis par le titre sans son emoji. Deux lignes de même titre sont départagées par
  les propriétés en tête du fichier ; si rien ne les départage, la première est prise, et le rapport le dit. La
  ligne prend l'identifiant Notion du fichier (le même que par l'API), l'emoji en tête de son titre pour icône et
  le corps du fichier pour contenu ; les sous-pages d'une ligne vont sous la base (§ 7). Un fichier qu'aucune ligne
  ne nomme reste une page, comme avant.
- **Réimport** : le document qu'un import d'avant avait fait du corps d'une ligne n'est ni déplacé ni supprimé, et
  les liens vers la ligne y mènent toujours. Une base déjà importée n'est pas réécrite : une ligne qui y porte déjà
  son contenu ne le reprend pas (un second import du même export ne duplique rien) ; une ligne ajoutée, ou remplie,
  depuis garde le sien dans une page sous la base, comme avant le lot, et le rapport le dit.
