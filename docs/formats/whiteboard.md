# Format des tableaux blancs (`schema: 1`)

Contenu JSON d'une page de type `whiteboard` (ADR 0023 § 3, lot W1.1, #619) : un plan sans pages, où l'on pose
des tracés, des post-its, des formes, des textes, des images, des cadres et des connecteurs. Le cœur Rust en est
la source de vérité : il valide le contenu, range les objets, tient l'empilement et les bornes
(`crates/inkoi-core/src/whiteboard.rs`, `content.rs`). La vue arrive au lot W1.2 : d'ici là, rien ne crée ni
n'affiche un tableau (« Sans vue », plus bas).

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
  n'a de boîte.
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
  `updatedAt`. Une écriture sans effet (objet renvoyé tel quel, retrait d'un objet absent, écriture vide) ne
  réécrit aucune région et rend la date que le tableau avait : elle ne change pas.

- **Écrire la page** (`pages_update`) avec un contenu qui porte `regions` n'écrit que l'enveloppe : les objets
  des régions restent ceux de la table. Un tel contenu qui porterait un objet de région est refusé
  (`invalidContent`), il y serait perdu sans bruit. Sans `regions`, c'est la forme d'échange : tout le tableau
  est remplacé (version restaurée, import, synchronisation).
- **Refus** : une page qui n'est pas un tableau, un objet sans identifiant ou nommé deux fois (`invalidContent`) ;
  un schéma plus récent (`readOnlyContent`) ; un tableau qui attend un journal d'un autre appareil
  (`awaitingJournal`, comme toute page qui attend) : tant que son enveloppe l'attend rien ne s'écrit, puis seuls les tracés écrits ou retirés dans une région en attente
  sont refusés ; `pages_update` avec un contenu l'est tant qu'une partie attend (`docs/SYNC-FORMAT.md`, « Page et
  journaux dans le désordre »).
- **Tenu en Yjs dès sa création** (ADR 0023 § 4, amendement du 9 décembre 2026, #653) : créer un tableau écrit sa
  page et l'état Yjs de son enveloppe, vide, dans la même transaction, synchronisation configurée ou non. Un
  tableau **sans état d'enveloppe** n'a pas été créé sur cet appareil (page reçue du coffre, archive importée,
  base ou corbeille d'avant ce lot) : il attend ses journaux, donc se lit sans s'écrire (`awaitingJournal`), et
  rien ne l'amorce. Son titre, son icône et sa place se changent toujours. On en sort par l'arrivée des journaux,
  ou par une copie, qui est un tableau créé ici : « Faire une copie modifiable » (`pages_copy_awaiting`) ou une
  version restaurée comme copie.

## Ce qui suit le tableau

- **Recherche** : le texte des post-its, des formes et des textes, le titre des cadres, l'étiquette des
  connecteurs (blocs `w:<id>`). Pas l'encre.
- **Pièces jointes** : le `ref` d'une image compte comme une citation, dans l'enveloppe comme dans les régions ;
  une version et la corbeille la gardent.
- **Corbeille** : les régions partent et reviennent avec la page, à l'identique.
- **Archive** : la forme d'échange, donc un aller-retour à l'identique.
- **Versions** (ADR 0018) : un morceau par région, plus l'enveloppe. Deux versions qui ne diffèrent que d'un
  tracé ne stockent qu'une région de plus.
- **Synchronisation** : un état Yjs pour l'enveloppe et tous les objets qui ne sont pas des tracés, un état par
  région pour ses tracés, journal au format 4 (`docs/SYNC-FORMAT.md` § 5, « Tableaux blancs »). Ce découpage
  n'est pas celui du rangement en base : une région rangée porte ses tracés et ses objets.

## Tableau reçu par une version d'avant

Une version d'Inkoi qui ne connaît pas le type garde la page telle quelle, entière dans `pages.content`, sans la
réécrire. Une fois à jour, la base range ces tableaux à l'ouverture (`settle_inline_whiteboards`), après une
sauvegarde étiquetée `before-whiteboard-regions`, sans changer ni leur date ni leur contenu.

## Sans vue (lot W1.1)

Le cœur connaît le type, l'interface n'a pas encore de vue (`drawnSchema('whiteboard') === 0`,
`src/lib/pageKinds.ts`). Rien ne propose de créer un tableau. Un tableau reçu d'un autre appareil ou d'une
archive apparaît dans l'arbre avec son nom et son icône, et s'ouvre sur l'avertissement d'une page en lecture
seule, sans éditeur : rien n'est réécrit. Le moteur de démonstration (`npm run dev`) porte un tableau d'exemple
et les deux commandes, pour le lot W1.2.
