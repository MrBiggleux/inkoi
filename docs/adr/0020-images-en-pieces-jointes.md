# 0020. Images des documents : en pièces jointes, plus dans le contenu

- Statut : **accepté** (29 novembre 2026 ; proposé le même jour). Complété le même jour, après le lot M1.1 :
  § 7, anciennes versions d'Inkoi ; puis au lot M1.6 : § 7, journal au format 2 ; puis le 30 novembre 2026,
  après le lot M1.3 : § 2, entrées du journal et métadonnées des images.
  **Amendement du lot M2.3 accepté** le 1er décembre 2026 (nettoyage des pièces jointes, en fin de fichier).
- Épique : M1 « Images des documents » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).
- Touche : le schéma des documents (nœud `image`), l'éditeur, tous les importeurs, tous les exports, et le
  format des fichiers du journal du coffre pour les documents qui citent une image en pièce jointe (§ 7).
  Ne change ni l'en-tête du coffre ni les versions de pages. Lié aux ADR [0003](0003-modele-de-domaine-relations-recherche.md),
  [0005](0005-synchronisation-crdt.md), [0007](0007-cibles-de-performance.md) et
  [0018](0018-versions-des-pages.md).

## Constat

Mesuré le 29 novembre 2026 sur la base de l'auteur, après un import depuis Craft : la page « Mode d'emploi de
Craft » pèse 22,3 Mo dans `pages.content`, dont 22,2 Mo d'images incorporées en `data:` (27 images, la plus
lourde 2,6 Mo). « Mon livre de recettes » en pèse 4,2.

Ce que fait le code :

| Sujet                   | Aujourd'hui                                                                                               | Où                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Nœud `image`            | `src` est une `data:` ou une adresse `https:` ; aucune référence à une pièce jointe                       | `src/features/editor/media.tsx:294`                |
| Image ajoutée à la main | Toujours en `data:`, réduite à 1 800 px de large, sans limite de poids ; GIF et SVG incorporés tels quels | `src/lib/files.ts:94-113`, `media.tsx:726`         |
| Image importée          | Jusqu'à 2 Mio : `data:` telle quelle ; au-delà : réduite puis `data:`, sinon pièce jointe                 | `notion/export.rs:36`, `craft.rs:256` et `:321`    |
| Pièce jointe            | Fichier `attachments/<uuid.ext>`, lu par le protocole `asset:`, synchronisé chiffré, jamais supprimé      | `src-tauri/src/commands.rs`, `docs/SYNC-FORMAT.md` |
| Autres images           | Carnets, portfolio, couvertures, décors et recettes rangent déjà leurs images en pièces jointes           | `src/features/ink/pageImages.ts`                   |

Ce que coûte une image incorporée :

- **À chaque pause de frappe**, l'éditeur envoie le JSON complet de la page et le cœur le réécrit
  (`pages_save_doc`, `src-tauri/src/commands.rs:655-666`) : 22 Mo pour la page ci-dessus.
- L'état Yjs garde la même base64.
- Une version recopie tout bloc de premier niveau qui a changé : modifier un texte dans l'encadré ou la
  colonne qui contient une image recopie l'image.
- La synchronisation embarque le contenu complet de la page dans son enregistrement.
- La base64 pèse un tiers de plus que le fichier.
- Rien ne limite le poids d'une page, et rien n'en avertit.

Contraintes qui s'appliquent (CLAUDE.md, ADR 0005, 0007, 0018) :

- **aucune perte** : une conversion de contenu se fait en transaction, après une version de la page ;
- **synchronisation** : réécrire une page est une modification ordinaire ; un appareil qui reçoit une page
  ayant perdu plus de 40 % de sa taille en garde une version « avant synchronisation »
  (`crates/inkoi-core/src/versions/retention.rs:34-37`) ;
- **versions** : elles citent les pièces jointes par leur identifiant ; aucune pièce jointe n'est supprimée ;
- **local d'abord** : une page se relit hors ligne ;
- **pas de régression** : un export rend au moins ce qu'il rendait.

## Options

|                                         | A. Garder `data:`, réduire davantage | B. Le nœud image cite une pièce jointe | C. Remplacer l'image par un nœud `attachment`         |
| --------------------------------------- | ------------------------------------ | -------------------------------------- | ----------------------------------------------------- |
| Poids d'une page                        | Réduit, reste lié aux images         | Indépendant des images                 | Indépendant des images                                |
| Schéma des documents                    | Inchangé                             | Un attribut de plus sur `image`        | Inchangé                                              |
| Légende, largeur, texte de remplacement | Gardés                               | Gardés                                 | Perdus : le rendu d'une pièce jointe image n'en a pas |
| Qualité des images                      | Dégradée par la réduction            | Gardée                                 | Gardée                                                |
| Exports                                 | Inchangés                            | À compléter : lire la pièce jointe     | À refaire : ils écrivent aujourd'hui « 📎 nom »       |
| Travail                                 | Petit                                | Moyen, en lots                         | Moyen, avec une régression                            |

## Décision : option B

### 1. Le nœud image

- Il gagne un attribut `attachment` : l'identifiant d'une pièce jointe, validé comme les autres
  (`is_attachment_id`). `src` reste pour une adresse `https:` et pour les `data:` déjà enregistrées, que
  l'éditeur sait toujours lire. Un nœud porte l'un ou l'autre.
- L'image s'affiche par l'adresse de la pièce jointe (protocole `asset:`). Légende, largeur, proportions et
  texte de remplacement ne changent pas.
- Le moteur de démonstration donne une extension à ses identifiants de pièces jointes, comme le cœur.

### 2. Les nouvelles images

- **Ajoutées à la main** (commande « / », collage, glisser-déposer) : préparées comme aujourd'hui, puis
  enregistrées en pièce jointe. L'éditeur n'écrit plus de `data:`.
- **Importées**, par tous les importeurs : une pièce jointe citée par le nœud image. La limite de 2 Mio
  disparaît ; une image n'est plus réduite que si elle est vraiment lourde.
- **Distantes**, dans un import par l'API : téléchargées dans les pièces jointes, dans les limites et les
  permissions du connecteur. Une image injoignable reste une adresse et figure au rapport.
- **Exception, les entrées du journal** (décision prise après le lot M1.3) : une image ajoutée à la main dans
  une entrée du journal reste dans son contenu, en `data:`, redessinée comme avant cet ADR (1 800 px de large
  au plus). Le verrouillage du journal (ADR [0012](0012-verrouillage-du-journal.md)) scelle le contenu d'une
  entrée, pas le dossier des pièces jointes : une photo enregistrée là y resterait en clair. La règle vaut pour
  toute entrée, verrouillage activé ou non. Aucun importeur ne crée d'entrée du journal.
- **Métadonnées** (décision prise après le lot M1.3) : le fichier gardé n'a plus les siennes. EXIF (position
  GPS, appareil, auteur, dates), XMP, IPTC, commentaires, miniature et tout ce qui suit la fin de l'image sont
  retirés à l'ajout, sans recompresser l'image ; l'orientation et le profil de couleur sont gardés. Une image
  qu'on ne sait pas nettoyer sans risque reste telle quelle. Les images importées suivent la même règle (lot
  M1.4), celles d'un export comme celles qu'un import par l'API télécharge : une seule règle, tenue d'accord
  entre l'interface et le cœur par une suite de cas partagée (mêmes fichiers d'essai, mêmes octets attendus).
  Une image importée que la règle ne sait pas nettoyer reste telle quelle et figure au rapport de l'import.

### 3. Les exports

- Un seul lecteur d'image pour les exports de l'interface : `data:`, adresse `https:` ou pièce jointe.
- Markdown et HTML restent des fichiers seuls : l'image y est incorporée au moment de l'export.
- Word et PDF lisent les octets de la pièce jointe. Le livre (Typst, EPUB) passe par le lecteur de pièces
  jointes qui sert déjà aux recettes.
- Règle : aucun export ne perd une image qu'il rendait.

### 4. Les pages existantes

- **Rien n'est converti d'office.** Une action « Alléger les pages » (Réglages › Données) sort les images du
  contenu d'une page, ou de toutes : une page à la fois, en transaction, après une version « avant une
  conversion » (ADR 0018). Deux images identiques donnent une seule pièce jointe.
- La conversion est une modification ordinaire : elle se synchronise, et les autres appareils gardent leur
  version « avant synchronisation ». C'est le comportement voulu.
- « Alléger les pages » ne touche pas aux entrées du journal : leurs images restent dans leur contenu (§ 2).
- Un appareil resté sur une version d'Inkoi qui ne connaît pas l'attribut ne doit pas perdre l'image en
  enregistrant la page. Le lot M1.1 a montré qu'il la perd : le garde-fou est au § 7.

### 5. Garde-fous

- Un avertissement quand le contenu d'une page dépasse 2 Mo, avec l'action d'allègement.
- Une mesure ajoutée au jeu de l'ADR 0007 : enregistrer un document de 2 000 blocs et 50 images.

### 6. Ce qui ne change pas

L'en-tête du coffre et ses versions de pages (le format des fichiers du journal change pour certains
documents, § 7), la recherche (seule la légende est indexée), les images `https:` choisies par
l'utilisateur, et la règle des pièces jointes : aucune n'est supprimée. Un nettoyage des pièces jointes qui ne
sont plus citées demandera une décision à part, avec un inventaire des références, versions comprises. (Remplacé
par l'amendement du lot M2.3, en fin de fichier : une orpheline se met de côté, puis part au bout de 30 jours.)

### 7. Anciennes versions d'Inkoi

Établi au lot M1.1 (#488, `imageAttachment.test.ts`), avec le nœud image tel qu'il était avant cet ADR :

- la page s'ouvre sans erreur, et le bloc paraît vide ;
- dès que cette version modifie le bloc image ou un bloc voisin, l'attribut `attachment` est retiré, et la
  perte se synchronise vers les appareils à jour ;
- le contenu d'une ligne de base, enregistré en JSON seul, le perd à la première modification ;
- le fichier reste dans les pièces jointes : c'est le lien qui est perdu.

Le garde-fou a deux moitiés. Le lot M1.6 a établi, par un essai sur le code d'avant, qu'une ancienne version
ne traite pas un document de la même façon selon qu'elle le tient en Yjs ou non.

- **Schéma 2 de la page** (`pages.content_schema`, ADR 0003 § 1, #94). Un document passe au schéma 2 dès que
  son contenu enregistré cite une image en pièce jointe ; une base, dès que le contenu d'une de ses lignes en
  cite une. Une page qui n'en cite aucune reste au schéma 1 : une ancienne version continue de la modifier.
  Une version qui reçoit un schéma plus récent que celui qu'elle connaît ouvre la page en lecture seule
  (`readOnlyContent`) et ne la réécrit pas. Cette moitié couvre une base, une page nouvelle pour l'ancien
  appareil et un document qu'il ne tient pas en Yjs.
- **Format 2 du journal** (`JOURNAL_FORMAT`, #100). Pour un document qu'elle tient en Yjs, c'est-à-dire tout
  document ouvert dans l'éditeur ou reçu d'un appareil qui l'édite, une ancienne version garde son schéma
  local et ignore celui de la version de page reçue ; le contenu lui arrive par le journal, qui ne portait
  pas de schéma. Les mises à jour Yjs d'un document au schéma 2 sont donc écrites au format 2 du journal :
  l'ancienne version arrête la lecture de ce journal devant lui, comme prévu depuis #100. Elle ne reçoit pas
  le nœud image et n'a rien à retirer.
  - Elle travaille alors sur une **copie figée**, pas en lecture seule : le document y reste tel qu'il était
    avant la première image, encore modifiable. Ce qu'on y écrit arrive chez les autres et fusionne ; elle
    rattrape tout à sa mise à jour. Ses autres pages se synchronisent normalement.
  - Le format se décide à l'écriture, d'après le schéma de la page, pour les mises à jour comme pour les
    instantanés d'un compactage : un appareil à jour qui a fusionné l'image d'un autre n'écrit plus jamais ce
    document au format 1.
  - Le format se lit sur la page. Un document dont la page est absente (corbeille, suppression reçue, coffre
    remplacé) n'est donc pas publié : il attend le retour de sa page, avec ses modifications.
  - Pour un tel document, le schéma n'est pas à lui seul une modification de la page : il n'entre pas dans
    son empreinte, et la première image ne publie pas de version de page. Sans cela, elle l'emporterait sur
    un renommage fait ailleurs au même moment. Chaque appareil pose le schéma d'après le contenu qu'il
    fusionne, et prend le plus grand quand une version de page arrive.
- **Posé par le cœur**, à l'enregistrement, d'où que vienne l'écriture : éditeur, importeur, action
  « Alléger les pages », synchronisation, version restaurée, retour de la corbeille. Aucun lot ne peut
  l'oublier (ADR 0006).
- **Il ne redescend pas** quand la dernière image en pièce jointe est retirée, et un journal passé au
  format 2 y reste. Une version de la page (ADR 0018) peut encore citer l'image ; deux appareils s'accordent
  sur le plus grand des deux schémas, sans avoir à comparer leurs contenus ; et, pour une base, redescendre
  demanderait de relire le contenu de toutes ses lignes à chaque enregistrement d'une fiche.
  - Par aucun chemin : le schéma écrit n'est jamais plus petit que celui déjà en base pour la même page et le
    même type. Une version concurrente écrite au schéma 1 par un appareil qui n'a pas encore reçu l'image
    peut gagner à l'horloge ; la page garde alors le schéma 2 (une base garde la fiche qui cite l'image) et
    le republie. Seule une entrée scellée du journal intime prend le schéma de la version reçue, scellé avec
    son contenu, qui la remplace en entier.
  - Entre deux versions concurrentes, le schéma se fusionne au plus grand, et deux versions au même contenu
    ne donnent pas de copie « version en conflit ».
  - **Hypothèse.** Cette fusion et ce plancher prennent le schéma tel qu'il arrive, même plus grand que celui
    que la version connaît : la page y passe alors en lecture seule, son contenu inchangé. C'est sûr tant qu'un
    schéma futur d'un document ou d'une base ne fait qu'ajouter à la forme du contenu (un attribut, un type de
    bloc), comme le schéma 2 : un contenu écrit à un schéma plus petit reste juste sous l'étiquette du plus
    grand. Un schéma qui changerait la forme, comme celui du carnet entre 1 et 2, demanderait de retirer ce
    type de `content::schema_merges`, de convertir le contenu reçu au lieu de l'étiqueter, et de revoir ce
    plancher : sans cela, un contenu de l'ancienne forme porterait le schéma de la nouvelle.
- **Avant toute écriture.** Aucune image n'est écrite en pièce jointe tant que le garde-fou n'est pas en
  place : le lot M1.6 précède les lots M1.3, M1.4 et M1.5.
- **Format du coffre.** L'en-tête du coffre ne change pas, ni les versions de pages, où le schéma voyage
  déjà. Le format des fichiers du journal change pour ces documents ; un coffre où aucun document ne cite
  d'image en pièce jointe ne contient que des fichiers au format 1 ([SYNC-FORMAT](../SYNC-FORMAT.md), § 5).

Ce que cela coûte, sur un appareil resté en arrière et tant qu'Inkoi n'y est pas mis à jour :

- **lecture seule** : une base ou une page qu'il ne tient pas en Yjs ne se modifie plus dès qu'elle a reçu
  une image en pièce jointe ; pour une base, c'est toute la base, le schéma étant celui de la page. Le
  message de lecture seule invite à mettre Inkoi à jour ;
- **copie figée** : un document qu'il tient en Yjs n'y suit plus les modifications des autres. Rien ne le dit
  sur le document ; les réglages de synchronisation comptent seulement des « versions d'une version plus
  récente d'Inkoi, en attente de mise à jour » ;
- une page qui a reçu puis perdu sa dernière image reste dans cet état, le schéma ne redescendant pas.

Limites :

- une version d'avant #94 (18 novembre 2026) ne connaît pas ce contrôle. Aucune version publiée n'est dans
  ce cas ; seule une copie compilée entre l'arrivée de la synchronisation et #94 le serait ;
- sur un appareil revenu à une version d'avant avec la même base, la fiche d'une ligne d'une base au schéma 2
  peut encore être réécrite : cette version ne contrôle pas ce chemin quand les lignes sont rangées à part.
  Son interface n'ouvre la fiche que depuis la vue d'une base dans un document ;
- une base, ou un document que personne ne tient en Yjs, ne fusionne pas : une image ajoutée puis retirée y
  laisse le schéma 2, et compte comme une modification de la page. Elle l'emporte sur un renommage
  concurrent plus ancien, comme toute modification de son contenu ;
- une base reçue au schéma 2 par une ancienne version y reste entière dans son contenu, en lecture seule ; à
  la mise à jour d'Inkoi, ses lignes sont rangées à l'ouverture, sans que rien de ce qu'on en lit ne change.
  C'est une écriture que personne n'a demandée : elle est précédée d'une sauvegarde de la base, comme une
  migration, et sans sauvegarde rien n'est rangé. Si la sauvegarde ou le rangement échoue, la base s'ouvre
  quand même, ses lignes où elles étaient, et l'essai reprend au lancement suivant.

Deux autres voies sont écartées. Ne rien écrire tant que tous les appareils du coffre ne sont pas à jour
demande d'enregistrer la version de chaque appareil dans le coffre, ce qu'il ne fait pas. Passer le coffre au
format 3 dès la première image arrêterait toute synchronisation des anciens appareils, pour toutes leurs pages.

## Conséquences

- La base diminue et le dossier des pièces jointes grossit, pour un total plus faible : le fichier remplace
  une base64 plus lourde d'un tiers, que l'état Yjs et les versions recopiaient.
- L'ADR 0016 dit que les images d'un livre viennent des pièces jointes : cela devient vrai pour les documents.
- Le ticket Q1.4 (capturer une page web) s'appuie sur ce mécanisme.
- `docs/ARCHITECTURE.md` est corrigé au passage : il cite encore un magasin IndexedDB et une commande
  `save_attachment` qui n'existent plus.

## Découpage

Une PR par lot. Les tickets sont dans `scripts/github/backlog.mjs` et dans la ROADMAP (épique M1).

1. **M1.1** Nœud image sur pièce jointe : schéma, rendu, moteur de démonstration, comportement d'un ancien
   appareil.
2. **M1.2** Exports : tous lisent une image en pièce jointe, interface et livre.
3. **M1.3** Images ajoutées à la main en pièces jointes.
4. **M1.4** Importeurs : images en pièces jointes, images distantes téléchargées.
5. **M1.5** Action « Alléger les pages », avertissement de poids et mesure de performance.
6. **M1.6** Garde-fou du § 7 : schéma 2 pour une page qui cite une image en pièce jointe, journal au format 2
   pour un tel document, lecture seule ou copie figée sur une ancienne version.

Les lots M1.2 et M1.6 précèdent les lots M1.3, M1.4 et M1.5 : aucune image nouvelle ne manque dans un export,
et aucune n'est écrite sans le garde-fou. Le lot M1.6 ne dépend que du lot M1.1.

## Décisions prises à l'acceptation

L'auteur a accepté l'ADR le 29 novembre 2026 avec les réponses proposées aux questions restées ouvertes.

1. Pages existantes : **une action à lancer soi-même**, pas de conversion automatique à la mise à jour.
2. Qualité : **le fichier d'origine est gardé jusqu'à 5 Mio**, et réduit seulement au-delà.
3. Images distantes d'un import par l'API : **téléchargées** dans les pièces jointes.
4. Export Markdown : **image incorporée dans le fichier**, comme aujourd'hui.

## Décision prise après le lot M1.1

Le lot M1.1 a vérifié le point laissé ouvert à l'acceptation : une version antérieure d'Inkoi ne garde pas
l'image d'une page au nouveau format. L'auteur a retenu le 29 novembre 2026 la lecture seule par le schéma de
contenu de la page (§ 7), plutôt que d'attendre que tous les appareils du coffre soient à jour.

## Décision prise au lot M1.6

Le lot M1.6 a établi, par un essai sur le code d'avant, que le schéma 2 ne protège pas un document qu'une
ancienne version tient en Yjs : elle garde son schéma local, reçoit le nœud image par le journal, et peut le
réécrire. L'auteur a retenu le 29 novembre 2026 le journal au format 2 pour ces documents (§ 7), plutôt qu'un
coffre au format 3 ou que d'accepter la limite. La phrase d'origine, « le schéma voyage déjà avec la page dans
le coffre : son format ne change pas », était fausse sur ce point : l'en-tête du coffre ne change pas, le
format des fichiers du journal si.

## Décisions prises après le lot M1.3

La relecture du lot M1.3 a relevé deux effets de l'ADR sur la confidentialité. L'auteur les a tranchés le
30 novembre 2026.

1. **Journal verrouillable.** Tant qu'elle était dans le contenu, la photo d'une entrée était scellée avec
   elle ; devenue pièce jointe, elle s'écrivait en clair dans le dossier `attachments/`. Retenu : les images
   d'une entrée du journal restent dans l'entrée chiffrée, comme avant (§ 2). Chiffrer les pièces jointes du
   journal serait un lot à part. Un fichier, une vidéo ou un enregistrement joint à une entrée reste une pièce
   jointe en clair, comme avant cet ADR ([SECURITY.md](../SECURITY.md)). Une entrée qui citait déjà une image en
   pièce jointe (ajoutée entre le lot M1.3 et cette décision) continue de la citer : rien n'est converti ni
   supprimé d'office.
2. **Métadonnées des images.** Avant l'ADR, une image redessinée ne portait plus aucune métadonnée ; le fichier
   d'origine, gardé jusqu'à 5 Mio, emportait les siennes dans les exports et dans la copie, position GPS
   comprise. Retenu : les retirer à l'ajout, sans toucher à l'image (§ 2). Le même jour, l'auteur a étendu la
   règle aux images importées (lot M1.4). Les pièces jointes enregistrées entre le lot M1.3 et cette décision
   ne sont pas réécrites.

## Précisions de mise en œuvre du lot M1.5

Ce que le lot a dû préciser pour tenir les § 4 et § 5 ; rien de ce qui précède ne change.

1. **Version gardée par l'appareil qui reçoit.** Le § 4 la suppose, mais la version « avant synchronisation »
   n'était prise que si le contenu perdait plus de 40 % : une page allégée dont l'image pesait peu devant son texte
   n'en laissait pas. Elle est prise aussi quand la mise à jour reçue retire une image tenue dans le contenu.
2. **Avertissement de poids.** Il s'affiche sur un document de plus de 2 Mo qui porte des images à sortir, avec
   l'action. Une entrée du journal n'avertit pas (ses images restent dans son contenu, § 2), ni une page lourde
   sans image à sortir (l'action n'y ferait rien). Une base n'avertit pas non plus : peser le contenu de ses
   lignes à chaque ouverture serait un parcours de toute la base ; elle se traite depuis Réglages › Données.
   « 2 Mo » se lit comme l'interface affiche les tailles (par 1 024).
3. **Ce qui ne se convertit pas.** Une `data:` illisible reste dans le contenu, et le compte rendu la nomme. De
   même une image d'un type que tous les appareils n'affichent pas (TIFF, HEIC, icône) : en pièce jointe, elle
   n'aurait pas d'extension et ne s'afficherait plus. La couverture et l'icône d'une page ne sont pas dans son
   contenu, ni les cellules « Fichiers et médias » d'une base : l'action ne les touche pas. Une page qui ne
   garde que de telles images n'est plus proposée, ni par l'action ni par l'avertissement de poids.
4. **Document tenu en Yjs.** La conversion modifie chaque élément image en place dans l'état Yjs, sans retirer
   ni réinsérer aucun bloc : deux appareils qui allègent la même page convergent sans rien dupliquer, et une
   saisie faite ailleurs en même temps est gardée. C'est ce qui fait de la conversion la « modification
   ordinaire » du § 4. Un document jamais ouvert sur l'appareil part de l'état qu'il aurait eu à sa première
   ouverture et devient tenu en Yjs : un seul chemin pour tous les documents.
5. **Page ouverte pendant la conversion.** Ce qui restait à l'écran est enregistré avant ; pendant la
   conversion, aucun enregistrement ne part de ses éditeurs ; ensuite, un éditeur resté à l'état d'avant
   n'envoie plus son contenu mais sa seule mise à jour, que le cœur fusionne. Rien n'écrit l'ancien contenu
   par-dessus, et rien de ce qui a été saisi entre-temps n'est perdu.
6. **Place sur le disque.** La version « avant une conversion » porte le contenu lourd : le fichier de la base
   ne maigrit pas après l'action. Ces versions comptent dans le budget des versions (ADR 0018). Une fois une
   version retirée, « Compacter la base » (Réglages › Données, lot M2.1) rend sa place au disque.
7. **Budget des versions** (décision de l'auteur du 30 novembre 2026, ADR 0018) : au-delà du budget, les
   versions « avant une conversion » partent avant toute version d'une autre page, les plus anciennes d'abord.
   L'action prévient avant de commencer si la place manque et demande confirmation, et son compte rendu dit
   combien de versions d'avant ont dû partir. Coût accepté : au-delà du budget, les premières pages allégées
   n'ont plus de version d'avant.

## Amendement du lot M2.3 : nettoyer les pièces jointes orphelines

- Statut : **accepté** le 1er décembre 2026 (proposé le même jour). Il remplace la phrase du § 6 « aucune n'est
  supprimée » par les règles ci-dessous ; le reste de l'ADR ne change pas.
- Ticket : M2.3 (`scripts/github/backlog.mjs`), après la vue des pièces jointes du lot M2.2.

### Constat

- Le § 6 garde toute pièce jointe. Les fichiers que plus rien ne cite s'accumulent, et une image retirée d'une
  entrée du journal reste en clair dans `attachments/` ([SECURITY.md](../SECURITY.md)).
- Le lot M2.2 sait dire ce qu'une pièce jointe est (`SqliteStore::attachment_inventory`, calcul à la demande :
  350 ms environ pour 5 000 pages et 2 000 fichiers, [PERFORMANCE.md](../PERFORMANCE.md)) :
  - **citée** par une page, une ligne, un réglage, un espace ou le brouillon de la note rapide ;
  - **gardée** par une version, la corbeille, la quarantaine ou l'état Yjs d'un document sans page ;
  - **inconnue** quand une source n'a pas été lue (journal verrouillé, source abîmée) ;
  - **récente** si rien ne la cite mais que son fichier a moins de 7 jours ;
  - **orpheline** sinon.
- La synchronisation fait l'union des dossiers (`sync_attachments`, `crates/inkoi-sync/src/engine.rs`). Un fichier
  retiré d'un appareil revient du coffre au passage suivant, et un fichier retiré du coffre y revient depuis tout
  appareil qui le garde. Une suppression faite à la main aujourd'hui ne tient donc pas.

### 1. Ce qui peut partir, ce qui ne part jamais

- **Peut partir** : une pièce jointe orpheline au sens du lot M2.2, et elle seule.
- **Ne part jamais** :
  - une pièce jointe citée ou gardée, quelle que soit la source : page, ligne, réglage, espace, brouillon, version,
    corbeille, quarantaine, état Yjs d'un document sans page ;
  - une pièce jointe récente ;
  - une pièce jointe inconnue : tant qu'une source n'a pas été lue, rien ne part. Journal verrouillé, la sélection
    est refusée et la vue dit pourquoi.
- **Noms** : seuls les fichiers nommés `<uuid>.<ext>`, ceux qu'écrit Inkoi, peuvent partir. Les autres noms
  (`couverture-<page>.jpg` d'une bibliothèque, fichiers déposés à la main) ne sont jamais touchés. Ils restent comptés
  à part, comme au lot M2.2.
- **Décidé par le cœur** (ADR 0006). La liste montrée par l'interface n'est qu'une demande : le cœur recalcule
  l'inventaire sur l'écrivain, dans la transaction qui écrit, et écarte ce qui n'est plus orphelin. Une page
  enregistrée entre l'affichage de la vue et la confirmation ne peut pas perdre son fichier.
- **États Yjs détachés** (question laissée par le lot M2.2) : ils gardent leurs fichiers. Un tel état peut encore
  servir, car sa page peut revenir d'un autre appareil (`drop_unsynced_orphan_states`, `ydoc.rs`). Les retirer
  demande une décision sur la synchronisation des documents, hors de ce lot.

### 2. Suppression en deux temps

1. **Mise de côté.**
   - Depuis la vue « Pièces jointes », l'utilisateur sélectionne des orphelines : une à une, ou toutes celles du
     filtre « orphelines ».
   - La confirmation (`askConfirm`) dit leur nombre, la place rendue et la date du retrait. Rien ne part sans elle.
   - Le cœur note chaque fichier mis de côté, avec sa date et son poids, dans une table nouvelle.
   - **Le fichier ne bouge pas** : il reste lisible, et il se synchronise comme avant. Une page qui le cite de
     nouveau (version restaurée, page reçue d'un autre appareil, collage) l'affiche sans rien à réparer.
2. **Délai : 30 jours**, comme celui de la corbeille par défaut. Pendant ce délai, la vue liste les fichiers mis de
   côté, avec leur date de retrait, sous un filtre à eux. L'action « Remettre » annule la mise de côté.
3. **Retrait.** Le délai passé, le cœur recalcule l'inventaire :
   - un fichier mis de côté qui est de nouveau cité ou gardé quitte la liste et reste ;
   - un fichier toujours orphelin est retiré du disque pour de bon, puis du coffre (§ 4) ;
   - si une source n'a pas été lue (journal verrouillé, source abîmée), le retrait attend : on ne retire jamais ce
     qu'on n'a pas pu vérifier.
4. **Quand.** Dans l'entretien de fond qui tient déjà les versions (`spawn_maintenance` : 30 s après le lancement,
   puis toutes les 6 heures), et dès que le journal s'ouvre. Le calcul de l'inventaire ne se lance que si une mise
   de côté est échue : sinon il ne coûte rien, et aucun parcours n'a lieu au lancement.
5. **Le délai part de la mise de côté** (question laissée par le lot M2.2). Il ne part plus de la date du fichier :
   la mise de côté est une action datée, confirmée par l'utilisateur. Le délai de 7 jours d'une pièce jointe
   « récente » reste, contre un fichier tout juste ajouté dont la page n'est pas encore enregistrée.
6. **Retrait définitif.** Le fichier n'est pas déplacé dans la corbeille du système. Les sauvegardes de la base
   (`backups/`) ne contiennent pas les pièces jointes : une base restaurée depuis une sauvegarde ancienne peut citer
   un fichier retiré depuis, et l'image y manque.

### 3. Le journal verrouillable

Une image retirée d'une entrée, et que rien d'autre ne cite, quitte le disque 30 jours après sa mise de côté, à
condition que le journal soit ouvert au moment du choix et du retrait. Le passage de [SECURITY.md](../SECURITY.md)
« Inkoi ne supprime pas une pièce jointe qui n'est plus citée » est corrigé dans le même lot.

### 4. Synchronisation

La suppression suit le coffre. Elle ne fait pas revenir le fichier depuis un autre appareil, et elle ne le retire
pas d'un appareil où une page le cite encore.

- **Retrait publié.**
  - L'appareil qui retire un fichier le note dans son dossier, dans `devices/<appareil>/attachments-removed.enc`
    (nature `attachments-removed`, JSON scellé : identifiant et date de retrait).
  - Il efface aussi le fichier du coffre (`attachments/<nom>.enc`). C'est la seule suppression qu'un appareil fasse
    dans `attachments/` : la règle « on n'y écrit que des fichiers nouveaux » de
    [SYNC-FORMAT](../SYNC-FORMAT.md) est amendée en ce sens.
- **À la réception**, chaque appareil lit les listes des autres, comme les enveloppes du journal (§ 7 de
  SYNC-FORMAT). Pour un identifiant listé, il se règle sur l'état de la pièce jointe chez lui :

  | Chez lui                          | Il fait                                                                   |
  | --------------------------------- | ------------------------------------------------------------------------- |
  | Fichier présent, cité ou gardé    | Il le garde. S'il manque au coffre, il l'y remet.                         |
  | Fichier présent, inconnu          | Il le garde, sans le remettre, et réexamine au passage suivant.           |
  | Fichier présent, orphelin         | Il le met de côté, avec son propre délai de 30 jours. Il ne le remet pas. |
  | Fichier absent, présent au coffre | Il le télécharge seulement s'il y est cité ou gardé.                      |
  - Quand le fichier revient au coffre, l'appareil qui l'avait retiré le reçoit avec la page qui le cite.
  - Sur les autres appareils, la confirmation donnée sur le premier vaut : un seul utilisateur, un seul coffre.
    Chaque appareil garde son délai, et l'action « Remettre » y reste possible.

- **Une seule fois par retrait.** Un retrait reçu est appliqué une fois, puis noté. Après un « Remettre » sur un
  appareil, le passage suivant ne remet pas le fichier de côté.
- **Durée des listes.** Un retrait reste 180 jours dans la liste de son appareil, puis en sort. Passé ce délai, un
  appareil qui revient avec le fichier le republie, et il redevient une orpheline à nettoyer.
- **Coût.**
  - Il faut l'inventaire pour décider, donc un parcours complet de la base. Il n'a lieu que lors d'un passage où un
    identifiant listé concerne l'appareil : un fichier présent chez lui et pas encore traité, ou un fichier au
    coffre qui lui manque.
  - Dans le second cas, l'appareil ne recalcule que si des pages ont été reçues ou écrites depuis le dernier
    calcul. Les autres passages ne changent pas.
- **Anciennes versions d'Inkoi.**
  - Elles ne lisent pas ces listes. Elles gardent leur copie, et la republient au coffre puisqu'il ne l'a plus.
  - Une page qu'elles tiennent garde donc son fichier. Les appareils à jour ne le téléchargent pas si rien ne le
    cite chez eux : il ne revient pas.
  - Il occupe la place au coffre jusqu'à la mise à jour de ces appareils.
  - Elles signalent `attachments-removed.enc` comme un fichier étranger dans leurs réglages (lecture seule, rien
    n'est supprimé).
- **En-tête du coffre** : inchangé (format 2). Seul un fichier s'ajoute dans le dossier de chaque appareil.

### 5. Interface

- **Vue « Pièces jointes »** du lot M2.2 :
  - une case par ligne orpheline, et « Tout sélectionner » dans le filtre « orphelines » ;
  - l'action « Mettre de côté », puis la confirmation ;
  - un filtre « mises de côté », avec la date de retrait et l'action « Remettre ».
- Le détail d'un fichier mis de côté dit quand il partira. Un fichier mis de côté par un retrait reçu d'un autre
  appareil le dit aussi.
- Mêmes règles dans le moteur de démonstration. Textes dans les trois langues.

### 6. Vérifications attendues

- **Un test par cas** où rien ne part : citée par une page, par une ligne, par un réglage ou un espace, par le
  brouillon, par une version, par la corbeille, par la quarantaine, par un état détaché ; récente ; inconnue
  (journal verrouillé, source abîmée) ; nom hors du format `<uuid>.<ext>`.
- **Mise de côté** : la page enregistrée entre la vue et la confirmation garde son fichier. « Remettre » l'annule.
  Au retrait, un fichier de nouveau cité reste.
- **Synchronisation, essai à deux appareils** (`crates/inkoi-sync/tests/`) :
  - le fichier retiré ne revient pas ;
  - le fichier encore cité sur l'autre appareil y reste, et revient au coffre ;
  - un ancien appareil qui republie ne fait rien revenir ;
  - un retrait reçu n'est appliqué qu'une fois.

### Décisions prises à l'acceptation

L'auteur a accepté l'amendement le 1er décembre 2026 avec les réponses proposées aux questions restées ouvertes.

1. **Délai de la mise de côté** : 30 jours fixes, et non le délai de la corbeille choisi dans les réglages.
2. **Copie du coffre** : effacée au retrait. La garder chiffrée pour toujours aurait été plus simple, mais le coffre
   n'aurait jamais rendu sa place, et chaque nouvel appareil aurait téléchargé puis remis de côté tous les fichiers
   déjà retirés.
3. **Retrait reçu** : mis de côté sur les autres appareils où le fichier est orphelin, plutôt que seulement plus
   téléchargé, ce qui aurait laissé chaque appareil à nettoyer à la main.

### Précisions après la relecture de la PR 543

La relecture après coup du lot M2.3 a trouvé deux chemins qui cassaient « aucune perte », et des défauts plus légers.
Les règles ci-dessus ne changent pas ; elles se précisent ainsi (2 décembre 2026, PR de suite).

1. **Fichier absent à l'échéance** (effacé à la main, dossier vidé ou introuvable) : l'inventaire, qui part des
   fichiers, ne dit rien de lui. Ce qui cite son identifiant est lu à part (`attachment_holds`) : cité ou gardé, il
   quitte la liste sans être noté retiré ; inconnu, il attend ; libre seulement, il est noté retiré. Sans cela, un
   fichier qu'une page citait de nouveau aurait vu effacer sa copie du coffre, la seule qui restait.
2. **Identifiant réutilisé par un import** (même image, même fichier ; import par l'API, archive, allègement des
   pages) : `copy_attachment` ne réécrit pas le fichier, mais lui redonne la date du jour. Les images d'un import par
   l'API sont écrites hors de l'écrivain, avant les pages qui les citent : redevenue « récente », la pièce jointe ne
   part pas entre les deux, et le retrait relit sa date juste avant de l'effacer. L'interface, elle, donne toujours un
   identifiant neuf (collage, glisser-déposer, note rapide).
3. **Copie du coffre** : la liste des retraits est publiée en tête du passage, mais la copie n'est effacée qu'après
   l'application des pages reçues, et après avoir relu ce qui cite le fichier sous le verrou de l'écrivain, tenu jusqu'à
   l'effacement : aucune écriture ne peut le citer entre les deux. Cité de nouveau (une page reçue dans le
   même passage), le retrait sort de la liste, la copie reste et le fichier redescend ; inconnu, l'effacement attend.
   L'effacement est noté avant d'être fait : un arrêt entre les deux laisse la copie au coffre (de la place, pas une
   perte). Une copie qui ne s'efface pas (droits, verrou du client de synchronisation) est comptée et retentée au
   passage suivant ; le passage, lui, continue.
4. **Calcul pendant la synchronisation** : refait si la liste en attente ou les clés du journal ouvertes changent,
   si le passage a envoyé ou reçu des pages, des documents, des versions ou des espaces, si le dernier calcul a échoué
   (téléchargement illisible, copie non effacée), et au moins une fois par heure (une citation dans un réglage ne
   passe par aucun envoi).
5. **Date de mise de côté illisible** : reposée à la date du retrait suivant, d'où part le délai ; jamais prise pour
   ancienne.
6. **« Remettre » après un retrait reçu** ne vaut que pour l'appareil : le fichier y reste, mais n'est pas remis au
   coffre tant que rien ne le cite. La vue le dit, et la confirmation dit que les autres appareils mettront le fichier
   de côté à leur tour.
