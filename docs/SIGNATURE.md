# Publication et signature des mises à jour

Les versions de Notylus se compilent **sur un poste**, pas sur GitHub Actions (minutes comptées,
ADR 0011). Le script commun de la suite, `npm run publication`, compile les installateurs du
système courant, les signe et prépare les notes de version pour le site du Bestiaire.

## Pourquoi signer

La mise à jour automatique (#72) téléchargera l'installateur depuis le site du Bestiaire et en
vérifiera la taille et l'empreinte SHA-256. L'empreinte ne protège que d'un fichier abîmé : si
le site était compromis, elle le serait avec lui. La **signature** (minisign, celle de
`tauri signer`) protège de ce cas : seul le détenteur de la clé privée peut signer, et la clé
publique est compilée dans l'application. Une mise à jour sans signature valide sera refusée.

## 1. Créer la paire de clés (une fois)

Sur le poste de publication :

```sh
npx tauri signer generate -w ~/.tauri/inkoi-updates.key
```

La clé porte déjà le nom d'Inkoi (ADR 0015) : elle sert aussi après le renommage.

- **Clé privée** (`inkoi-updates.key`) et son mot de passe : jamais dans le dépôt, ni dans un
  secret GitHub (rien ne se compile plus sur Actions). Les garder en lieu sûr, avec une copie
  hors du poste (gestionnaire de mots de passe) : sans eux, plus aucune mise à jour ne pourra
  être signée, et il faudrait publier une version à installer à la main avec une nouvelle clé
  publique.
- **Clé publique** (`inkoi-updates.key.pub`) : pas secrète. Elle est versionnée dans
  `src-tauri/updates.pub` et compilée dans l'application par la mise à jour automatique (#72).

## 2. Publier une version

Après la fusion de la PR « chore(main): release x.y.z » de release-please (tag et release
GitHub créés, sans installateurs) :

```sh
git switch main && git pull
export TAURI_SIGNING_PRIVATE_KEY_PATH=~/.tauri/inkoi-updates.key
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='…'
npm run publication -- --release
```

Le script :

1. compile les installateurs de ce système (`tauri build`) ;
2. les copie dans `publication/<version>/` avec `notes.md` (section du CHANGELOG) et complète
   `publication/historique.json` ;
3. signe chaque installateur : `Notylus_x.y.z_x64-setup.exe.sig` à côté de
   `Notylus_x.y.z_x64-setup.exe` ;
4. avec `--release`, joint installateurs et signatures à la release GitHub, puis prévient le site
   du Bestiaire, qui se republie.

Un seul système par poste : lancer la même commande sous Windows, Linux et macOS (Apple Silicon
seulement, jamais d'installateur Intel ni universel). Chaque passage complète la release.

Sans clé, le script s'arrête avant de compiler (réglage `"signature": true` de la section
`publication` de `package.json`). `--sans-signature` publie quand même, pour un essai.
`npm run publication -- --aide` liste toutes les options.

## 3. Plus de compilation sur Actions

`release.yml` ne compile plus rien dès que la variable de dépôt `PUBLICATION_LOCALE` vaut
`true` : Settings › Secrets and variables › Actions › onglet **Variables** ›
**New repository variable**. release-please continue de tenir le CHANGELOG et de créer les
releases ; une exécution manuelle du workflow (Run workflow) compile toujours, en dépannage.
