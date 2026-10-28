# 0015. Nom de l'application et convention du Bestiaire

- Statut : **accepté** (28 octobre 2026) : l'application sera renommée **Inkoi** en phase 1.
- Décision soumise : n° 9 (nom de l'application)

## Constat

Les applications de la suite combinent **un mot de la technique** et **un animal du folklore
japonais**, jamais deux fois le même animal. Le visage de l'animal sert d'icône.

| Application | Mot        | Animal                     | Kanji |
| ----------- | ---------- | -------------------------- | ----- |
| Gitsune     | Git        | kitsune (renard)           | 狐    |
| Datanuki    | data       | tanuki                     | 狸    |
| Loginu      | log        | inu (chien)                | 犬    |
| Makeneko    | make       | neko (chat)                | 猫    |
| Snapitachi  | snap       | itachi (belette)           | 鼬    |
| Galerisu    | galerie    | risu (écureuil)            | 栗鼠  |
| Kodama      | ?          | kodama (esprit des arbres) | 木霊  |
| Kagiryu     | kagi (clé) | ryū (dragon)               | 竜    |

« Notylus » (note + nautilus ?) **ne suit pas la règle** : il n'y a pas d'animal japonais.

## Pistes étudiées

| Nom                | Mot + animal                 | Idée                                                                                                        |
| ------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Notsuru            | note + tsuru (grue, 鶴)      | La grue de papier plié (origami) : le papier, la patience, les mille grues du vœu. Prononçable en français. |
| **Inkoi** (retenu) | ink + koi (carpe, 鯉)        | L'encre et la carpe, symbole de persévérance. Évoque l'écriture au stylet.                                  |
| Fukunote           | fukurō (chouette, 梟) + note | La chouette du savoir. Plus long.                                                                           |

## Décision

**Inkoi** : _ink_ (l'encre) + _koi_ (la carpe, 鯉, symbole de persévérance), comme Gitsune ou
Loginu. Le visage de la carpe donnera l'icône. Le renommage fait l'objet d'une issue de la
phase 1, placée **avant** les mises à jour automatiques et l'entrée sur le site du Bestiaire.
Aucun fichier n'est renommé pendant la phase 0. Il faudra aussi vérifier que le nom est libre
(dépôts, magasins d'applications, marques).

Le précédent de Loginu (appelé Loggy jusqu'à la 0.2) sert de modèle :

- tout ce que l'on voit ou tape prend le nouveau nom ;
- ce qui est invisible et lié aux données reste tel quel : identifiant Tauri, clés de stockage
  local ;
- les anciens noms restent acceptés là où l'utilisateur a pu les écrire.

## Conséquences du renommage

- Identifiant Tauri (`io.github.mrbiggleux.notylus`) : **conservé**, comme Loginu a gardé
  `io.github.mrbiggleux.loggy`. On évite ainsi de déplacer le dossier des données, les réglages
  de la WebView et le trousseau.
- Dépôt GitHub (GitHub redirige l'ancien nom), crates `notylus-*` → `inkoi-*`, préfixes des
  événements (`inkoi://`) et des réglages, service du trousseau, dossier du coffre de
  synchronisation (`Inkoi/`, l'ancien `Notylus/` restant reconnu).
- Icône à redessiner (visage de l'animal), entrée sur le site du Bestiaire.
- Moment idéal : **avant** l'entrée sur le site du Bestiaire (phase 1) et avant la première mise
  à jour automatique, faute de quoi deux noms coexistent dans le manifeste.
