# Format d'une page Tableau de bord (C6.1)

Une page Tableau de bord (`kind: "dashboard"`, schéma 1) range des **widgets** sur une grille de 12
colonnes. Chaque widget porte sa **requête** (quelles données) et son **rendu** (comment les montrer) ;
le cœur exécute les requêtes (`dashboard.rs`, ADR 0006), l'interface ne fait qu'afficher. Le cœur
vérifie la forme (`content.rs`, `validate`) : `widgets` est une liste d'objets ayant chacun un `id`.
Les champs inconnus d'une version plus récente, widget ou rendu compris, sont gardés tels quels.

```json
{
  "widgets": [
    {
      "id": "w1",
      "title": "Clients",
      "x": 0,
      "y": 0,
      "w": 3,
      "h": 2,
      "view": { "type": "count" },
      "query": {
        "source": "database",
        "pageId": "…",
        "viewId": "v-open",
        "filters": [{ "propertyId": "statut", "operator": "equals", "value": "Client" }],
        "filterMode": "and"
      }
    },
    {
      "id": "w2",
      "title": "À propos",
      "x": 3,
      "y": 0,
      "w": 6,
      "h": 2,
      "view": { "type": "note", "text": "…" }
    }
  ]
}
```

## Placement

| Champ | Rôle                                                        |
| ----- | ----------------------------------------------------------- |
| `x`   | Colonne de gauche, de 0 à 11.                               |
| `y`   | Ligne du haut, à partir de 0 (une ligne : 6 rem à l'écran). |
| `w`   | Largeur en colonnes, de 2 à 12 ; `x + w` ne dépasse pas 12. |
| `h`   | Hauteur en lignes, de 1 à 8.                                |

Aucun chevauchement : un widget déplacé ou agrandi garde sa place, ceux qu'il touche descendent, puis
tout remonte autant que possible (`src/features/dashboard/model.ts`, `settle`). Une valeur hors grille
est ramenée dedans à la lecture. Ordre de tabulation : lignes, puis colonnes.

## Rendus (`view.type`)

| Type    | Affiche                                                               |
| ------- | --------------------------------------------------------------------- |
| `count` | Le nombre de lignes retenues par la requête, et le total de la base.  |
| `note`  | Le texte `view.text`, sans requête.                                   |
| autre   | Rendu d'une version plus récente : conservé, signalé, jamais réécrit. |

## Requête (`query`)

`source: "database"` : les lignes de la base `pageId` ; si `viewId` est donné, les filtres de cette vue
s'appliquent, puis les `filters` propres au widget (même forme que ceux des vues, `filterMode` « et »
ou « ou », groupes imbriqués). Les tris n'ont pas de sens pour un comptage et sont ignorés.

Commande `dashboard_run(widgets, today)` : l'interface envoie les widgets affichés (même pas encore
enregistrés) ; le cœur regroupe les requêtes par base et lit les lignes de chaque base **une seule fois**
(`SqliteStore::count_rows`). Résultat par widget : `{ id, count, total }` ou `{ id, error }`, avec
`error` parmi `pageNotFound`, `notDatabase`, `viewNotFound`, `unsupportedQuery` (filtre sur une
formule, une relation…), `unknownSource`. Un widget en erreur n'empêche pas les autres.

Cible (ADR 0007) : 6 widgets sur la base de 20 000 lignes en moins de 200 ms ; mesuré à 80 à 86 ms
(`docs/PERFORMANCE.md`).
