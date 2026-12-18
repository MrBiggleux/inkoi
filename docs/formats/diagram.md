# Format des diagrammes (`schema: 1`)

Contenu JSON d'une page de type `diagram` (ADR 0008, #119). Il ne dépend pas de la bibliothèque
d'affichage (React Flow) : l'éditeur le traduit à l'ouverture et à l'enregistrement
(`src/features/diagram/`). Le cœur Rust le garde tel quel (`content` opaque).

```jsonc
{
  "schema": 1,
  "mode": "flow",
  "nodes": [
    {
      "id": "decision",
      "shape": "diamond",
      "x": 298,
      "y": 288,
      "width": 140,
      "height": 100,
      "text": "Solde suffisant ?",
      "style": { "hue": "orange", "fontSize": 14, "bold": false },
    },
  ],
  "edges": [
    {
      "id": "e4",
      "source": "decision",
      "target": "manager",
      "sourceSide": "bottom",
      "targetSide": "top",
      "label": "oui",
      "path": "step",
      "arrow": "end",
      "dashed": false,
      "hue": null,
    },
  ],
  "ink": [],
  "viewport": { "x": 80, "y": 40, "zoom": 0.85 },
}
```

## Champs

| Champ      | Type                              | Rôle                                                                                                                            |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `schema`   | entier                            | Version du format. Une version inconnue (plus récente) n'est jamais ouverte en écriture.                                        |
| `mode`     | `flow`, `org`, `mindmap`, `board` | Type de diagramme : `mindmap`, carte mentale (#120) ; `board`, tableau blanc (#122), qui ne se crée plus (#624). Voir plus bas. |
| `nodes`    | liste de formes                   | Voir ci-dessous.                                                                                                                |
| `edges`    | liste de connecteurs              | Voir ci-dessous.                                                                                                                |
| `ink`      | liste                             | Calque d'encre du tableau blanc (#122) : tracés des carnets, voir plus bas.                                                     |
| `viewport` | `{ x, y, zoom }`                  | Dernière vue du canevas.                                                                                                        |

**Forme** (`nodes[]`) :

- `id` (texte, unique dans le diagramme), `x`, `y` (coin supérieur gauche, en pixels du
  canevas), `width`, `height` : obligatoires ;
- `shape` : identifiant de la bibliothèque (`src/features/diagram/library.ts`, #230), par exemple
  `rectangle`, `rounded`, `diamond`, `cylinder`, `flowTerminator`, `bpmnExclusive`, `umlClass`,
  `erTable`, `orgPerson`, `netServer`, `uiBrowser`, `picRocket`. Un identifiant publié ne change
  jamais. Une forme inconnue (fichier d'une version plus récente) est **gardée telle quelle** et
  affichée comme un rectangle ; seule une valeur qui n'est pas du texte devient `rectangle` ;
- `text` : texte affiché, retours à la ligne compris. Pour les formes à compartiments (`umlClass`,
  `umlInterface`, `erTable`), une ligne `--` sépare les sections (titre, attributs, opérations) ;
- `style` (facultatif) : `hue` (teinte du thème : `gray`, `brown`, `orange`, `yellow`, `green`,
  `blue`, `purple`, `pink`, `red`, ou `null` pour les couleurs par défaut), `fontSize` (pixels),
  `bold`.

**Carte mentale** (`mode: "mindmap"`, #120, `src/features/diagram/mindmap.ts`) : le même format,
lu comme un arbre.

- l'arbre se lit dans les connecteurs, du parent vers l'enfant ; l'**ordre des connecteurs** donne
  l'ordre des enfants. Un connecteur qui donnerait un second parent ou formerait une boucle reste
  tracé, mais ne compte pas dans l'arbre ;
- une forme sans parent est une **racine** ; la première est le sujet central, chacune garde sa
  place et son arbre se range autour d'elle ;
- deux champs facultatifs sur une forme : `collapsed: true` (branche repliée, descendants cachés)
  et `side` (`left` ou `right`, côté d'une branche du premier niveau ; sinon réparti pour
  équilibrer) ;
- `x`, `y`, `width` et `height` sont **recalculés** par la mise en page automatique à chaque
  changement : une carte reste lisible telle quelle par un lecteur qui ne connaît que les flux ;
- les connecteurs de l'arbre sont des courbes sans flèche (`path: "curve"`, `arrow: "none"`),
  accrochés du côté de l'enfant ; sans couleur propre, ils prennent celle de leur branche.

**Tableau blanc** (`mode: "board"`, #122, `src/features/diagram/board.ts`) : des formes libres
(notes `note`, cadres `container`, textes `text`, et toute la bibliothèque) et un calque d'encre.

> **Ce mode ne se crée plus** (ADR 0023 § 5, lot W1.6, #624). Le tableau blanc est un type de page
> à part, sur un canevas infini : [`whiteboard.md`](whiteboard.md). Rien dans l'application ne
> fait plus passer un diagramme en mode `board` : ni le bouton « Commencer un tableau blanc » d'un
> diagramme vide (page et bloc), ni le dossier de démonstration, ni le modèle « Voyage ». Un
> diagramme déjà en mode `board`, page ou bloc d'un document, **s'ouvre et se modifie comme
> avant** : ce format reste lu et écrit tel qu'il est décrit ici, sans migration. Ce qui le
> recopie (dupliquer, version restaurée, archive, modèle personnel, synchronisation) le recopie
> tel quel. Le menu d'une page Diagramme en mode `board` propose « Convertir en tableau blanc » :
> une copie en page Tableau blanc, créée à côté, l'original intact
> ([`whiteboard.md`](whiteboard.md), « Tableau converti d'un diagramme »).

- `ink` : tracés au format des carnets (`InkStroke` : `id`, `tool` `pen` ou `highlighter`,
  `color`, `size`, `points` `{ x, y, p }`), en coordonnées du canevas comme les formes ; la
  couleur `currentColor` suit le texte du thème ;
- une entrée de `ink` illisible (tracé abîmé, version plus récente) est **gardée telle quelle**
  et n'est pas tracée ;
- un cadre déplacé emporte les formes et les tracés qu'il contient entièrement ; rien n'est
  enregistré pour cela, l'appartenance se lit à la position.

**Bloc diagramme** (#123, `src/features/editor/diagramBlock.tsx`) : un nœud `diagram` d'un
document garde ce même contenu dans `attrs.diagram` (`null` pour un bloc qui vient d'être
inséré). Aperçu et exports passent par `diagramSvg` (`svg.ts`) : SVG autonome, couleurs du thème à
l'écran, couleurs fixes de `contentColors.ts` (`DIAGRAM_PRINT`) dans les exports (PNG pour Word).
Le texte des formes et des connecteurs est indexé pour la recherche (`search.rs`,
`searchText.ts`).

**Conversion depuis Mermaid** (`mermaidImport.ts`) : un `flowchart` / `graph` (sens `TB`, `TD`,
`BT`, `LR`, `RL`) devient un diagramme `flow` : formes (`[]` rectangle, `()` arrondi, `{}`
losange, `(())` cercle, `([])` terminateur, `[()]` cylindre, `{{}}` hexagone, `[//]`
parallélogramme), liens (étiquettes `|texte|` ou `-- texte -->`, pointillés `-.->`, sans flèche
`---`, chaînes `A --> B --> C`, groupes `A & B`), mise en page par couches. Sous-graphes, styles et
classes sont ignorés ; les autres types de diagrammes Mermaid ne se convertissent pas et leur bloc
reste tel quel.

**Assistant du diagramme** (#125, `diagramAi.ts`, `DiagramAiDialog.tsx`) : l'IA échange avec deux
formats texte qu'elle connaît bien, relus par le code existant. Une carte mentale part et revient
en liste Markdown imbriquée (`parseOutline` → `outlineToMindmap`, mise en page de `layoutMindmap`) ;
un flux en `flowchart` Mermaid (`flowMermaid`, identifiants courts `n1`, `n2`… ; retour par
`mermaidToDiagram`). Compléter n'ajoute que du neuf : branches rapprochées par leur texte, formes
reconnues par leur identifiant court, nouvelles formes posées sous celle à laquelle elles se
rattachent ; rien n'est retiré ni renommé. Transformer en plan (`outlineDocument` : un titre par
branche, des listes dessous ; liste numérotée pour un flux) ou en tâches (`diagramTasks` : feuilles
d'une carte mentale, étapes d'un flux, notes d'un tableau blanc) se fait sans IA. Toute proposition
passe par un aperçu (`diagramSvg`) avant d'être appliquée en un seul pas d'historique.

**Exports et synchronisation** (#124) : une page Diagramme s'exporte en SVG, en PNG (deux pixels par
unité du canevas) et en PDF (A4, paysage pour un diagramme plus large que haut), aux couleurs
d'impression de `diagramSvg`. Elle se synchronise forme par forme (`ydiagram.rs`, voir
[SYNC-FORMAT.md](../SYNC-FORMAT.md)).

**Import** (#234, `src/features/diagram/import/`) : draw.io (`.drawio`, `.xml`, `.drawio.svg`,
pages compressées ou non) et Visio (`.vsdx`) deviennent des formes et connecteurs de ce format,
ajoutés à côté du diagramme ouvert. Formes reconnues par leur style draw.io ou leur master Visio
(`NameU`), sinon rectangle ; couleurs ramenées à la teinte du thème la plus proche ; images,
objets incorporés et connecteurs sans extrémité ignorés (et comptés). L'ancien `.vsd` binaire est
refusé : l'enregistrer en `.vsdx` dans Visio.

**Connecteur** (`edges[]`) :

- `id`, `source`, `target` (identifiants de formes) : obligatoires ;
- `sourceSide`, `targetSide` : `top`, `right`, `bottom`, `left` (point d'accroche) ;
- `label` : texte posé sur le connecteur ;
- `path` : `step` (angles droits, par défaut), `straight`, `curve` ;
- `arrow` : `end` (par défaut), `both`, `none` ;
- `dashed`, `hue` : pointillés, teinte du thème.

Un connecteur dont un bout n'existe plus est gardé mais n'est pas tracé.

## Règles

- **Couleurs** : jamais de couleur en dur, seulement des teintes du thème (`--hue-*`), qui
  s'effacent en contraste élevé. Les exports (#124) les résolvent dans les couleurs de contenu.
- **Lecture** (`readDiagram`) : une page vierge donne un diagramme vide ; un contenu illisible
  (forme sans coordonnées, connecteur sans bouts…) ou d'une version plus récente n'est ni affiché
  en écriture ni remplacé. Les champs inconnus d'une forme sont gardés.
- **Évolution** : un nouveau champ facultatif garde `schema: 1` ; un changement de sens d'un
  champ existant passe à `schema: 2`, avec une migration testée qui relit les diagrammes `1`.
