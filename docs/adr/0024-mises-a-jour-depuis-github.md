# 0024. Mises à jour depuis les releases GitHub

- Statut : **accepté** (29 décembre 2026, demandé par l'auteur)
- Révise : l'ADR [0011](0011-outillage-et-publication.md), pour la source des mises à jour
- Lié à : [SIGNATURE.md](../SIGNATURE.md), `crates/bestiaire-updater`, `src-tauri/src/updates.rs`

## Contexte

Inkoi cherchait ses mises à jour dans le manifeste du site du Bestiaire, où il est masqué : aucune version ne pouvait
être trouvée. Baku, Datanuki et Gitsune les lisent maintenant dans leurs releases GitHub. Le dépôt d'Inkoi doit devenir
public, ce qui rend ses releases lisibles sans jeton.

## Options

1. **`tauri-plugin-updater` et `latest.json`** (Gitsune, Datanuki). L'adresse `releases/latest` de GitHub ignore les
   préversions, et toutes les versions d'Inkoi en sont pour l'instant : aucune ne serait proposée.
2. **Liste des releases par l'API publique** (Baku, son ADR 0025). Les préversions y sont, avec la taille et l'empreinte
   de chaque fichier. Même moteur d'origine qu'Inkoi, réglages et fenêtre gardés.

## Décision

L'option 2.

- Inkoi lit la liste de ses releases, sans compte ni jeton, et y prend l'installateur de son système et son `.sig`.
- **Signature obligatoire** : rien n'est téléchargé sans une empreinte et une signature minisign valable pour la clé
  compilée et pour le nom du fichier, qui doit porter exactement la version annoncée : un ancien installateur signé
  ne peut pas être servi comme une version plus récente. L'empreinte seule, acceptée jusqu'ici, ne protège pas d'une release falsifiée.
  Une version compilée sans clé annonce les suivantes et ouvre leur page.
- Les adresses sont bâties par Inkoi à partir du tag et du nom, jamais lues dans la réponse.
- Un brouillon n'est pas annoncé, ni une release qui n'a pas encore l'installateur de ce système : les trois systèmes
  compilent en parallèle et joignent leurs fichiers à des moments différents.

## Conséquences

- Rien ne marche tant que le dépôt est privé (GitHub répond 404), ni tant que `src-tauri/updates.pub` n'existe pas.
- Les versions déjà installées (0.2.0-beta.19 et avant) lisent encore le site : la suivante s'installe à la main, une
  fois.
- GitHub accepte 60 demandes anonymes par heure et par adresse. Inkoi en fait une au lancement, puis une toutes les six
  heures ; derrière l'adresse partagée d'une grande entreprise, une recherche peut échouer, et elle est refaite plus
  tard.
- GitHub voit l'adresse IP de chaque recherche : la page de confidentialité le dit.
