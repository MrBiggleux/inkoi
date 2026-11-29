# 0020. Images des documents : en pièces jointes, plus dans le contenu

- Statut : **accepté** (29 novembre 2026 ; proposé le même jour).
- Épique : M1 « Images des documents » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).
- Touche : le schéma des documents (nœud `image`), l'éditeur, tous les importeurs, tous les exports. Ne
  change pas le format du coffre. Lié aux ADR [0005](0005-synchronisation-crdt.md),
  [0007](0007-cibles-de-performance.md) et [0018](0018-versions-des-pages.md).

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
- Un appareil resté sur une version d'Inkoi qui ne connaît pas l'attribut ne doit pas perdre l'image en
  enregistrant la page. À vérifier au premier lot ; si ce n'est pas garanti, l'action n'est proposée qu'une
  fois tous les appareils du coffre à jour.

### 5. Garde-fous

- Un avertissement quand le contenu d'une page dépasse 2 Mo, avec l'action d'allègement.
- Une mesure ajoutée au jeu de l'ADR 0007 : enregistrer un document de 2 000 blocs et 50 images.

### 6. Ce qui ne change pas

Le format du coffre, la recherche (seule la légende est indexée), les images `https:` choisies par
l'utilisateur, et la règle des pièces jointes : aucune n'est supprimée. Un nettoyage des pièces jointes qui ne
sont plus citées demandera une décision à part, avec un inventaire des références, versions comprises.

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

Le lot M1.2 précède les lots M1.3 et M1.4, pour qu'aucune image nouvelle ne manque dans un export.

## Décisions prises à l'acceptation

L'auteur a accepté l'ADR le 29 novembre 2026 avec les réponses proposées aux questions restées ouvertes.

1. Pages existantes : **une action à lancer soi-même**, pas de conversion automatique à la mise à jour.
2. Qualité : **le fichier d'origine est gardé jusqu'à 5 Mio**, et réduit seulement au-delà.
3. Images distantes d'un import par l'API : **téléchargées** dans les pièces jointes.
4. Export Markdown : **image incorporée dans le fichier**, comme aujourd'hui.

Reste à vérifier au lot M1.1 : ce que fait un appareil resté sur une version antérieure d'Inkoi quand il
reçoit une page au nouveau format (§ 4).
