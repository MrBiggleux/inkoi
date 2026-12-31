# Publication et signature des mises à jour

Les versions d'Inkoi se compilent **sur un poste**, pas sur GitHub Actions (minutes comptées,
ADR 0011). Le script commun de la suite, `npm run publication`, compile les installateurs du
système courant, les signe et prépare les notes de version pour le site du Bestiaire.

## Pourquoi signer

La mise à jour automatique (#72, [ADR 0024](adr/0024-mises-a-jour-depuis-github.md)) télécharge
l'installateur depuis la release GitHub et en vérifie la taille et l'empreinte SHA-256. L'empreinte
ne protège que d'un fichier abîmé : si le compte ou le dépôt était compromis, elle le serait avec
lui. La **signature** (minisign, celle de `tauri signer`) protège de ce cas : seul le détenteur de
la clé privée peut signer, et la clé publique est compilée dans l'application. Une mise à jour sans
signature valide est refusée.

## 1. Créer la paire de clés (une fois)

Sur le poste de publication :

```sh
npx tauri signer generate -w ~/.tauri/inkoi-updates.key
```

La clé porte déjà le nom d'Inkoi (ADR 0015) : elle sert aussi après le renommage.

- **Clé privée** (`inkoi-updates.key`) et son mot de passe : jamais dans le dépôt, ni dans une discussion avec un
  assistant. Dans un secret GitHub seulement si les versions se compilent sur Actions (§ 5.6). Les garder en lieu sûr, avec une copie
  hors du poste (gestionnaire de mots de passe) : sans eux, plus aucune mise à jour ne pourra
  être signée, et il faudrait publier une version à installer à la main avec une nouvelle clé
  publique.
- **Clé publique** (`inkoi-updates.key.pub`) : pas secrète. La copier telle quelle dans
  `src-tauri/updates.pub` et la versionner (commit `build: clé publique des mises à jour`) : `build.rs` la compile
  dans l'application (#72), et la variable `INKOI_UPDATE_PUBKEY` la remplace si elle est définie à la
  compilation.

  Une version compilée sans ce fichier annonce les suivantes et ouvre leur page sur GitHub, mais ne télécharge
  rien. Compilée avec lui, elle installe celles qui ont leur `.sig`. `release.yml` prévient quand le fichier
  manque, et s'arrête avant de compiler s'il existe sans le secret `TAURI_SIGNING_PRIVATE_KEY`, ou si ce secret
  n'est pas la clé privée de ce fichier. Après la signature, il relit chaque `.sig` comme le fera l'application. La
  publication depuis un poste ne fait pas ce contrôle ; le lancer à la main :

  ```sh
  cargo run -p bestiaire-updater --example verifier_signatures -- src-tauri/updates.pub publication/<version>/*-setup.exe
  ```

  **Ordre à suivre** : d'abord la clé privée là où l'on compile (poste ou secret), ensuite seulement
  `updates.pub`. La première version qui le contient s'installe à la main ; les suivantes arrivent toutes seules.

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
3. signe chaque installateur : `Inkoi_x.y.z_x64-setup.exe.sig` à côté de
   `Inkoi_x.y.z_x64-setup.exe` ;
4. avec `--release`, joint installateurs et signatures à la release GitHub, puis prévient le site
   du Bestiaire, qui se republie.

Un seul système par poste : lancer la même commande sous Windows, Linux et macOS (Apple Silicon
seulement, jamais d'installateur Intel ni universel). Chaque passage complète la release.

Sans clé, le script s'arrête avant de compiler (réglage `"signature": true` de la section
`publication` de `package.json`). `--sans-signature` publie quand même, pour un essai.
`npm run publication -- --aide` liste toutes les options.

## 3. Ce que vérifie l'application

À la recherche (au lancement, puis toutes les 6 heures, ou Réglages › Général › Rechercher maintenant), Inkoi
lit la liste publique de ses releases (`https://api.github.com/repos/MrBiggleux/inkoi/releases`), sans compte ni
jeton : le dépôt doit être **public**, sinon GitHub répond 404 et la recherche échoue. Elle prend la version la plus
récente qui a l'installateur de ce système et son `.sig` ; une préversion reçoit les suivantes de la même version, les
autres seulement avec « Proposer les préversions ». Au téléchargement : taille et empreinte données par GitHub, puis
signature avec la clé compilée, nom du fichier compris. En cas d'écart, le fichier est supprimé et rien n'est lancé.

Le nom doit porter **exactement** la version annoncée (`Inkoi_<version>_…`, ou `Inkoi-<version>-<révision>.….rpm`) :
un ancien installateur, bien que signé, ne peut pas passer pour une version plus récente. Ne pas renommer les
installateurs avant de les signer : sous un autre format de nom, la version est annoncée sans pouvoir s'installer.

## 4. Plus de compilation sur Actions

`release.yml` ne compile plus rien dès que la variable de dépôt `PUBLICATION_LOCALE` vaut
`true` : Settings › Secrets and variables › Actions › onglet **Variables** ›
**New repository variable**. release-please continue de tenir le CHANGELOG et de créer les
releases ; une exécution manuelle du workflow (Run workflow) compile toujours, en dépannage.

## 5. Signature du code macOS

Signer le code n'a rien à voir avec la signature des mises à jour (minisign, ci-dessus) : c'est ce qui permet au
**trousseau de macOS** de reconnaître Inkoi d'une version à l'autre. Un certificat **auto-signé**, créé une fois sur le
Mac de publication, suffit : gratuit, sans compte Apple.

### Pourquoi

Inkoi range ses secrets (jetons des connecteurs, clés d'IA, clé du coffre de synchronisation) au trousseau par la crate
`keyring`, qui passe sous macOS par l'ancienne API des mots de passe génériques (`SecKeychainFindGenericPassword`,
`keyring-3.6.3/src/macos.rs`), donc par le **trousseau « fichier »**. Celui-ci protège chaque élément par une liste
d'accès (`SecAccess`) : les applications de confiance y sont inscrites par l'**exigence désignée** de leur signature
(Apple, [TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains) : « The file-based
keychain uses access control lists »). Le trousseau « protection des données », qui reconnaît une application par ses
groupes d'accès, exige des droits « authorized by a provisioning profile », donc un compte de développeur Apple.

Sans certificat, Tauri ne signe pas l'application : l'exécutable garde la signature ad hoc posée par l'éditeur de
liens, dont l'exigence désignée est l'empreinte du code (`codesign -d -r- target/release/inkoi` :
`designated => cdhash H"3a92…"`). Apple ([TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)) :
une signature ad hoc « has a DR but it's tied to that specific version of the code ». Chaque compilation est donc une
autre application pour le trousseau : « Toujours autoriser » ne vaut que jusqu'à la version suivante, et chaque élément
pose sa propre question. D'où les cinq demandes au lancement (une par secret enregistré).

Deux corrections, complémentaires :

- **un seul élément** pour tous les secrets d'Inkoi sous macOS (`src-tauri/src/secrets/bundle.rs`, voir
  ARCHITECTURE.md) : une demande au plus par lancement, au lieu d'une par secret ;
- **une signature stable** : signée par le même certificat, chaque version a la même exigence désignée
  (`identifier "io.github.mrbiggleux.notylus" and certificate root = H"…"`), et l'accès accordé une fois tient.

### 1. Créer le certificat (une fois)

Dans **Trousseaux d'accès** (Applications › Utilitaires), menu **Trousseaux d'accès › Assistant de certification ›
Créer un certificat…** ([aide d'Apple](https://support.apple.com/guide/keychain-access/create-self-signed-certificates-kyca8916/mac)) :

1. **Nom** : `Inkoi Signature` (le script le cherche sous ce nom) ;
2. **Type d'identité** : Racine auto-signée ; **Type de certificat** : Signature de code ;
3. cocher **Me laisser ignorer les valeurs par défaut**, puis Continuer ; **Période de validité** : 3650 jours (le
   défaut, 365, obligerait à refaire un certificat chaque année, et un nouveau certificat est une nouvelle signature :
   une demande de plus) ; les autres écrans gardent leurs valeurs (clé RSA 2 048 bits, usage « Signature de code »),
   emplacement : trousseau **session**, ou mieux un trousseau à part (Fichier › Nouveau trousseau, « Inkoi-signature »,
   verrouillé hors des compilations) : la clé privée n'est alors utilisable que trousseau déverrouillé ;
4. vérifier dans un terminal :

   ```sh
   security find-identity -p codesigning
   ```

   La ligne `"Inkoi Signature" (CSSMERR_TP_NOT_TRUSTED)` est normale : le certificat n'est approuvé par personne
   d'autre que vous, et il sert quand même à signer. Si `codesign` refusait de signer (« unable to build chain to
   self-signed root »), ouvrir le certificat dans Trousseaux d'accès › **Se fier** › **Signature de code** :
   « Toujours approuver ».

**Le garder en lieu sûr** : clic droit sur le certificat › Exporter « Inkoi Signature »… au format `.p12`, avec un
mot de passe, dans le gestionnaire de mots de passe (comme la clé minisign). Perdu, il faudrait en créer un autre :
nouvelle signature, donc une demande d'accès de plus au lancement de la version suivante.

**Ce que protège ce certificat** : le trousseau laisse toute application signée par lui, au même identifiant, lire
l'élément des secrets d'Inkoi sans question. Qui peut signer avec sa clé privée peut donc lire tous les secrets. Elle
ne doit servir qu'à `codesign`, à votre demande (ci-dessous : « Autoriser », jamais « Toujours autoriser »).

### 2. Compiler une version signée

```sh
npm run app:build:macos
```

Le script (`scripts/macos/build.mjs`) trouve le certificat `Inkoi Signature` (ou prend `APPLE_SIGNING_IDENTITY` si elle
est définie), compile pour Apple Silicon (`tauri build --target aarch64-apple-darwin`), puis vérifie la signature.
Options : `-- --exiger-signature` (refuse de compiler sans certificat), `-- -- --bundles app` (arguments de
`tauri build`). Sans certificat, l'application se compile quand même, avec un avertissement ; `npm run app:build` et
`npm run publication` l'affichent aussi. La vérification finale la dit alors « non signée » : son paquet n'a pas de
sceau (`Contents/_CodeSignature`), et `codesign --verify` répond « code has no resources but signature indicates they
must be present ». Ce n'est pas une application abîmée : elle se lance sur le Mac qui l'a compilée.

Pour `npm run publication` (qui lance `tauri build`), exporter l'identité d'abord, l'empreinte affichée par
`security find-identity` :

```sh
export APPLE_SIGNING_IDENTITY=<empreinte de « Inkoi Signature »>
```

À chaque compilation signée, macOS demande si `codesign` peut utiliser la clé « Inkoi Signature » : mot de passe de
session (ou du trousseau à part), puis **Autoriser** à chaque fois, pas « Toujours autoriser ». Tauri appelle
`codesign` pour chaque fichier qu'il signe (l'exécutable, puis l'application) : deux questions par compilation, ou
plus. « Toujours autoriser » laisserait n'importe quel programme lancé dans votre session signer avec cette clé sans
vous le demander, donc fabriquer un programme que le trousseau prendrait pour Inkoi. Ces questions sont le prix de
cette garantie.

L'application signée a l'**exécution renforcée** (`hardenedRuntime`, défaut de Tauri) et un seul droit,
`com.apple.security.device.audio-input` (`src-tauri/Entitlements.plist`) : sans lui, le micro des notes vocales serait
refusé. Aucune bibliothèque hors du système n'est chargée (`otool -L`), la validation des bibliothèques ne gêne donc
pas.

### 3. Vérifier la signature

```sh
npm run macos:check
```

ou, sur l'application installée :

```sh
node scripts/macos/build.mjs --verifier /Applications/Inkoi.app
codesign -dv --verbose=4 /Applications/Inkoi.app
codesign -d -r- /Applications/Inkoi.app
```

Attendu : `Authority=Inkoi Signature`, `flags=0x10000(runtime)`, et une exigence désignée qui cite le certificat
(`certificate root = H"…"` ou `certificate leaf = H"…"`), **jamais** `cdhash`. Le script dit « signature stable » ou
avertit.

### 4. Essayer, dans cet ordre

**Avant tout** (rien ne doit se perdre, mais on vérifie avec de quoi tout refaire) :

- noter, depuis Trousseaux d'accès (service « Inkoi », et « Notylus » s'il en reste), chaque jeton de connecteur et
  chaque clé d'IA, dans le gestionnaire de mots de passe ;
- vérifier que l'on a la phrase secrète du coffre de synchronisation, et une copie du dossier du coffre ;
- garder l'application actuelle (copie de `/Applications/Inkoi.app` ailleurs).

**Puis la version sans certificat** (la reprise des secrets, sans la signature) :

1. lancer la nouvelle version et cliquer **Refuser à chaque question** (une par ancien élément : un « Autoriser » par
   réflexe à la deuxième en lancerait la reprise) : rien ne doit changer (les connecteurs démarrent sans leurs jetons,
   un message le dit, rien n'est effacé ; Trousseaux d'accès montre les mêmes éléments qu'avant) ;
2. la quitter, la relancer, cliquer **Autoriser** à chaque question (une par ancien élément) : les secrets passent dans
   l'élément « Inkoi » (compte `secrets`), les anciens éléments disparaissent, connecteurs et IA marchent ;
3. relancer la même compilation : aucune question (l'élément unique a été créé par elle). Une autre compilation non
   signée en pose une, pour l'élément unique.

**Seulement ensuite, le certificat** :

1. créer le certificat (§ 1), compiler (`npm run app:build:macos`), vérifier (`npm run macos:check`), installer ;
2. au premier lancement, une question pour l'élément unique (créé par la version non signée) : **Toujours autoriser** ;
3. dans Trousseaux d'accès, l'élément « Inkoi » / `secrets`, onglet **Contrôle de l'accès**, cite Inkoi ;
4. compiler la version suivante avec le même certificat, l'installer, la lancer : **aucune question**.

**Ne pas revenir à une version d'avant une fois la reprise faite** : elle cherche un élément par secret et ne trouve
plus ceux qui ont été repris ; ses connecteurs démarrent sans jetons. Rien n'est perdu (l'élément unique reste, et
cette version-ci le retrouve), mais un jeton ressaisi dans l'ancienne version serait masqué ensuite par celui de
l'élément unique.

Un clic sur « Refuser » ne perd rien : les connecteurs démarrent sans leurs secrets, rien n'est écrit ni effacé
jusqu'à la fermeture, un message le dit au lancement, et la question revient au lancement suivant.

Si un enregistrement dit qu'**un ancien élément ne s'efface pas** (service « Notylus » ou « Inkoi », compte nommé dans
le message) : Trousseaux d'accès, rechercher le service, ouvrir l'élément du compte indiqué, Supprimer, puis
recommencer dans Inkoi. Relancer Inkoi n'y change rien.

### 5. Ce que le certificat auto-signé ne change pas

- **Gatekeeper** : il n'approuve que les certificats délivrés par Apple (Developer ID) et notariés. Une application
  téléchargée par un navigateur (attribut de quarantaine) reste refusée à son premier lancement, comme aujourd'hui sans
  signature : Réglages Système › Confidentialité et sécurité › **Ouvrir quand même** (depuis macOS 15, le clic droit ›
  Ouvrir ne suffit plus). Une application compilée sur le poste n'est pas en quarantaine : rien ne s'affiche.
- **Mise à jour automatique** (`src-tauri/src/updates.rs`, crate `bestiaire-updater`) : sous macOS, l'image disque
  téléchargée et vérifiée (empreinte, minisign) est ouverte, puis l'application se glisse dans Applications. La
  signature du code n'intervient pas dans cette vérification. Ce qui change : une version signée par le même certificat
  garde l'accès au trousseau après la mise à jour. Une version publiée **sans** ce certificat (compilée ailleurs, ou
  sur Actions sans les secrets ci-dessous) redemande l'accès une fois.
- **Identifiant de développeur Apple** (Apple Developer Program, abonnement annuel) : certificat « Developer ID
  Application » et notarisation. Gatekeeper ouvre alors l'application sans avertissement, et le trousseau « protection
  des données » (groupes d'accès, sans liste par élément) devient possible. Passer de l'auto-signé au Developer ID
  change l'exigence désignée : une demande de plus, une seule fois. Rien ne l'impose pour un seul Mac : le certificat
  auto-signé règle les demandes répétées sans abonnement. Pour distribuer Inkoi à d'autres, voir § 7.

### 6. Sur GitHub Actions (facultatif)

`release.yml` compile et signe les versions quand la variable `PUBLICATION_LOCALE` n'est pas à `true`. Ses secrets se
rangent dans un **environnement**, pas dans les secrets du dépôt : seul le job de compilation les lit, et seulement
depuis une référence autorisée.

1. Settings › Environments › **New environment**, nom exact : `publication`.
2. **Deployment branches and tags** › Selected branches and tags : `main` et `v*`.
3. **Required reviewers** : soi-même (dépôt public, ou offre qui le permet en privé). Chaque publication attend alors
   un clic avant de recevoir les secrets.
4. **Environment secrets** › Add environment secret, selon ce que l'on signe :

| Secret                               | Contenu                                                              | Pour                    |
| ------------------------------------ | -------------------------------------------------------------------- | ----------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`          | contenu du fichier `inkoi-updates.key`                               | mises à jour (§ 1)      |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | son mot de passe                                                     | mises à jour            |
| `APPLE_CERTIFICATE`                  | le `.p12` en base64 sur une ligne                                    | signature du code macOS |
| `APPLE_CERTIFICATE_PASSWORD`         | le mot de passe du `.p12`                                            | signature du code macOS |
| `APPLE_API_ISSUER`                   | Issuer ID d'App Store Connect                                        | notarisation (§ 7)      |
| `APPLE_API_KEY`                      | Key ID de la clé (10 caractères)                                     | notarisation            |
| `APPLE_API_KEY_P8`                   | contenu du fichier `AuthKey_….p8`, lignes `BEGIN` et `END` comprises | notarisation            |

Un secret du même nom resté dans les secrets du dépôt est lisible par tous ses workflows : le supprimer une fois
l'environnement rempli.

Un secret ne se relit pas une fois enregistré : une erreur ne se verrait qu'à la publication, après une compilation.
`scripts/github/secrets.mjs` vérifie donc d'abord sur le poste, puis enregistre ce qu'il a vérifié. Un mot de passe se
tape sans s'afficher, dans un vrai terminal.

Pour les deux secrets des mises à jour, il vérifie que le mot de passe ouvre la clé et que la clé est celle de
`src-tauri/updates.pub` :

```sh
node scripts/github/secrets.mjs --etat      # ce qui est en place : noms et dates, jamais de valeur
node scripts/github/secrets.mjs --a-blanc   # vérifie la clé et le mot de passe, n'enregistre rien
node scripts/github/secrets.mjs             # vérifie, puis enregistre les deux secrets
```

Pour les secrets Apple (`--apple`), il vérifie que le mot de passe ouvre le `.p12`, que celui-ci contient sa clé
privée, que le certificat n'a pas expiré et que c'est un « Developer ID Application » si l'on notarise ; puis que la
clé d'API est acceptée par Apple avec son Key ID et son Issuer ID (`xcrun notarytool history`, sauf `--hors-ligne`).
Le Key ID se lit dans le nom du fichier, l'Issuer ID est demandé. `--a-blanc` vérifie sans enregistrer :

```sh
node scripts/github/secrets.mjs --apple --certificat Certificat.p12                                   # signature seule
node scripts/github/secrets.mjs --apple --certificat Certificat.p12 --cle-api AuthKey_XXXXXXXXXX.p8   # et notarisation
```

À la main, avec `gh`, la valeur ne passe ni par l'écran ni par l'historique du terminal :

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY --env publication --repo MrBiggleux/inkoi < ~/.tauri/inkoi-updates.key
base64 -i Certificat.p12 | tr -d '\n' | gh secret set APPLE_CERTIFICATE --env publication --repo MrBiggleux/inkoi
gh secret set APPLE_API_KEY_P8 --env publication --repo MrBiggleux/inkoi < AuthKey_XXXXXXXXXX.p8
gh secret set APPLE_CERTIFICATE_PASSWORD --env publication --repo MrBiggleux/inkoi   # demande la valeur
```

Qui peut faire exécuter un workflow modifié depuis `main` peut extraire ces secrets, donc signer un programme que le
trousseau prendrait pour Inkoi : protéger `main` (docs/GITHUB.md, « Passage en public »).

Sans certificat, l'étape « Certificat de signature (macOS) » avertit et la compilation se fait sans signature stable.
Non essayé : le certificat **auto-signé** importé sur un poste d'Actions n'y est approuvé par personne ; si `codesign`
le refusait là-bas, compiler la version macOS sur le poste.

### 7. Developer ID et notarisation

Pour qu'une application téléchargée s'ouvre sans avertissement sur le Mac de quelqu'un d'autre. Il faut l'**Apple
Developer Program** (payant, annuel) : un compte Apple gratuit ne peut pas notariser, et le certificat auto-signé ne
convient pas.

**Le certificat** (une fois, sur le Mac) :

1. Trousseaux d'accès › Assistant de certification › **Demander un certificat à une autorité de certificats…** :
   adresse du compte, « Enregistrée sur le disque ». La clé privée reste dans le trousseau.
2. [developer.apple.com](https://developer.apple.com/account/resources/certificates/list) › Certificates › **+** ›
   **Developer ID Application** (seul le titulaire du compte le peut), envoyer la demande, télécharger le `.cer`,
   l'ouvrir.
3. `security find-identity -v -p codesigning` affiche `Developer ID Application: Nom (ÉQUIPE)`. Ce nom, celui du
   titulaire du compte, est lisible par tous dans l'application signée.
4. L'exporter en `.p12` avec un mot de passe, dans le gestionnaire de mots de passe.

**La clé d'API** (une fois) : [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) › Users and
Access › Integrations › App Store Connect API › Team Keys › **+**, accès **Developer**. Noter l'Issuer ID et le Key ID ;
le `.p8` ne se télécharge qu'une fois. Elle se révoque seule, à la différence du mot de passe d'un compte.

**Compiler sur le poste** : Tauri signe, envoie à Apple, attend la réponse et agrafe le ticket dès que ces variables
existent.

```sh
export APPLE_SIGNING_IDENTITY='Developer ID Application: Nom (ÉQUIPE)'
export APPLE_API_ISSUER=<issuer id>
export APPLE_API_KEY=<key id>
export APPLE_API_KEY_PATH=~/.private_keys/AuthKey_<key id>.p8
npm run app:build:macos
```

**Compiler sur Actions** : les secrets du § 6. Ils vont ensemble : s'il en manque un, le job s'arrête avant de compiler.
Une fois la version construite, il vérifie le ticket et l'avis de Gatekeeper :

```sh
xcrun stapler validate Inkoi.app
spctl --assess --type execute --verbose=2 Inkoi.app   # attendu : accepted, source=Notarized Developer ID
```

Au premier lancement d'une version signée en Developer ID, le trousseau redemande l'accès une fois. **Non essayé** à ce
jour, faute de compte : commencer par une préversion.
