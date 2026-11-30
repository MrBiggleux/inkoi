# 0020. Images des documents : en pièces jointes, plus dans le contenu

- Statut : **accepté** (29 novembre 2026 ; proposé le même jour). Complété le même jour, après le lot M1.1 :
  § 7, anciennes versions d'Inkoi ; puis au lot M1.6 : § 7, journal au format 2 ; puis le 30 novembre 2026,
  après le lot M1.3 : § 2, entrées du journal et métadonnées des images.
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
sont plus citées demandera une décision à part, avec un inventaire des références, versions comprises.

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
