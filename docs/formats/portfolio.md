# Format des portfolios (`schema: 1`)

Contenu JSON d'une page de type `portfolio` (#232) : une collection d'images, de vidéos, de liens,
de fichiers et de notes. L'interface le lit et l'écrit (`src/features/portfolio/`) ; le cœur Rust
le garde tel quel (`content` opaque).

```jsonc
{
  "schema": 1,
  "layout": "masonry",
  "sort": "manual",
  "items": [
    {
      "id": "a1",
      "kind": "image",
      "title": "Affiche — Printemps",
      "caption": "Version retenue",
      "tags": ["Affiches"],
      "attachment": {
        "id": "3f2a….png",
        "name": "affiche.png",
        "mime": "image/png",
        "size": 482113,
      },
      "thumbnail": "9c1e….jpg",
      "ratio": 1.33,
      "addedAt": "2026-11-15T09:00:00.000Z",
    },
    {
      "id": "b2",
      "kind": "video",
      "title": "",
      "tags": [],
      "url": "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
      "addedAt": "2026-11-15T09:05:00.000Z",
    },
  ],
}
```

| Champ    | Valeurs                             | Rôle                                                                   |
| -------- | ----------------------------------- | ---------------------------------------------------------------------- |
| `schema` | entier                              | Version du format. Plus récent que l'application : rien n'est réécrit. |
| `layout` | `masonry`, `grid`, `list`           | Disposition (mosaïque, grille, liste).                                 |
| `sort`   | `manual`, `recent`, `title`, `kind` | Tri ; `manual` suit l'ordre de `items` (réordonnable).                 |
| `items`  | liste                               | Éléments, du premier au dernier en ordre manuel.                       |

**Élément** (`items[]`) :

- `id` (texte, unique) et `kind` : obligatoires. `kind` : `image`, `video`, `link`, `file`, `note` ;
  un type inconnu (version plus récente) est gardé et affiché comme un lien ;
- `title`, `caption` (légende), `tags` (étiquettes nettoyées : espaces, doublons sans la casse,
  60 caractères) ;
- `url` : page web, vidéo en ligne (YouTube, Vimeo, Dailymotion, Loom : lue dans le lecteur intégré),
  ou image en ligne. Seules les adresses `http(s)` sont acceptées à l'ajout ;
- `attachment` : fichier local enregistré en pièce jointe (`attachments/<id>`), comme le bloc
  Fichier des documents : il part avec l'export complet et la synchronisation ;
- `thumbnail` : pièce jointe de la vignette réduite d'une image (640 px, JPEG), `ratio` : hauteur /
  largeur, pour la mosaïque ;
- `text` : texte d'une note ;
- `addedAt` : date d'ajout (ISO 8601).

Les champs inconnus sont gardés à la relecture. Un contenu abîmé (élément sans `id` ou sans
`kind`) n'est pas ouvert en écriture.

**Bloc de document** `portfolioView` (`/Portfolio`) : `pageId` (le portfolio affiché), `kind`
(type affiché seulement, ou `null`), `limit` (nombre d'éléments, 12 par défaut). Il affiche le
portfolio en lecture ; les modifications se font dans sa page.
