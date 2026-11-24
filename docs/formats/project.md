# Format d'une page Projet (C2.1)

Une page Projet (`kind: "project"`, schéma 1) rassemble ce qui fait un projet : son état, ses dates,
une description, ses jalons et les pages qui en font partie. Le contenu est un objet JSON ; le cœur en
vérifie la forme (`content.rs`, `validate`) et refuse une écriture mal formée. Les champs inconnus
d'une version plus récente sont gardés tels quels.

```json
{
  "status": "active",
  "description": "Nouveau site vitrine pour le lancement…",
  "start": "2026-11-03",
  "target": "2027-01-03",
  "milestones": [
    { "id": "m1", "title": "Cahier des charges validé", "date": "2026-11-10", "done": true },
    { "id": "m2", "title": "Bêta ouverte", "date": null, "done": false }
  ],
  "links": [
    { "pageId": "…", "role": "roadmap" },
    { "pageId": "…", "role": "idea" }
  ]
}
```

| Champ         | Type                               | Rôle                                                                                                                 |
| ------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `status`      | `idea`, `active`, `paused`, `done` | État affiché en tête ; `active` par défaut.                                                                          |
| `description` | texte                              | Quelques lignes ; cherchée comme bloc `d`.                                                                           |
| `start`       | `YYYY-MM-DD` ou `null`             | Début du projet.                                                                                                     |
| `target`      | `YYYY-MM-DD` ou `null`             | Échéance : jours restants ou retard affichés.                                                                        |
| `milestones`  | liste                              | Jalons : `id`, `title`, `date` (`YYYY-MM-DD` ou `null`), `done`. Chaque jalon nommé est cherché comme bloc `m:<id>`. |
| `links`       | liste                              | Pages rattachées : `pageId` et `role` (`idea`, `document`, `diagram`, `roadmap`, `tasks`, `other`).                  |

## Pages du projet

La vue (`src/features/project/`) montre deux sortes de pages, rangées par rôle :

- les **pages rattachées** (`links`), à n'importe quel endroit de l'arborescence, avec le rôle choisi ;
- les **pages rangées sous le projet** dans l'arborescence (descendants, dossiers traversés), avec un
  rôle déduit de leur type (`defaultRole`).

Une page n'apparaît qu'une fois. Une page rattachée absente (supprimée, pas encore synchronisée) n'est
pas affichée, mais son lien est gardé : elle revient avec la page.

## Index

- **Liens** (`links.rs`) : chaque `links[].pageId` donne une ligne `links(source = projet, target = page,
kind = "projectLink")`, écrite dans la même transaction que le contenu. Le projet apparaît donc dans
  les rétroliens de chaque page rattachée, sans relire une seule page.
- **Recherche** (`search.rs`, miroir `searchText.ts`, cas partagés `search_cases.json`) : description et
  titres des jalons.
- **Tâches** : la vue reprend les tâches datées (`tasks`) de toutes les pages du projet ; un jalon
  n'est pas une tâche.

## Compatibilité

Une version d'Inkoi antérieure à C2.1 voit `project` comme un type inconnu : la page reste listée,
déplaçable et renommable, en lecture seule, et son contenu n'est jamais réécrit (#94).
