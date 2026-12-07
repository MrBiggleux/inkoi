# 0008. Bibliothèques de diagrammes

- Statut : **accepté** (28 octobre 2026). **Révisée par [0023](0023-tableau-blanc-infini.md)** (7 décembre 2026) pour
  sa partie tableau blanc et son plan B : le tableau blanc devient un type de page à part, sur un canevas maison ;
  le mode `board` reste lisible et modifiable, mais ne se crée plus à partir du lot W1.6. Le reste (cartes
  mentales, flux, organigrammes, bloc diagramme) ne change pas.
- Décision soumise : n° 4 (bibliothèque(s) de diagrammes)

## Contexte

Le chantier C1 demande des cartes mentales (clavier d'abord), des organigrammes et des flux, et
un tableau blanc libre (formes, connecteurs, notes, encre). Un diagramme doit pouvoir être à la
fois une page et un bloc de document.

Contraintes :

- licence compatible MIT et usage hors ligne ;
- saisie au stylet ;
- respect des thèmes (aucune couleur en dur) ;
- poids raisonnable ;
- export SVG, PNG et PDF.

## Options (licences vérifiées en octobre 2026)

|                                  | **React Flow (`@xyflow/react`)**                                                           | **Excalidraw (`@excalidraw/excalidraw`)**                                                       | **tldraw**                                                                                                                                                  | Maison sur le moteur d'encre                  |
| -------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Licence                          | **MIT**. Abonnement « Pro » facultatif (soutien et exemples)                               | **MIT**                                                                                         | **Licence propriétaire depuis le SDK 4.0** (sept. 2025) : clé de licence obligatoire en production, filigrane « made with tldraw » sauf licence commerciale | —                                             |
| Hors ligne                       | Oui                                                                                        | Oui, si on embarque les polices (`EXCALIDRAW_ASSET_PATH`). Par défaut, elles viennent d'un CDN. | —                                                                                                                                                           | Oui                                           |
| Cartes mentales et organigrammes | Excellent : nœuds React, poignées, mise en page automatique avec `d3-hierarchy` ou `elkjs` | Faible : dessin libre, pas de structure                                                         | —                                                                                                                                                           | À écrire                                      |
| Tableau blanc libre              | Possible (nœuds libres, calque d'encre), mais à construire                                 | Excellent, prêt à l'emploi, stylet compris                                                      | —                                                                                                                                                           | Encre déjà là, formes et connecteurs à écrire |
| Thèmes                           | Total : nœuds en React, styles en variables CSS                                            | Clair ou sombre seulement, palette interne, style « croquis » marqué                            | —                                                                                                                                                           | Total                                         |
| Poids                            | Faible (~50 Ko gzip, à mesurer)                                                            | Lourd (plusieurs centaines de Ko gzip, polices en plus)                                         | —                                                                                                                                                           | Nul                                           |
| Format                           | JSON nœuds + arêtes, à nous                                                                | JSON Excalidraw (stable, documenté)                                                             | —                                                                                                                                                           | À nous                                        |

**tldraw est écarté** : sa licence est incompatible avec une application gratuite distribuée
hors ligne sans clé.

## Choix proposé : React Flow pour tout, encre et formes maison pour le tableau blanc

> Le tableau blanc et le plan B ci-dessous sont révisés par l'ADR [0023](0023-tableau-blanc-infini.md).

- **Une seule base** : `@xyflow/react` porte les cartes mentales, les organigrammes, les flux
  **et** le tableau blanc. Le tableau blanc est un mode où les nœuds sont libres (note, forme,
  texte, image, cadre). Un **calque d'encre** au-dessus réutilise `src/features/ink`
  (perfect-freehand, pression, gomme, lasso), avec les coordonnées du canevas React Flow.
- **Cartes mentales au clavier** : Tab pour un enfant, Entrée pour un frère, Maj+Tab pour
  remonter, Espace pour replier, Alt+flèches pour réorganiser. La mise en page est automatique
  (`d3-hierarchy`, sans `elkjs` au départ pour le poids).
- **Format** `DiagramContent { schema: 1, mode: "mindmap"|"flow"|"org"|"board", nodes[], edges[],
ink[], viewport }`, documenté dans `docs/formats/diagram.md` et versionné. Une conversion
  **Mermaid → diagramme** est fournie pour les flux et les organigrammes (les blocs Mermaid
  existants restent intacts).
- **Bloc `diagram`** dans TipTap : aperçu SVG en lecture, édition en place ou dans la page.
- **Exports** : SVG natif (rendu du DOM de React Flow, sans dépendance), puis PNG et PDF par le
  pipeline d'export existant.
- **Plan B** : si le tableau blanc maison n'atteint pas le niveau attendu à la fin de l'épique,
  intégrer Excalidraw **uniquement** pour le mode « board », polices embarquées, chargé à la
  demande, avec un convertisseur de format. La décision se prend sur un prototype mesuré.

## Conséquences

- Une seule dépendance légère et entièrement thémable.
- Plus de travail sur le tableau blanc qu'avec Excalidraw, mais cohérent avec les carnets (même
  encre, même lasso) et avec la direction visuelle (DESIGN).
- Vérifier la licence et le poids réel au moment de l'ajout (`npm ls`, analyse du bundle) et le
  noter dans la PR.

Sources : [licence tldraw](https://tldraw.dev/legal/tldraw-license),
[clé de licence tldraw](https://tldraw.dev/sdk-features/license-key),
[xyflow (MIT)](https://www.npmjs.com/package/@xyflow/react),
[Excalidraw (MIT)](https://github.com/excalidraw/excalidraw/).
