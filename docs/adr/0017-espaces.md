# 0017. Espaces : plusieurs arborescences dans une même base

- Statut : **proposé** (22 novembre 2026). Rien ne s'implémente avant l'acceptation.
- Épique : E1 « Espaces et arborescence » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).

## Constat

Toutes les pages d'Inkoi vivent dans un seul arbre. Dès qu'on y range le travail, le perso, un
livre et un journal, la barre latérale s'allonge et la recherche mélange tout. L'auteur demande
des **espaces** : chacun a sa propre arborescence, et l'on passe de l'un à l'autre.

Ce qui existe déjà et qu'un espace ne doit pas casser :

- liens entre pages, rétroliens (`links`, #96) et mentions ;
- recherche plein texte (`search`, #5), tâches et rappels (`tasks`, #98), dossiers intelligents
  (#99) ;
- accueil, bibliothèque, panneau Journal et journal verrouillé (#110, #111) ;
- synchronisation par un seul coffre chiffré (#86, #101, #109), corbeille (#81), archive
  complète.

## Options

|                       | A. Une base, un espace par page                            | B. Une base par espace (un fichier `notylus.db` chacun)             |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| Liens et rétroliens   | Entre tous les espaces, comme aujourd'hui                  | Impossibles d'un espace à l'autre                                   |
| Recherche « partout » | Une requête, filtrée ou non par espace                     | Une requête par base, résultats à fusionner                         |
| Déplacer une page     | Changer son espace (une écriture, sous-pages comprises)    | Export puis import, identifiants et historique Yjs à reprendre      |
| Journal verrouillé    | Une clé, un journal                                        | Une clé et un verrou par base                                       |
| Synchronisation       | Le coffre actuel, sans changement de format pour les pages | Un coffre par espace (isolement fort, mais N phrases et N passages) |
| Isolement             | Logique (filtres de l'interface)                           | Physique (fichiers séparés)                                         |
| Coût                  | Une migration, une colonne, des filtres                    | Pool, démarrage, accueil et commandes à refaire pour N bases        |

## Choix proposé : option A, l'espace est un attribut de la page

### 1. Modèle

- Nouvelle table `spaces (id, name, icon, color, position, created_at, updated_at)`.
- Nouvelle colonne `pages.space_id` (non nulle), **sur chaque page**, sous-pages comprises,
  indexée avec `parent_id`. Le cœur la tient à jour : une sous-page prend l'espace de son parent,
  et déplacer une page vers la racine d'un autre espace change aussi l'espace de ses sous-pages
  (une seule requête récursive, dans la transaction du déplacement).
- **Migration** (nouvelle version du schéma, en transaction, après sauvegarde, testée sur une base v0.1) : un espace
  « Personnel » est créé et reçoit toutes les pages existantes. Rien ne change pour qui n'utilise
  qu'un espace.
- Le cœur reste la source de vérité (ADR 0006) : cohérence parent / enfant, déplacement, ordre des
  espaces. L'interface ne recalcule rien.

### 2. Ce qui suit l'espace courant

- **Arbre** (panneau Pages) : seulement l'espace courant ; un sélecteur en tête du panneau
  (clavier, palette, raccourci nommé) change d'espace ; le dernier ouvert est retenu par appareil.
- **Recherche** (palette) : l'espace courant d'abord, puis « dans tous les espaces » en un
  choix ; le nom de l'espace s'affiche à côté des résultats d'ailleurs.
- **Bibliothèque, dossiers intelligents** : un filtre « espace » (courant par défaut, ou tous).
- **Corbeille** : toutes les pages supprimées, avec leur espace ; une page restaurée revient dans
  son espace (ou dans l'espace courant s'il n'existe plus).

### 3. Ce qui reste commun

- **Liens, mentions, rétroliens** : d'un espace à l'autre, sans restriction.
- **Tâches et rappels**, **accueil** : tous les espaces, le nom de l'espace en étiquette ; un
  filtre par espace dans le panneau Tâches.
- **Journal** : un seul journal, rangé dans l'espace choisi (réglage, « Personnel » par défaut) ;
  la page du jour s'y crée. Le verrou (ADR 0012) ne change pas.

### 4. Synchronisation

- Les espaces voyagent dans le coffre (`devices/<appareil>/spaces.enc`, scellé par le coffre) :
  un espace créé ou renommé sur un appareil apparaît sur les autres. Fusion par espace, la
  modification la plus récente l'emporte ; un espace n'est jamais supprimé tant qu'il contient
  des pages.
- `space_id` voyage avec la page (format de version de page inchangé à part ce champ ; une
  version antérieure l'ignore et garde sa propre valeur).
- **Pas de synchronisation partielle** dans cette décision : tous les espaces vont dans le même
  coffre. Choisir les espaces synchronisés (garder un espace sur un seul appareil) viendra
  ensuite si le besoin se confirme, par un drapeau sur l'espace, sans changer ce modèle.

### 5. Plus tard, sans conflit avec ce choix

L'isolement physique de l'option B (deux fichiers de données, par exemple travail et perso sur
deux coffres différents) relève d'une autre fonction, des **profils** : choisir au démarrage le
dossier de données. Elle ne remet pas en cause les espaces et ne fait pas partie de cette
décision.

## Conséquences

- Une migration, une colonne et une table ; les commandes de pages gagnent un `spaceId` (création,
  liste, recherche) et de nouvelles commandes `spaces_*` (liste, création, renommage, apparence,
  ordre, suppression d'un espace vide).
- Le moteur de démonstration simule les espaces (ADR 0002).
- Performances (ADR 0007) : la liste des pages et la recherche filtrent par un index, jamais par
  un parcours de l'arbre ; mesuré sur le jeu de 5 000 pages réparties en trois espaces.
- L'archive complète garde les espaces ; une archive d'avant s'importe dans l'espace courant.
- Le bloc « Sommaire des pages » et le menu contextuel de l'arbre (épique E1) suivent l'espace de
  la page où ils sont.
