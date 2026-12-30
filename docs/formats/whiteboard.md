# Format des tableaux blancs (`schema: 1`)

Contenu JSON d'une page de type `whiteboard` (ADR 0023 § 3, lot W1.1, #619) : un plan sans pages, où l'on pose
des tracés, des post-its, des formes, des textes, des images, des décorations, des cadres et des connecteurs. Le cœur Rust en est
la source de vérité : il valide le contenu, range les objets, tient l'empilement et les bornes, et dit quels bouts
de connecteur ont disparu (`crates/inkoi-core/src/whiteboard.rs`, `content.rs`). La vue (`src/features/whiteboard/`,
lots W1.2 à W1.4, #620 à #622) le lit par régions et l'écrit objet par objet (« Ce que fait la vue », plus bas).

```jsonc
{
  "schema": 1,
  "background": "dots", // none, dots, grid, lines
  "items": [
    // Tracé : un `InkStroke` des carnets, plus le type et la place dans l'empilement.
    {
      "id": "s1",
      "type": "stroke",
      "z": "a0",
      "tool": "pen",
      "color": "currentColor",
      "size": 3,
      "points": [{ "x": 120, "y": 80, "p": 0.5 }],
    },
    // Post-it : coin haut gauche, taille, teinte du thème.
    {
      "id": "n1",
      "type": "note",
      "z": "a1",
      "x": 0,
      "y": 0,
      "width": 200,
      "height": 200,
      "rotate": 0,
      "hue": "yellow",
      "text": "Idée",
      "fontSize": 20,
      "bold": false,
    },
    // Forme : un identifiant de la bibliothèque des diagrammes (`library.ts`).
    {
      "id": "f1",
      "type": "shape",
      "z": "a2",
      "shape": "rounded",
      "x": 300,
      "y": 0,
      "width": 160,
      "height": 90,
      "rotate": 0,
      "hue": "blue",
      "fill": true,
      "text": "",
      "bold": false,
    },
    // Texte libre : coin haut gauche ; sa hauteur se mesure à l'affichage.
    {
      "id": "t1",
      "type": "text",
      "z": "a3",
      "x": 0,
      "y": 260,
      "width": 420,
      "text": "…",
      "fontSize": 24,
      "font": "inter",
      "hue": null,
      "rotate": 0,
      "bold": false,
    },
    // Image : une pièce jointe (ADR 0020), placée par son centre comme dans un carnet.
    {
      "id": "i1",
      "type": "image",
      "z": "a4",
      "ref": "<uuid>.jpg",
      "x": 640,
      "y": 120,
      "width": 400,
      "ratio": 0.75,
      "rotate": 0,
      // "decor": true : posée comme une décoration, sans plaque derrière elle (« Décorations »).
    },
    // Décoration (#701) : un motif de la bibliothèque des carnets, dans une teinte du thème.
    {
      "id": "d1",
      "type": "decoration",
      "z": "a4V",
      "decor": "sticker", // sticker, washi, stamp
      "motif": "star",
      "tone": "warn", // accent, ok, warn, error, muted
      "x": 240,
      "y": -30,
      "width": 110,
      "height": 110,
      "rotate": 0,
    },
    // Cadre : un rectangle titré ; il ne possède rien, son contenu se lit à la position.
    {
      "id": "c1",
      "type": "frame",
      "z": "a5",
      "x": -40,
      "y": -40,
      "width": 1600,
      "height": 900,
      "title": "Atelier",
      "hue": null,
    },
    // Connecteur : entre deux objets ; `point` est la dernière position connue de chaque bout.
    {
      "id": "k1",
      "type": "connector",
      "z": "a6",
      "from": { "item": "n1", "side": "right", "point": { "x": 200, "y": 100 } },
      "to": { "item": "f1", "point": { "x": 300, "y": 45 } },
      "path": "curve",
      "arrow": "end",
      "dashed": false,
      "hue": null,
      "label": "",
    },
  ],
}
```

C'est la **forme d'échange** : celle de `get_page`, de l'archive, de la corbeille, des versions restaurées et de
la synchronisation. En base et dans le contrat de l'interface, le contenu est découpé (« Rangement » et « Page
légère »).

## Règles

- **Repère** : une unité vaut un pixel CSS au zoom 100 %, `y` vers le bas, l'origine au centre d'un tableau neuf.
  C'est le repère du canevas des diagrammes.
- **Identifiant** : chaque objet de `items` est un objet JSON avec un `id` (texte non vide). C'est la seule chose
  que le cœur vérifie d'un objet : ni son type ni ses champs.
- **Rien de perdu** : un objet d'un type inconnu et un champ inconnu (d'un objet ou du tableau) sont gardés tels
  quels, à l'enregistrement comme à la synchronisation.
- **Tableau neuf** : contenu `null`. La première écriture pose `{ "schema": 1, "items": [] }`. Tenu en Yjs dès
  sa création (§ 4 de l'ADR, amendement du 9 décembre 2026), il peut recevoir le journal d'un autre appareil avant
  d'avoir été écrit ici : ses régions se lisent alors sous cette même enveloppe (lecture entière et page légère),
  sans qu'elle soit écrite en base ; sans région, il reste `null`.
- **Dernière vue** (position et zoom) : hors du contenu, propre à chaque appareil.
- **Évolution** : un champ facultatif ou un type d'objet nouveau garde le schéma 1. Un changement de sens d'un
  champ passe au schéma 2, qu'une version d'avant ouvre en lecture seule (`content::is_writable`).

## Empilement (`z`)

Chaque objet porte `z`, une clé d'ordre fractionnaire : un texte en base 62 (`0-9`, `A-Z`, `a-z`, l'ordre des
octets), comparé comme tel, l'égalité départagée par l'identifiant. Il n'y a pas de liste d'ordre commune : deux
appareils qui ajoutent chacun un objet ne se disputent rien.

**Le cœur calcule la clé** (`whiteboard/zkey.rs`). L'interface demande une place dans `places` : `front` (tout
devant), `back` (tout derrière) ou `above` (juste au-dessus de l'objet `item`). Le cœur écrit la clé et la rend.
Un objet nouveau sans place demandée va tout devant ; un objet changé garde sa clé. Une clé reçue qui n'en a pas
la forme (vide, caractère hors de l'alphabet, fraction finie par `0`) est gardée dans la donnée mais ne sert à
en calculer aucune autre ; l'objet est replacé devant à sa prochaine écriture.

## Rangement

Pour qu'enregistrer un tracé ne relise qu'un morceau du tableau, le contenu est découpé en base (migration
d'ajout seul, en transaction, précédée d'une sauvegarde) :

| Où                         | Quoi                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pages.content`            | l'**enveloppe** : `schema`, `background`, champs inconnus, et dans `items` les cadres et les connecteurs            |
| table `whiteboard_regions` | les autres objets, par **région** : `(board_id, rx, ry)`, nombre d'objets, bornes, clés `z` extrêmes, objets (JSON) |
| table `whiteboard_items`   | la région de chaque objet `(board_id, item_id, rx, ry)`, pour le modifier ou le retirer sans lire les autres        |

Une région est le carré `[rx × 2 048, (rx + 1) × 2 048[` sur chaque axe. Dans un conteneur (enveloppe ou région),
les objets sont rangés par `z` puis par identifiant : deux appareils qui tiennent les mêmes objets enregistrent
le même texte.

**Où se range un objet** (`whiteboard::place`), d'après ses seuls champs enregistrés, sans rien mesurer :

| Objet             | Région de…                                                 | Bornes de la région                                       |
| ----------------- | ---------------------------------------------------------- | --------------------------------------------------------- |
| Tracé             | centre de la boîte de ses points, épaisseur comprise       | exactes                                                   |
| Post-it, forme    | centre de sa boîte (`x`, `y`, `width`, `height`)           | exactes, rotation comprise                                |
| Décoration        | centre de sa boîte                                         | exactes, rotation comprise                                |
| Image             | son centre (`x`, `y`), hauteur `width × ratio`             | exactes, rotation comprise                                |
| Texte             | son coin haut gauche                                       | approchées : une ligne de haut (`fontSize × 1,3`)         |
| Cadre, connecteur | aucune : dans l'enveloppe                                  | celles du cadre ; un connecteur n'entre dans aucune borne |
| Objet inconnu     | centre de sa boîte s'il en a une, sinon la région `(0, 0)` | sa boîte s'il en a une                                    |

- Un cadre n'est dans aucune région : ses bornes sont sa boîte, lue avec lui dans l'enveloppe. Elles ne
  s'ajoutent au résumé d'aucune région, et comptent pour les bornes du plan.
- Un objet d'un type connu auquel il manque un champ de sa boîte se range comme un objet inconnu.
- Une boîte dont un côté n'est pas un nombre fini (des champs reçus si grands que leur somme déborde) ne compte
  pas : l'objet se range comme s'il n'en avait pas, et rien d'infini n'entre dans les bornes d'une région.
- Un texte plus haut qu'une ligne dépasse les bornes de sa région : la vue lit une couronne de régions autour de
  l'écran.
- Ce n'est pas de la géométrie d'affichage (ADR 0006) : une règle de stockage, sur des nombres enregistrés. Le
  moteur de démonstration la reprend ; `crates/inkoi-core/tests/fixtures/whiteboard_rules.json`, écrit par le
  cœur, tient les deux d'accord.

**Bornes du plan** : ±1 000 000 unités sur chaque axe. Une écriture de l'interface qui pose ou déplace un objet
au-delà est refusée en entier (`whiteboardOutOfBounds`, rien n'est écrit) : par `whiteboards_write` pour tout
objet, par `pages_update` avec une page légère pour un cadre ou un connecteur. Un connecteur se juge au dernier
point connu de ses bouts. Un objet **reçu** au-delà (synchronisation, archive, version restaurée, corbeille,
contenu entier écrit par `pages_update`) est gardé tel quel, rangé dans la région du bord (seule la clé de
rangement est bornée) ; le modifier sans le déplacer reste permis.

**Même identifiant deux fois.** Un identifiant sert une fois par état Yjs (`docs/SYNC-FORMAT.md`, « Tableaux
blancs ») : pour un objet qui n'est pas un tracé, une fois sur tout le tableau ; pour un tracé, une fois dans sa
région. Dans un tableau rangé en entier (archive, version restaurée, synchronisation), le second d'un tel doublon
reçoit l'identifiant `<id>~<rx>,<ry>~<n>` (`<id>~<n>` hors région) dès qu'il est rangé, et son texte se cherche
sous ce nom. Un même tracé dans deux régions (déplacé pendant qu'un autre appareil le retouchait) est gardé deux
fois ; le second reçoit ce nouvel identifiant à la prochaine écriture qui nomme le tracé, et la réponse le dit
(`renamed`).

## Page légère et commandes

- **Ouvrir** (`pages_get`, `get_page_light` dans le cœur) rend l'enveloppe, plus `regions` : pour chaque région, `{ rx, ry, count,
bounds }`, sans ses objets. `bounds` (`minX`, `minY`, `maxX`, `maxY`) est absent si aucun objet de la région
  n'a de boîte. Et `lostEnds` (lot W1.4) : les identifiants, triés, que vise un bout de connecteur (`from.item`,
  `to.item`) et que le tableau n'a plus, ni dans l'enveloppe ni dans une région (« Connecteurs », plus bas).
- **Lire** : `whiteboards_regions(pageId, regions)` rend les objets des régions demandées (l'écran et sa
  couronne). Une région vide ou inconnue rend une liste vide.
- **Écrire** : `whiteboards_write(pageId, write)`, en une transaction.

  ```jsonc
  {
    "items": [
      { "id": "n1", "type": "note", "x": 0, "y": 0, "width": 200, "height": 200, "text": "Idée" },
    ],
    "removed": ["s3"],
    "places": [{ "id": "n1", "at": "above", "item": "f1" }],
    "background": "grid", // absent : inchangé
  }
  ```

  `items` porte les objets ajoutés ou changés, **entiers**. Le cœur range chacun, écrit sa clé `z`, ne relit et
  ne réécrit que les régions touchées, tient leurs bornes, le texte cherché et les états Yjs. Un objet qui change
  de région en change dans la même transaction. La réponse : `items` (`id`, `z`, `region` ; absente pour un cadre
  ou un connecteur), `regions` (résumé des régions réécrites ; `count` à 0 pour une région vidée), `renamed`,
  `ends` (lot W1.4 : `{ item, present }` pour chaque objet visé par un bout de connecteur dont l'écriture a pu
  changer l'état, voir « Connecteurs »), `updatedAt`. Une écriture sans effet (objet renvoyé tel quel, retrait d'un objet absent, écriture vide) ne
  réécrit aucune région et rend la date que le tableau avait : elle ne change pas.

- **Écrire la page** (`pages_update`) avec un contenu qui porte `regions` n'écrit que l'enveloppe : les objets
  des régions restent ceux de la table, et `lostEnds`, qui n'est pas un champ du tableau, n'est pas écrit. Un tel contenu qui porterait un objet de région est refusé
  (`invalidContent`), il y serait perdu sans bruit. Sans `regions`, c'est la forme d'échange : tout le tableau
  est remplacé (version restaurée, import, synchronisation).
- **Refus** : une page qui n'est pas un tableau, un objet sans identifiant ou nommé deux fois (`invalidContent`) ;
  un schéma plus récent (`readOnlyContent`) ; un tableau qui attend un journal d'un autre appareil
  (`awaitingJournal`, comme toute page qui attend) : tant que son enveloppe l'attend rien ne s'écrit, puis seuls les tracés écrits ou retirés dans une région en attente
  sont refusés ; `pages_update` avec un contenu l'est tant qu'une partie attend (`docs/SYNC-FORMAT.md`, « Page et
  journaux dans le désordre »).
- **Tenu en Yjs dès sa création** (ADR 0023 § 4, amendement du 9 décembre 2026, #653) : créer un tableau écrit sa
  page et l'état Yjs de son enveloppe, vide, dans la même transaction, synchronisation configurée ou non. Un
  tableau **sans état d'enveloppe** n'a pas été créé sur cet appareil (page reçue du coffre, archive qui ne
  porte pas ses états, base ou corbeille d'avant ce lot) : il attend ses journaux, donc se lit sans s'écrire
  (`awaitingJournal`), et rien ne l'amorce. Son titre, son icône et sa place se changent toujours. On en sort par
  l'arrivée des journaux, ou par une copie, qui est un tableau créé ici : « Faire une copie modifiable »
  (`pages_copy_awaiting`) ou une version restaurée comme copie. Un tableau importé d'une archive **avec ses
  états** (#656, « Archive », plus bas) n'est pas dans ce cas : il est tenu, comme sur l'appareil qui l'a exporté.

- **Créer un tableau avec son contenu** (lot W1.6, #624) : `whiteboards_create_beside(pageId, board)` crée une
  page Tableau blanc juste après la page `pageId` (même parent, même espace) et y range tout `board.content`, en
  une transaction (`create_whiteboard_beside`, `crates/inkoi-core/src/whiteboard_beside.rs`). `board` porte
  `title`, `icon`, `cover` et `content`, un tableau entier (la forme d'échange). **L'ordre de `items` est l'ordre
  d'empilement**, du fond vers le devant : le cœur écrit toutes les clés `z` dans cet ordre, et une clé qu'un
  objet porterait est remplacée. Le tableau est créé ici : tenu en Yjs, il s'écrit aussitôt. Un objet au-delà des
  bornes du plan est rangé où il est, sans refus (il y était déjà dans la page d'origine) ; le déplacer plus
  loin reste refusé. Refusé sans rien créer : un contenu qui n'est pas un tableau entier (pas un objet, `items`
  qui n'est pas une liste, page légère), un objet sans identifiant ou nommé deux fois (`invalidContent`), un
  schéma plus récent (`readOnlyContent`), une page `pageId` absente ou à la corbeille (`pageNotFound`). La page
  `pageId` n'est pas touchée. La réponse est la page légère du tableau.

## Décorations (lot W1.11, #701)

Autocollants, washi tapes et tampons sont un **type d'objet à part**, `decoration` ; une image de « Mes images » est
un **objet `image` ordinaire**, marqué `decor`. Le motif d'une décoration n'est pas une image : c'est un nom, que
chaque appareil dessine dans son thème.

- `decor` est le genre (`sticker`, `washi`, `stamp`), `motif` l'identifiant du dessin (`features/decor/motifs.ts` ;
  un tampon de date : `date:AAAA-MM-JJ`), `tone` l'une des cinq teintes du thème, comme dans un carnet. Le champ
  s'appelle `motif` et non `ref` : `ref` cite toujours une pièce jointe.
- **Boîte** : coin haut gauche, largeur, hauteur, rotation autour du centre, comme un post-it. La vue garde toujours
  les proportions du dessin.
- **Version d'avant** : elle lit un objet inconnu, en montre la boîte en pointillés et le garde tel quel. La région
  d'un objet est celle de son centre, que la rotation ne déplace pas : les deux versions le rangent au même endroit.
- **Genre inconnu** de cette version (`decor`) ou motif absent : même traitement. Un motif inconnu d'un genre connu
  se dessine par le premier motif du genre ; une teinte inconnue, par l'accent. Rien n'est réécrit tant qu'on ne le
  règle pas.
- **« Mes images »** : `ref` cite la pièce jointe de la bibliothèque, sans copie ; elle suit donc le tableau
  (synchronisation, archive, corbeille, nettoyage) comme toute image. `decor: true` retire la plaque et les arrondis,
  qui se verraient derrière une image transparente ; une version d'avant garde le champ et dessine la plaque.

## Texte riche (#703)

Le texte d'un post-it, d'une forme ou d'un texte peut être mis en forme : gras, italique, barré, liens, listes à puces,
numérotées et à cocher. `text` reste le texte **en clair** ; la mise en forme est à côté, dans le champ facultatif
`rich` (schéma 1 inchangé) :

```jsonc
"text": "Courses du samedi\nLait\nVoir le plan",
"rich": [
  { "runs": [{ "text": "Courses " }, { "text": "du samedi", "bold": true, "italic": true }] },
  { "list": "check", "checked": true, "runs": [{ "text": "Lait", "strike": true }] },
  { "list": "bullet", "runs": [
    { "text": "Voir " },
    { "text": "le plan", "link": { "page": "<identifiant de page>" } }   // ou { "url": "https://…" }
  ] }
]
```

- Une entrée de `rich` par **ligne** du texte, faite de **morceaux** (`runs`) d'un même style. Mis bout à bout, avec un
  retour à la ligne entre deux lignes, ils redonnent `text`. Une liste est un attribut de ses lignes (`list` :
  `bullet`, `number` ou `check`, avec `checked`), sans niveau ; les numéros se comptent, ils ne s'écrivent pas.
- `bold` absent d'un morceau suit le `bold` de l'objet ; `true` ou `false` l'emporte sur lui. Régler le gras de
  l'objet entier retire celui de ses morceaux.
- **`text` fait foi.** `rich` porte sa propre copie du texte, et une lecture la compare à `text`. S'ils diffèrent, la
  mise en forme est **recalée** (`alignRich`) : préfixe et suffixe communs, puis mots gardés dans l'ordre. Ce qui n'a
  pas changé garde son style ; ce qui a été tapé au milieu d'un style le prend ; le reste est sans style. Rien n'est
  réécrit à la lecture.
- **Version d'avant** : elle affiche et modifie `text`, et renvoie `rich` tel quel. Au retour, la mise en forme est
  recalée sur ce qu'elle a écrit : seul ce qu'elle a changé perd la sienne. Une liste y est une suite de lignes.
- **Deux appareils** : `text` fusionne lettre par lettre (`Y.Text`) ; `rich` est un champ comme les autres, au dernier
  écrivain, recalé sur le texte fusionné. Deux mises en forme faites **en même temps**, hors ligne, sur le même objet :
  celle d'un seul appareil reste (comme pour la teinte). Le texte, lui, est toujours entier. Un texte ouvert à l'écran
  fusionne les deux mises en forme caractère par caractère (`mergeRich`).
- **Champs inconnus** d'une ligne, d'un morceau ou d'un lien : gardés avec lui. Un `rich` illisible n'est pas affiché et
  reste enregistré tant que l'on ne met rien en forme. Un `rich` lisible mais **périmé** (une version d'avant a remplacé
  tout le texte) part à la prochaine écriture de ce texte.
- **Texte vide** : il peut avoir un `rich`, celui d'une liste que l'on commence (`[{ "list": "bullet", "runs": [] }]`).
- **Liens** : une page (`page`), ou une adresse `http`, `https` ou `mailto` ; une autre adresse n'est pas un lien, et
  reste enregistrée. Le cœur tient les pages citées dans la table `links` (`whiteboardLink`) : elles affichent le
  tableau dans leurs rétroliens. Quand une version d'avant efface le texte d'un lien, le rétrolien reste jusqu'à la
  prochaine écriture de ce texte par une version qui connaît `rich`. Un tableau reçu par une version d'avant est relu
  une fois après la mise à jour (migration n° 33) : ses liens entrent alors dans l'index.
- Sans mise en forme, `rich` est absent : un tableau d'avant s'ouvre et se réécrit à l'identique.

## Connecteurs (lot W1.4, #622)

Un connecteur est dans l'enveloppe, comme un cadre : tous sont lus à l'ouverture. Chaque bout vise un objet par
son identifiant (`item`), sur un côté choisi (`side` : `top`, `right`, `bottom`, `left`) ou, sans `side`, sur le
côté qui fait face à l'autre bout. `point` est la **dernière position connue** du bout (ADR 0023 § 3).

- **Bout disparu** : l'objet qu'il vise n'est plus dans le tableau (supprimé ici ou sur un autre appareil). Le
  connecteur est gardé, avec son `item` : rien ne le supprime d'office, et si l'objet revient (« Annuler », journal
  d'un autre appareil), le bout le retrouve. Il se dessine jusqu'à `point`, en pointillés ; les deux bouts
  disparus, entre ses deux points.
- **Qui le dit : le cœur** (ADR 0006). La vue ne lit que les régions de l'écran : un objet qu'elle n'a pas lu peut
  être supprimé ou simplement plus loin. Le cœur le dit à la lecture de la page légère (`lostEnds`) et dans la
  réponse d'une écriture (`ends`). Ce n'est pas enregistré : rien dans le format, rien à synchroniser, rien de
  périmé à réparer. Coût : une recherche dans l'index `whiteboard_items` par bout dont l'objet n'est pas dans
  l'enveloppe, à l'ouverture ; à l'écriture, seulement pour les objets que l'écriture nomme et qu'un connecteur
  vise, et pour les bouts des connecteurs qu'elle écrit. Aucune région n'est lue pour cela.
- **Dernier point connu** : réécrit à chaque écriture du connecteur, et **chaque fois qu'un geste écrit ou retire
  un objet relié**, dans la même écriture que l'objet (un seul geste à annuler). Un objet déplacé emmène donc le
  point de ses connecteurs ; un objet supprimé laisse le point là où était son accroche, pour que le connecteur
  ne bouge pas. Un bout dont l'objet n'est pas lu ici garde le point enregistré. Le cœur ne recalcule aucun point
  (ce serait de la géométrie d'affichage) : un objet déplacé par un autre appareil laisse le point de ses
  connecteurs tel que cet appareil l'a écrit.
- **Règles de la vue** :

  | Cas                                          | Règle                                                                                                  |
  | -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
  | Connecteur d'un objet vers lui-même          | jamais créé ni rattaché ; reçu d'ailleurs, gardé et dessiné tel quel                                   |
  | Deux connecteurs entre les mêmes objets      | permis : chacun est un objet                                                                           |
  | Vers un cadre, ou un objet d'un type inconnu | permis, comme vers un autre objet (accroches sur sa boîte)                                             |
  | Bout lâché dans le vide                      | rien n'est créé ni rattaché : un connecteur relie deux objets                                          |
  | Objet tourné                                 | l'accroche tourne avec lui ; `side` est un côté de l'objet, pas de l'écran                             |
  | Texte                                        | accroches à sa hauteur affichée, pas à la ligne du rangement                                           |
  | `path`, `arrow` ou `side` inconnus           | dessinés au plus proche (courbe, flèche à l'arrivée, côté qui fait face), jamais réécrits sans réglage |

- **Dans l'état Yjs** (`docs/SYNC-FORMAT.md`, « Tableaux blancs ») : le point de chaque bout a son champ à lui,
  pour qu'un bout rattaché sur un appareil ne soit pas effacé par son ancien objet déplacé sur l'autre. Le cœur
  recompose le bout à la lecture : la forme ci-dessus ne change pas.
- **Copier, coller, dupliquer** : un connecteur copié avec ses deux objets relie les copies ; avec un seul, son
  autre bout reste sur l'objet d'origine ; seul, ses deux objets restant ici, il n'est pas recréé (son double
  tomberait exactement sur lui). Collé dans un autre tableau (le presse-papiers porte `board`, le
  tableau d'où vient la copie), un bout sans copie garde ce qu'il visait, son point suit la copie, et le cœur le
  dit disparu.

## Ce qui suit le tableau

- **Recherche** : le texte des post-its, des formes et des textes (en clair, sans sa mise en forme), le titre des
  cadres, l'étiquette des connecteurs (blocs `w:<id>`). Pas l'encre.
- **Liens et rétroliens** (#703) : les pages citées par le texte riche d'un objet, une fois chacune pour le tableau.
- **Pièces jointes** : le `ref` d'une image compte comme une citation, dans l'enveloppe comme dans les régions ;
  une version et la corbeille la gardent.
- **Corbeille** : les régions partent et reviennent avec la page, à l'identique.
- **Archive** : la forme d'échange dans `pages.json`, donc un aller-retour à l'identique, **et ses états Yjs**
  (#656) : voir « Archive », plus bas.
- **Versions** (ADR 0018) : un morceau par région, plus l'enveloppe. Deux versions qui ne diffèrent que d'un
  tracé ne stockent qu'une région de plus.
- **Synchronisation** : un état Yjs pour l'enveloppe et tous les objets qui ne sont pas des tracés, un état par
  région pour ses tracés, journal au format 4 (`docs/SYNC-FORMAT.md` § 5, « Tableaux blancs »). Ce découpage
  n'est pas celui du rangement en base : une région rangée porte ses tracés et ses objets.

## Archive « toutes mes données » (#656, 17 décembre 2026)

Décision de l'auteur du 9 décembre 2026 : **l'archive emporte les états Yjs des tableaux blancs, et l'import les
repose**. Sans eux, un tableau restauré d'une archive attendait des journaux que personne n'avait peut-être plus.
Rien ne change pour les autres types de page. Code : `crates/inkoi-core/src/archive.rs`, `ywhiteboard.rs`.

```text
manifest.json     "version": 2, "states": 3      (1 et pas de "states" sans état)
pages.json        la page du tableau, sa forme d'échange            (inchangé)
states.json       [{ "id": "<tableau>",        "file": "states/1.yjs", "size": 512 },
                   { "id": "<tableau>@0,0",    "file": "states/2.yjs", "size": 311 },
                   { "id": "<tableau>@2,-2",   "file": "states/3.yjs", "size": 290 }]
states/<n>.yjs    un état entier : une mise à jour Yjs (encodage v1), compressée par le ZIP
```

- **Ce qui est exporté** : pour chaque tableau de `pages.json`, l'état de son enveloppe (`<tableau>`) et celui
  de chacune de ses régions (`<tableau>@<rx>,<ry>`), **s'il est tenu ici**, fusionné avec ses mises à jour en
  attente. Un état qui attend son journal est vide : il n'est pas exporté. Un tableau à la corbeille n'est pas
  dans l'archive, ni sa page ni ses états. Les états sont lus et écrits un par un, dans la transaction de
  lecture de l'export.
- **Version de l'archive** : `2` dès qu'elle porte un état, `1` sinon, sans `states.json` ni champ `states` : une
  archive sans tableau tenu est, fichier pour fichier, celle d'avant ce lot, et toutes les versions publiées la
  lisent. Devant la version 2, une version d'avant refuse tout l'import (« créée par une version plus récente
  d'Inkoi ») et n'écrit rien. C'est voulu : elle aurait importé le tableau sans ses états, en lecture seule pour
  toujours (0.2.0-beta.14 et 15 : une page déjà présente n'est jamais reprise d'une archive, même après la mise
  à jour), ou l'aurait amorcé à son premier passage (0.2.0-beta.13), avec des états rivaux.
- **Import** : dans la transaction des pages. Pour un tableau à écrire, chaque état est lu, vérifié (fichier
  présent, taille dite par l'index, mise à jour lisible, racines Yjs d'une enveloppe ou d'une région), reposé,
  puis la page est rangée **d'après ses états**, par le chemin d'une page reçue du coffre après ses journaux
  (`import_whiteboard_received`). Le tableau importé n'attend pas : il s'écrit aussitôt, avec les mêmes états que
  l'appareil d'origine, à publier en entier au prochain passage (cette base ne sait pas ce qu'un coffre en a).
- **`pages.json` et un état ne disent pas la même chose : l'état fait foi.** Une archive écrite par
  l'application les donne toujours d'accord ; l'écart vient d'un fichier retouché, ou d'un état déjà présent ici
  (ci-dessous). Ce qu'un état reposé tient (l'enveloppe et tous les objets ; les tracés d'une région) est rangé
  d'après lui ; ce qu'aucun état ne tient vient de `pages.json`, et **attend son journal**. Un état ne s'aligne
  jamais sur une table qui ne l'a pas absorbé. Le contenu de `pages.json`, s'il diffère, est gardé en version de la
  page (`from-archive`, #647), et le bilan compte ces tableaux (`whiteboardsRealigned`).
- **Un état existe déjà ici pour ce tableau** (page supprimée après un passage de synchronisation, ou à la
  corbeille : ses états restent en base) : celui de l'archive et celui d'ici sont deux moments du même document
  Yjs, puisqu'un tableau n'est jamais amorcé. Ils sont fusionnés, et la page est rangée au niveau du résultat.
  Même règle si l'archive n'apporte aucun état (#647) : le tableau rejoint ceux d'ici, qui ne bougent pas.
- **Archive plus ancienne que ce que les autres appareils ont reçu** : même raison. L'appareil restauré rejoint
  le coffre avec un état antérieur du même document ; la fusion donne l'état du coffre, plus ce qu'il a écrit
  depuis la restauration. Ce qui a été effacé depuis l'archive ne revient pas, ce qui a été ajouté depuis ne se
  perd pas. Essais à vrais passages : `crates/inkoi-sync/tests/whiteboard_archive.rs`.
- **État qui ne se repose pas** : il ne fait ni échouer l'import ni annuler celui des autres pages, il n'est
  jamais reposé, et le bilan le nomme (`statesRejected` : identifiant, page, raison).

  | Raison         | Quand                                                                                                  |
  | -------------- | ------------------------------------------------------------------------------------------------------ |
  | `unreadable`   | fichier absent, tronqué ou abîmé, taille qui n'est pas celle de l'index, mise à jour illisible         |
  | `mismatched`   | autres racines Yjs (état d'un document, d'un carnet, d'une enveloppe sous une région), partie inconnue |
  | `noWhiteboard` | sa page n'est pas dans l'archive, ou n'y est pas un tableau blanc                                      |
  | `newerSchema`  | son tableau est d'un schéma que cette version ne sait pas écrire : page gardée telle quelle            |

  Ce que devient le tableau : il garde ce qui a pu être reposé. Sans l'état de son enveloppe, il attend en
  entier (`whiteboardsAwaiting`), en lecture seule, et se copie. Avec lui, il s'écrit (`whiteboardsHeld`), sauf
  les tracés d'une région dont l'état manque, qui attendent leur journal. Un index illisible (`states.json`)
  vaut une archive sans états. Dans tous les cas le contenu de `pages.json` est là, et rien n'est amorcé.

- **Page déjà présente** (même identifiant) : laissée telle quelle, états compris ; ceux de l'archive ne sont
  pas lus. La règle de l'archive ne change pas.
- **Archive sans états** (version d'avant, moteur de démonstration, ancienne version web) : elle s'importe comme
  avant ; son tableau attend, par l'absence de ligne d'état, et se copie.
- **Ce que l'on ne vérifie pas** : un état Yjs ne dit pas de quel tableau il vient. Deux états d'enveloppe
  échangés à la main entre deux tableaux d'une même archive seraient reposés, et chaque tableau rangé d'après
  l'état reçu (le bilan le compte dans `whiteboardsRealigned`). La somme de contrôle du ZIP couvre un fichier
  abîmé, pas un fichier remplacé.

## Tableau converti d'un diagramme (lot W1.6, #624)

« Convertir en tableau blanc », dans le menu d'une page Diagramme en mode `board` (ADR 0023 § 5), crée une page
Tableau blanc juste après le diagramme, qui n'est pas touché. La conversion est une fonction pure de
l'interface (`boardToWhiteboard`, `src/features/whiteboard/fromDiagram.ts`), le contenu d'un diagramme étant le
sien (`docs/formats/diagram.md`) ; le cœur crée ensuite le tableau en une fois (`whiteboards_create_beside`,
plus haut). Rien n'est recalculé : même repère, mêmes coordonnées, absolues dans un cadre comme ailleurs.

| Dans le diagramme                           | Dans le tableau                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| forme `note`                                | `note` : `hue` (`yellow` sans teinte, comme à l'écran), `fontSize` (14 sans réglage), `bold`                                   |
| forme `container`                           | `frame` : `title` (son texte), `hue`                                                                                           |
| forme `text`                                | `text` : `width`, `fontSize` (14 sans réglage), `hue`, `bold` ; pas de `font` (police de l'interface)                          |
| toute autre forme, connue ou non            | `shape` : le même identifiant de bibliothèque, `fill` vrai, `fontSize` seulement s'il est réglé                                |
| connecteur                                  | `connector` : `from`, `to` (`item`, `side` s'il est l'un des quatre côtés, `point`), `path`, `arrow`, `dashed`, `hue`, `label` |
| entrée de `ink` que le diagramme trace      | `stroke` : le même `InkStroke`, tous ses champs                                                                                |
| entrée de `ink` illisible (`isStroke` faux) | objet inconnu `{ "id", "type": "diagramInk", "entry": <l'entrée telle quelle> }`, jamais dessiné                               |

- **Empilement** : `items` porte les connecteurs, puis les formes dans l'ordre de `nodes` (cadres compris), puis
  les entrées de `ink` dans leur ordre. C'est l'écran d'un diagramme : les liens sous les formes, les formes dans
  leur ordre, l'encre au-dessus. La conversion n'écrit aucune clé `z` : le cœur les donne dans cet ordre.
- **Identifiants** : formes, liens et tracés d'un diagramme n'ont pas de noms distincts entre eux, et un tableau
  refuse un nom porté deux fois. Le premier à porter un nom le garde (les formes d'abord, puis les liens, puis
  l'encre). Un nom vide, déjà pris, ou visé par un bout de lien sans être celui d'une forme, devient `<nom>~<n>`
  (`node~<n>`, `edge~<n>`, `ink~<n>` pour un nom vide), un nom que rien d'autre ne porte ni ne vise. Un bout de
  lien suit la première forme qui portait son nom ; un bout qui ne vise aucune forme garde le nom visé, que rien
  ne porte : le cœur le dit disparu (`lostEnds`).
- **Réglages d'un lien** : chacun vaut ce que le diagramme montre. Sans `path`, ou avec un tracé qu'il ne connaît
  pas, `step` (un tableau, lui, lirait une courbe) ; une flèche qui n'est ni `none` ni `both`, `end` (un tableau
  connaît aussi `start`). Le `point` de chaque bout est l'accroche de sa forme ; un lien dont une forme manque n'a
  pas de point et n'est pas tracé, comme dans le diagramme.
- **Champ `diagram`** (facultatif, écrit par la conversion seule) : ce qu'une forme, un lien ou un tracé portait
  et que son objet du tableau n'a pas, gardé tel quel. Par exemple `{ "collapsed": true, "style": { "italique":
true } }`. Y vont : le repli et le côté d'une carte mentale, la hauteur de la boîte d'un texte (`height`, tout
  texte en a une), la taille et le gras du texte d'un cadre, une valeur d'un type inattendu ou que le tableau
  lirait autrement (`"arrow": "start"`, `"path": "zigzag"`, un côté inconnu), tout champ d'une version plus
  récente, et, pour un tracé, ses champs `type`, `z` et `diagram`, qui ont un sens dans un tableau. Aucun outil
  ne le lit ; c'est un champ inconnu d'un objet connu, gardé à chaque écriture et à la synchronisation.
- **Ce qui n'est pas repris** : la vue du diagramme (`viewport`). La dernière vue d'un tableau est propre à
  chaque appareil ; la copie s'ouvre comme tout tableau ouvert pour la première fois (son premier cadre, sinon
  tout le tableau).
- **Compte rendu** (`ConversionReport`) : le nombre de post-its, cadres, textes, formes, connecteurs et tracés,
  puis ce qu'il faut savoir : entrées d'encre illisibles (objets inconnus), liens dont une forme manque (gardés,
  non tracés), formes d'un côté négatif (gardées, non dessinées), objets qui gardent un champ `diagram` (hors la
  seule hauteur d'un texte), formes et tracés au-delà des bornes du plan (gardés où ils sont).

Le dossier de démonstration et le modèle « Voyage » passent par la même fonction ; leurs objets, sans clé `z`,
sont écrits par `whiteboards_write`, qui les empile dans l'ordre (`templates/instantiate.ts`). Depuis le lot W1.8,
la rétrospective du dossier de démonstration vient du modèle du même nom (`whiteboard/templates.ts`), avec les mêmes
objets que la conversion donnait, la teinte des deux cadres en plus.

**Modèles de tableau** (lot W1.8, #626) : rien dans le format. Ce sont des objets `frame`, `note` et `text` ordinaires,
aux identifiants tirés à chaque pose, sans marque de leur origine.

## Tableau reçu par une version d'avant

Une version d'Inkoi qui ne connaît pas le type garde la page telle quelle, entière dans `pages.content`, sans la
réécrire. Une fois à jour, la base range ces tableaux à l'ouverture (`settle_inline_whiteboards`), après une
sauvegarde étiquetée `before-whiteboard-regions`, sans changer ni leur date ni leur contenu.

## Ce que fait la vue (lots W1.2 à W1.4)

La vue (`src/features/whiteboard/`, #620 à #622) ouvre une page Tableau blanc sur un canevas infini. Ce qu'elle
lit et écrit du format :

- **Lecture** : la page légère (enveloppe et résumé des régions), puis `whiteboards_regions` pour les régions de
  l'écran et de leur couronne, par lots. « Tout afficher » et la mini-carte ne lisent que les bornes des résumés et
  des cadres.
- **Écriture** : `whiteboards_write`, à la fin de chaque geste, jamais pendant (décision de l'auteur, #621) : un
  déplacement, un redimensionnement, une rotation ou une sélection déplacée se dessinent à l'écran sans passer
  par le cœur, et s'écrivent une fois. `items` porte l'objet **entier**, avec tous ses champs, connus ou non ;
  `removed`, les identifiants retirés ; `background`, le fond.
- **Tracés** : un tracé neuf part sans `z` : le cœur le pose devant et rend sa clé et sa région. Un tracé coupé
  par la gomme garde son identifiant pour son premier morceau ; les suivants en reçoivent un, avec la même clé `z`.
  La gomme ne prend que de l'encre.
- **Objets** (post-it, forme, texte, image, cadre ; lot W1.3) : créés, déplacés, redimensionnés, tournés, teintés,
  réécrits. Ce que la vue écrit, par type :

  | Type        | Champs écrits à la création                                                                                                    | Remarques                                                                                                                        |
  | ----------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
  | `note`      | `x`, `y`, `width`, `height`, `rotate`, `hue` (`yellow`), `text`, `fontSize` (20), `bold`                                       | 200 × 200 d'un clic                                                                                                              |
  | `shape`     | `shape`, `x`, `y`, `width`, `height`, `rotate`, `hue` (`blue`), `fill`, `text`, `bold`                                         | `shape` : un identifiant de `diagram/library.ts` ; 160 × 90 depuis l'outil, la taille de la bibliothèque depuis l'onglet Insérer |
  | `text`      | `x`, `y`, `width` (320), `text`, `fontSize` (24), `font` (`inter`), `hue` (`null`), `rotate`, `bold`                           | pas de `height` : il grandit vers le bas ; laissé vide, il est retiré                                                            |
  | `frame`     | `x`, `y`, `width`, `height`, `title`, `hue` (`null`)                                                                           | pas de `rotate` : un cadre ne tourne pas ; il ne possède rien et se déplace seul                                                 |
  | `image`     | `ref`, `x`, `y` (centre), `width`, `ratio`, `rotate`                                                                           | `ref` : une pièce jointe (ADR 0020), jamais l'image elle-même                                                                    |
  | `connector` | `from` et `to` (`item`, `side` s'il est choisi, `point`), `path` (`curve`), `arrow` (`end`), `dashed`, `hue` (`null`), `label` | lot W1.4 ; `point` réécrit avec ses objets (« Connecteurs »)                                                                     |

  `fontSize` s'écrit sur une forme quand on change la taille de son texte ; `font` ne s'écrit que sur un texte.
  Les nombres sont arrondis au dixième. Une valeur que la barre de la sélection ne sait pas régler pour un type
  n'est jamais écrite dans cet objet.

- **Empilement** : la vue ne calcule aucune clé. Un objet neuf part sans `z` (le cœur le pose devant). « Devant »
  et « Derrière » envoient l'objet sans `z`, avec une place (`places` : `front` ou `back`) ; en attendant la
  réponse, l'objet se montre à la place demandée sous une clé provisoire, qui n'est jamais écrite. La place
  `above` n'est pas demandée par cette version. **L'encre se dessine au-dessus des objets**, quelle que soit sa
  clé `z` (tuiles de canevas pour l'encre, éléments HTML pour les objets) : une clé ne se compare qu'entre objets,
  ou entre tracés (ADR 0023, « Constats du lot W1.3 », à confirmer par l'auteur).
- **Texte** (`text`, ou `title` d'un cadre) : envoyé entier, 400 ms après la dernière frappe ; le cœur en déduit
  la différence pour son `Y.Text`. Ce qui est tapé part aussi quand le champ est quitté, avant de changer de page
  ou d'onglet et avant de fermer l'application. Un texte reçu d'un autre appareil pendant la frappe est fusionné
  avec ce qui est tapé, dans le champ, avant d'être renvoyé.
- **Collage** (ADR 0023 § 8) : une image devient un objet `image` (pièce jointe) ; un texte, un `note`, ou un
  `text` au-delà de 280 caractères ou de 8 lignes ; des objets copiés d'un tableau (type
  `application/x-inkoi-whiteboard` du presse-papiers : `{ "board": "<tableau>", "items": [...] }`, objets
  entiers sans `z`, connecteurs compris) sont posés sous de nouveaux identifiants. Un fichier d'image déposé
  depuis une autre application devient une image ; un autre fichier n'est pas importé. Un glisser parti de la
  fenêtre n'importe jamais rien ; seule une forme de la bibliothèque (type `application/x-inkoi-shape`, son
  identifiant) se pose, là où on la lâche. Les trois formes qui ont leur objet sur un tableau deviennent cet
  objet : `note` un post-it, `container` un cadre, `text` un texte.
- **Objet d'un type inconnu** : une boîte en pointillés s'il a `x`, `y`, `width` et `height`, rien sinon. Aucun
  outil ne l'écrit : il ne se déplace pas, ne se teinte pas, n'est pas pris par le lasso ni copié. Touché, il est
  choisi seul, et seule sa boîte se supprime (`removed`) ; « Annuler » le rend tel quel. Un type connu auquel il
  manque un champ de sa boîte se dessine et se traite de même.
- **Connecteurs** (lot W1.4) : créés, réglés, rattachés, étiquetés et supprimés ; ils suivent leurs objets et
  disent leurs bouts disparus (« Connecteurs », plus haut). Les versions des lots W1.2 et W1.3 les affichaient
  sans les écrire : le `point` d'un connecteur qu'elles ont vu bouger date d'avant ; il est remis à jour à la
  prochaine écriture du connecteur ou de l'un de ses objets.
- **Tracé dont un point est illisible** : dessiné avec ses autres points ; ni la gomme ni le lasso ne le prennent,
  le réécrire perdrait ce point.
- **Encres** : `currentColor` (l'encre du texte du thème) et `DRAWING_INKS`, surligneurs `HIGHLIGHTERS`
  (`contentColors.ts`), celles du mode tableau des diagrammes. **Teintes** des objets : `DiagramHue` (`--hue-*`),
  effacées en contraste élevé.
- **Bornes du plan** : un tracé s'arrête au bord, une sélection déplacée aussi ; un objet seul qui en sortirait
  n'est pas écrit. Rien n'est envoyé au cœur pour être refusé (`whiteboardOutOfBounds`).
- **Attente d'un journal** : `pages_awaits_journal` vrai (enveloppe ou région), la vue est en lecture seule, avec
  l'avis et « Faire une copie modifiable ». Une écriture refusée entre-temps (`awaitingJournal`) est défaite à
  l'écran et dite ; un tracé ou un objet neuf reste affiché et repart quand l'attente est levée.
- **Écriture refusée** : l'écran revient à ce que le cœur a, pour chaque objet qu'aucune autre écriture en route
  ne nomme (deux écritures du même objet refusées coup sur coup ne laissent rien que le cœur n'a pas). Un geste
  est à annuler si le cœur l'a, à rétablir s'il l'a eu, et sort de l'historique s'il ne l'a jamais eu.
- **Lecture et écriture croisées** : pour les tracés et les objets d'une écriture partie ou revenue pendant
  qu'une lecture de région était en route, ce qui est à l'écran fait foi, quel que soit l'ordre des réponses ; la
  région est relue ensuite. L'enveloppe et les résumés ne sont repris que d'une lecture de la page qui n'a croisé
  aucune écriture, faite par la vue une fois ses écritures revenues.
- **Identifiant renommé** (`renamed`) : les régions concernées sont relues.
- **Dernière vue** : hors du contenu, dans le stockage local de l'appareil (`notylus.whiteboard.views`).
- **Page entière** (copie, « Dupliquer ») : l'enveloppe plus les objets de toutes les régions, sans `regions`
  (`fullPage`, `src/features/export/fullPage.ts`). La page légère, elle, n'écrirait que l'enveloppe.

Le moteur de démonstration (`npm run dev`) porte un tableau d'exemple et une rétrospective tirée du
modèle (lot W1.8), lit et écrit comme le cœur, crée un tableau avec son contenu comme lui
(`createWhiteboardBeside`), et met en attente un tableau importé d'une archive (il ne tient aucun état Yjs).
