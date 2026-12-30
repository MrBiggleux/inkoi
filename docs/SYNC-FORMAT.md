# Format du coffre de synchronisation

Description de référence des fichiers qu'Inkoi écrit dans le dossier de synchronisation (`crates/inkoi-sync`). Elle
est tenue à jour à chaque changement de format (ADR 0005). Le principe et le déroulé d'un passage sont décrits dans
[ARCHITECTURE.md](ARCHITECTURE.md#synchronisation).

Le coffre est un dossier que l'utilisateur synchronise déjà par ailleurs (OneDrive, Google Drive, partage du NAS,
Syncthing…). Aucun serveur Inkoi n'est impliqué. Le service de stockage ne voit que des fichiers chiffrés aux noms
opaques : ni titres, ni contenu, ni identifiants, ni types de pièces jointes.

## Vue d'ensemble

```text
notylus-sync.json                                en-tête en clair (§ 1)
devices/<appareil>/device.enc                    nom de l'appareil, dernière synchronisation (§ 3)
devices/<appareil>/journal-keys.enc              enveloppes de la clé du journal intime (§ 7)
devices/<appareil>/spaces.enc                    espaces de l'appareil et suppressions (§ 8)
devices/<appareil>/pages/<nom>.enc               dernière version de chaque page, format 1 (§ 4)
devices/<appareil>/docs/<nom>/<seq>.enc          journal Yjs : une mise à jour (§ 5)
devices/<appareil>/docs/<nom>/s<seq>.enc         journal Yjs : instantané des mises à jour 1..=seq (§ 5)
devices/<appareil>/versions/<page>/<nom>.enc      versions nommées (§ 11)
devices/<appareil>/attachments-removed.enc       pièces jointes retirées par l'appareil (§ 6)
devices/<appareil>/decor-library.enc            bibliothèque des décors, « Mes images » (§ 12)
attachments/<nom>.enc                            pièces jointes, écrites une fois (§ 6)
```

- **`<appareil>`** : identifiant de l'appareil, 32 caractères hexadécimaux en minuscules. Il est tiré au hasard à la
  première connexion et n'est jamais réutilisé.
- **Un appareil n'écrit que dans son dossier** `devices/<appareil>/`, et dans `attachments/` pour des fichiers
  nouveaux. Le client de synchronisation ne voit donc jamais deux appareils modifier le même fichier, et ne crée pas
  de « copie en conflit ». Seule exception, une suppression : l'appareil qui retire une pièce jointe en efface la
  copie du coffre, une fois (§ 6).
- **Écritures atomiques** : chaque fichier est d'abord écrit sous un nom temporaire (`.<nom>.<aléa>.tmp`), puis
  renommé. Les lecteurs ignorent les noms qui commencent par un point.
- **Fichier incomplet** : un fichier copié à moitié par le client échoue au déchiffrement. Il est compté comme
  « illisible » et relu au passage suivant ; il n'est jamais supprimé ni remplacé pour autant.
- **Fichier non téléchargé** (#659) : un client réglé « à la demande » (ou pour économiser la place) crée un fichier à
  sa taille sans en télécharger le contenu, qui n'est fait que de zéros ; ailleurs, le système dit le fichier sans
  données (macOS : `SF_DATALESS` ; Windows : attributs hors ligne ou de rappel) et refuse de le lire. Un tel fichier
  est refusé exactement comme un fichier incomplet (relu au passage suivant, aucun curseur ne le dépasse, rien n'est
  écrit à sa place), mais il est compté à part (`notDownloaded` du compte rendu, pas dans `unreadable`). Ce compte
  est celui des fichiers que le passage a essayé de lire, pas de tous ceux du coffre : un journal s'arrête devant son
  premier fichier refusé, et ceux qui le suivent ne sont pas comptés. Un fichier non téléchargé ne se reconnaît
  qu'une fois refusé, sur les octets déjà lus : un fichier sain commence par `NTY1` (§ 2) et n'est ni relu ni examiné
  de plus. Un fichier vide (taille nulle) reste « illisible ». **Un coffre demande donc un dossier gardé en
  entier sur chaque appareil.** Déplacer ou copier le coffre (#662) ne tient pas non plus un tel fichier pour lu :
  il n'est ni copié (la copie est refusée), ni tenu pour couvert par un double fait de zéros (l'ancien dossier
  n'est pas retiré), ni remplacé dans le dossier que l'on rejoint.

## 1. En-tête `notylus-sync.json`

C'est le seul fichier en clair. Il ne contient aucun secret.

```json
{
  "format": 2,
  "vault": "<uuid sans tirets>",
  "kdf": {
    "algorithm": "argon2id",
    "memoryKib": 65536,
    "iterations": 3,
    "parallelism": 1,
    "salt": "<16 octets en hexadécimal>"
  },
  "check": "<texte de contrôle scellé, en hexadécimal>"
}
```

- **Nom du fichier** : `notylus-sync.json`, gardé depuis le renommage (#75), car les appareils restés sur une
  ancienne version ne cherchent que lui.
  - Les versions publiées entre le renommage et sa correction (#100) écrivaient `inkoi-sync.json`. Ce nom est encore
    lu : `read_header` essaie `notylus-sync.json`, puis `inkoi-sync.json`.
  - Un coffre n'est jamais recréé par-dessus l'un ou l'autre.
- **`format`** : format du coffre, 2 depuis les documents en Yjs (`VAULT_FORMAT`, #102). Un appareil refuse
  d'ouvrir un format qu'il ne connaît pas (`UnsupportedVault`, « mettez Inkoi à jour »), avec la phrase comme avec la
  clé gardée dans le trousseau, et n'écrit alors rien dans le coffre. Un coffre neuf est créé au format 2.
- **`check`** : le texte `notylus`, scellé avec l'étiquette `coffre-v2` au format 2 (`coffre` au format 1, § 2). Il
  permet de vérifier la phrase secrète sans rien déchiffrer d'autre.

### Migration du format 1 au format 2 (#102)

Le premier appareil à jour qui synchronise un coffre au format 1 le migre, au cours d'un même passage :

1. un passage ordinaire, pour que les pages soient à jour avant tout ;
2. chaque document qui n'a pas encore d'état Yjs devient une **mise à jour initiale** (amorce de
   [ARCHITECTURE.md](ARCHITECTURE.md#documents-en-yjs-adr-0005-101)). L'amorce est la même sur deux appareils
   au même contenu : deux migrations parallèles ne dupliquent rien. Un document illisible ou d'une version plus
   récente est laissé tel quel ;
3. l'en-tête est réécrit au format 2 (même identifiant, même dérivation de clé, texte de contrôle scellé sous
   `coffre-v2`), sous chacun des noms où il existe ;
4. un second passage publie les versions `yjs` (§ 4) et les journaux (§ 5).

Un arrêt en cours de route est repris au passage suivant (l'en-tête n'est réécrit qu'après les amorces). Les autres
appareils à jour trouvent un coffre au format 2 : ils ne migrent rien et reprennent les documents par le journal.
`SyncReport.migrated` donne le nombre de documents amorcés ; l'interface invite à mettre à jour les autres appareils.

**Appareils restés sur une version d'avant** : elles vérifient le texte de contrôle sous `coffre` et échouent. Elles
affichent « la phrase secrète du coffre a changé », puis, à la nouvelle saisie, refusent le format 2 (« ce coffre a
été créé par une version plus récente d'Inkoi ») et n'écrivent plus rien. Leurs modifications restent sur l'appareil
et partent après la mise à jour : une version sans `yjs` n'écrase jamais un document en Yjs, son contenu devient une
copie s'il diffère (§ 4). Test sur un coffre réel écrit par la version d'avant :
`crates/inkoi-sync/tests/migration_v2.rs` (générateur dans `tests/fixtures/generer_coffre_v1.rs`).

## 2. Clés et scellement

- **Clé maîtresse** : 32 octets dérivés de la phrase secrète par Argon2id (v0x13), avec les paramètres et le sel de
  l'en-tête : 64 Mio et 3 passes par défaut. La phrase n'est jamais écrite. La clé peut être gardée dans le trousseau
  du système, jamais dans le coffre.
- **Sous-clés** : `HMAC-SHA256(clé maîtresse, "inkoi-sync/" + étiquette)`.
  - Étiquette `chiffrement` : clé de XChaCha20-Poly1305.
  - Étiquette `noms` : clé des noms de fichiers.
- **Noms opaques** : `<nom>` vaut `hex(HMAC-SHA256(clé des noms, nature + ":" + identifiant)[..16])`, soit 32
  caractères hexadécimaux.
  - Natures : `page` pour une version de page, `doc` pour un journal Yjs, `attachment` pour une pièce jointe.
  - Sans la clé, impossible de relier un fichier à une page.
- **Fichier scellé** : `NTY1` (4 octets) ‖ nonce aléatoire (24 octets) ‖ texte chiffré et étiquette d'authentification
  (XChaCha20-Poly1305).
  - L'**étiquette de nature** est passée en données associées : elle est authentifiée mais pas chiffrée.
  - Un fichier présenté sous une autre nature échoue donc au déchiffrement.

| Fichier                 | Étiquette      | Texte clair avant scellement                     |
| ----------------------- | -------------- | ------------------------------------------------ |
| `device.enc`            | `device`       | JSON compressé (Deflate brut)                    |
| `pages/<nom>.enc`       | `page`         | JSON compressé (Deflate brut)                    |
| `docs/<nom>/<seq>.enc`  | `doc-update`   | trame du journal compressée (Deflate brut, § 5)  |
| `docs/<nom>/s<seq>.enc` | `doc-snapshot` | trame du journal compressée (Deflate brut, § 5)  |
| `attachments/<nom>.enc` | `attachment`   | longueur de l'identifiant ‖ identifiant ‖ octets |

## 3. Appareil `device.enc`

```json
{ "id": "<appareil>", "name": "PC du bureau", "lastSync": "2026-11-19T10:00:00Z" }
```

Il sert à l'affichage (« PC du bureau, il y a 5 min »). Un fichier dont `id` ne correspond pas à son dossier est
ignoré.

## 4. Versions de pages (format 1)

Chaque fichier `devices/<appareil>/pages/<nom>.enc` contient la dernière version de la page écrite par cet appareil
(`PageRecord`) :

```json
{
  "format": 1,
  "id": "<identifiant de la page>",
  "device": "<appareil auteur>",
  "vv": { "<appareil>": 12, "<autre appareil>": 4 },
  "page": {
    "id": "…",
    "parentId": null,
    "title": "…",
    "kind": "document",
    "content": {},
    "schema": 1,
    "…": "…"
  },
  "meta": { "pinned": false, "tags": [], "appearance": null },
  "yjs": true,
  "space": "personal"
}
```

- **`format`** : format de la version. Il est absent des versions écrites avant #94, qui valent 1. Une version d'un
  format plus récent n'est ni lue ni remplacée (`SyncReport.newer`).
- **`vv`** : vecteur de versions, un compteur par appareil. Le compteur est réservé avant l'écriture.
- **`page`** : `null` pour une page supprimée. Son `schema` est celui que le cœur a posé à l'enregistrement : 2
  pour un document ou une base qui cite une image en pièce jointe (ADR 0020 §7), 1 sinon ; pour un carnet, 3 dès
  qu'une de ses pages porte sa taille (`size`, ADR 0022 §4), 2 sinon. Il n'entre dans l'empreinte qu'au-delà de 1,
  et jamais pour un document tenu en Yjs (`yjs`), dont il n'est pas une modification. Un appareil qui reçoit un
  schéma qu'il ne connaît pas garde la page en lecture seule.
- **`meta`** : absent des versions écrites avant #86 ; les métadonnées locales sont alors gardées.
  Sa clé `description` (`{ "text", "hidden" }`, #287) n'est écrite que si la page en a une : les
  versions d'avant l'ignorent, et l'empreinte d'une page sans description ne change pas.
- **`yjs`** (#101) : document tenu en Yjs par l'appareil auteur. Absent (faux) sinon, et des versions d'avant ; les
  versions plus anciennes l'ignorent. Le contenu d'une telle version n'est qu'un aperçu pour ces appareils : il
  n'entre pas dans les empreintes (remplacé par la marque `"yjs"`) et n'est jamais appliqué sur un document qui a un
  état Yjs, dont le contenu vient du journal (§ 5).
- **`space`** (E1.5, ADR 0017 §4) : espace d'une page **racine** ; absent pour une sous-page, qui prend toujours
  l'espace de son parent, et des versions d'avant (les versions plus anciennes l'ignorent). Une version reçue avec un
  espace connu ici y range la page et sa branche (`assign_root_space`) ; sans espace, ou avec un espace pas encore
  reçu, la page garde le sien. Il n'entre dans l'empreinte qu'hors de « Personnel » (`personal`) : les empreintes
  d'avant les espaces ne changent pas, et rien n'est renvoyé après la mise à jour.
- **Contrôles** : `device` doit être le dossier du fichier, et `<nom>` le nom opaque de `id`. Sinon le fichier est
  illisible.
- **Conflits** : deux versions parallèles se départagent de façon déterministe. Une page existante l'emporte sur une
  suppression, puis la modification la plus récente gagne, puis l'empreinte départage. La perdante devient une page
  « (version en conflit) ».
- **Documents en Yjs** (#101) : une version `yjs` l'emporte sur une version qui ne l'est pas, et deux versions `yjs`
  ne font jamais de copie (leurs corps fusionnent par le journal). Une version sans `yjs` qui l'emporterait sur un
  document tenu en Yjs ici (appareil pas encore à jour) n'apporte que ses métadonnées ; son contenu, s'il diffère
  (attributs nuls et ordre des marques mis à part), devient une copie, et une version `yjs` qui la prolonge est publiée.
- **Tableaux blancs en Yjs** (ADR 0023 §4, amendements des 8 et 9 décembre 2026) : la règle précédente, moins la
  copie et moins la réponse inutile. Un tableau est tenu en Yjs dès sa création (#653) : sa version de page est
  `yjs` dès la première, et une version sans `yjs` est toujours la copie figée d'un appareil d'avant. Reçue, elle
  n'apporte que ses métadonnées et ne devient jamais une copie ; si ces métadonnées sont déjà celles d'ici, aucune
  version qui la prolonge n'est publiée. « Tenu en Yjs » se lit au type de la page, plus aux autres versions du
  passage (« Format 4 », § 5).
- **Page reçue avant son journal** : un document, un carnet ou un diagramme dont la version est `yjs` et qui n'a pas
  encore d'état ici reste en lecture seule (aperçu de la version) jusqu'à l'arrivée du journal ; l'amorcer
  dupliquerait son texte. Un état ne s'aligne jamais sur une page qui ne l'a pas absorbé (#646) :
  - **Le cœur refuse** toute écriture de son contenu demandée sur cet appareil (`update_page`, et ce qui passe par
    lui : restauration d'une version, coche d'une tâche depuis l'agenda, texte déplacé, liste de courses, bloc cité,
    transcription d'une note vocale), avec le code `awaitingJournal`, distinct de `readOnlyContent`. Écrite
    pendant l'attente, l'écriture serait remplacée à l'arrivée du journal, ou alignerait l'état sur un contenu qui
    ne l'a pas absorbé (ce qu'un autre appareil y a ajouté serait retiré pour tous). Une écriture tirée de l'état
    est refusée de même : l'état attendu est vide.
  - **L'interface la montre en lecture seule** : l'éditeur de documents, de carnets et de diagrammes, avec un avis
    (`pages_awaiting` pour le carnet et le diagramme) ; un autre chemin affiche le refus au lieu de le perdre en
    silence ; la transcription d'une note vocale attend le passage suivant.
  - **Les réimports** (Notion, Craft) passent la page, la nomment parmi celles gardées et continuent.
  - **Fin de l'attente** : la synchronisation annonce la page dès que son journal arrive, même si son contenu ne
    change pas, et son éditeur repasse en écriture. La page est lue dans l'identifiant de l'état par l'aiguillage
    commun (`route_state`) : le carnet pour l'une de ses pages, le tableau blanc pour l'une de ses régions.
  - **Copie modifiable** (#649) : l'attente peut ne jamais finir. L'avis offre « Faire une copie modifiable » :
    une page sœur neuve (nouvel identifiant) avec le contenu présent ici, qui part aux autres appareils comme une
    page créée ici, avec ses propres états et clients Yjs. Rien n'est partagé avec l'original, qui continue
    d'attendre : à l'arrivée de son journal, il se met à jour, et la copie garde ce qui y a été écrit, sans rien
    doubler. Aucun format ne change. Un carnet dont des pages ne sont pas arrivées est copié avec les pages
    présentes ici ; l'interface dit combien manquent. Le document, le carnet, le diagramme et le tableau blanc se
    copient. **Tableau blanc** (#653) : qu'il attende son enveloppe ou une seule région, la copie est un tableau
    créé ici, donc tenu en Yjs dès sa création, qui reprend le fond, les champs et tous les objets présents ici
    par le rangement en régions (le chemin de `whiteboards_write`, `whiteboard_take`), jamais par `update_page`,
    qui refuserait ce qu'un tableau reçu peut porter. Un objet sans identifiant en reçoit un, un identifiant en
    double est renommé comme à la réception, un objet hors du plan est gardé où il est ; une valeur de `items`
    qui n'est pas un objet n'est pas reprise. La copie revient en page légère et
    `missing_pages` vaut toujours 0 : rien ne compte les régions d'un tableau, une région dont le journal n'est
    pas arrivé est copiée telle qu'elle est rangée ici. L'avis et son bouton viennent avec la vue (#620).
- **Schéma** (ADR 0020 §7) : il ne redescend pas, par aucun chemin.
  - **Entre versions concurrentes**, il se fusionne au plus grand de ceux des têtes du même type : deux appareils
    qui résolvent les mêmes têtes gardent la même page. Deux versions au même contenu, qui ne diffèrent que par
    le schéma, ne donnent pas de copie « version en conflit ».
  - **À l'écriture**, le cœur ne pose jamais un schéma plus petit que celui déjà en base pour la même page et le
    même type (`import_page_stored`). Quand il garde ainsi plus que la version appliquée, la ligne de `sync_pages`
    est marquée à réexaminer : le passage suivant publie la page telle qu'elle est en base. C'est le cas d'une
    version écrite au schéma 1 par un appareil qui n'avait pas encore reçu l'image, et qui gagne à l'horloge ;
    une base y garde en plus la fiche qui cite l'image (une ligne reçue sans `content` garde le sien).
  - **Document tenu en Yjs** : son schéma n'entre pas dans l'empreinte. La première image d'un document ne publie
    donc pas de version de page, et ne défait pas un renommage fait ailleurs au même moment. Chaque appareil le
    pose d'après le contenu qu'il fusionne ; quand une version arrive et qu'elle est appliquée, il prend le plus
    grand de celui d'ici et des têtes. Une version n'est appliquée que si son empreinte diffère de celle d'ici,
    donc par autre chose que le schéma (titre, place, métadonnées) : reçue avec le schéma pour seule différence,
    elle ne change rien ici, et le schéma reste celui que demande le contenu d'ici. Deux appareils à jour
    peuvent donc en avoir un différent tant qu'aucune version n'est appliquée (image ajoutée puis retirée entre
    deux passages) : sans conséquence, le contenu ne cite alors aucune image.
  - **Appareil resté sur une version d'avant** : il garde son schéma local pour un document qu'il tient en Yjs.
    Le schéma d'un tel document ne le protège pas ; c'est le format du journal qui le fait (§ 5). S'il republie
    la page à son schéma, l'appareil à jour n'y répond pas.
  - **Entrée scellée du journal intime** : elle garde le schéma avec lequel elle a été scellée, version reçue
    comprise.
  - **Carnet** (ADR 0022 §4, lot 1) : mêmes règles entre les schémas 2 et 3, les deux que cette version range page
    par page (`notebook_pages::is_stored_schema`). Du 2 au 3, la forme du carnet ne fait que gagner un champ
    (`size` sur une page) : le schéma se fusionne au plus grand entre versions concurrentes, ne redescend pas à
    l'écriture, et deux versions au même contenu qui ne diffèrent que par lui ne donnent pas de copie. Un carnet
    tenu en Yjs ici prend le plus grand de celui d'ici et des têtes, en gardant son contenu. Un carnet au schéma 1
    reste converti d'abord, et un schéma que cette version ne connaît pas (4 ou plus) ne se fusionne pas : le
    carnet tenu en Yjs garde alors le sien, comme avant.
    - **Empreinte** : contrairement à celui d'un document, le schéma d'un carnet tenu en Yjs y entre toujours. La
      première page à taille propre publie donc une version de page au schéma 3 : c'est elle qui met le carnet en
      lecture seule sur un appareil d'avant qui ne le tient pas en Yjs. Dans un passage complet, elle ne défait
      pas un renommage fait ailleurs au même moment : l'appareil qui a renommé reçoit la taille par le journal,
      sa page devient la plus récente. Si la version arrive sans son journal (copie partielle du coffre), c'est
      la plus récente des deux versions qui l'emporte.
    - **Appareil resté sur une version d'avant** : il garde le schéma 2 pour un carnet qu'il tient en Yjs ; c'est
      le format 3 du journal qui l'arrête (§ 5). Un carnet nouveau pour lui arrive au schéma 3 : lecture seule,
      gardé entier dans le JSON de sa page. Une fois Inkoi à jour, les pages de ce carnet sont rangées à
      l'ouverture de la base, après une sauvegarde (`settle_inline_notebooks`), sans changer ni sa date ni son
      schéma : rien n'est à synchroniser.
    - **Version qui connaît le schéma 3 sans savoir dessiner une page à sa taille** (entre les lots 1 et 2 de
      l'ADR 0022) : son cœur reçoit, range, fusionne et publie ce carnet comme une version à jour, au format 3.
      Seule son interface l'ouvre en lecture seule (`drawnSchema`, `src/lib/pageKinds.ts`), pour ne rien poser
      sur une page qu'elle montre en A4. Rien ne change dans le coffre.

## 5. Journal des mises à jour Yjs (coffre v2)

ADR 0005 : l'état d'un document est un `Y.Doc` (Yjs). Chaque appareil publie ses modifications sous forme de **mises
à jour Yjs** (encodage v1 de lib0, celui de `Y.encodeStateAsUpdate` et de `yrs`), qui fusionnent caractère par
caractère sans conflit. Ce paragraphe décrit le stockage, dans `crates/inkoi-sync/src/journal.rs` (#100). Depuis #101,
chaque passage lit d'abord les journaux des autres appareils (curseurs gardés dans le réglage local
`sync.docCursors`, oubliés à la déconnexion), applique les mises à jour reçues à l'état de chaque document et en
dérive son contenu, puis, après les versions de pages, publie la différence entre l'état d'ici et ce que le coffre en
a déjà (`doc_states.shared`) et compacte son journal. Forme du `Y.Doc` : fragment XML `default`, carte `docAttrs` et,
depuis #592, carte `moves` (registre des blocs déplacés, qu'une version d'avant ignore et garde ; à la fusion d'un
déplacement, l'appareil qui a tapé dans le bloc y reporte sa frappe et la publie au passage suivant). Une entrée
par déplacement, forme figée : clé `<client>:<horloge>/<client>:<début>` (le type dont le contenu part, puis
l'écriture qui le déplace), valeur `{ to: "<client>:<horloge>", by: [client, début, fin], known?: { "<client>":
horloge }, src?: [client, horloge, client, horloge, longueur, …] }` ; `known` absent se lit sous la clé
`@<client>:<début>` (`{ known }`, écritures du cœur). Témoin de retrait : clé `!<client>:<horloge>/<client>:<horloge>`
(la source disputée, puis le client qui retire un exemplaire perdant et son horloge), valeur `1`, écrite avec le
retrait. Lecture, la même pour l'éditeur et le cœur (table `crates/inkoi-core/tests/fixtures/ymove_entries.json`) :
un identifiant s'écrit en chiffres sans zéro de tête, client d'au plus 2^53 − 1, horloge d'au plus 2^32 − 1 ; `by`
est fait de trois entiers dans ces bornes, égaux à ceux de la clé, la fin au moins égale au début ; une clé d'une
autre forme, un `to` ou un `by` illisible font ignorer l'entrée ; dans `known`, un client ou une horloge illisible
est lu comme inconnu ; un `src` qui n'est pas fait de suites de cinq entiers dans ces bornes, ou dont une suite
dépasserait la dernière horloge, est écarté (l'entrée reste lisible, mais ne sert plus à régler un doublon) ; un
entier écrit en BigInt est lu comme un entier ; un témoin dont l'un des deux identifiants ne s'écrit pas ainsi
n'en est pas un, et un témoin se lit par sa seule clé, quelle que soit sa valeur
([ARCHITECTURE.md](ARCHITECTURE.md#documents-en-yjs-adr-0005-101)).

### Fichiers

- **Dossier** : `devices/<appareil>/docs/<nom>/`, où `<nom>` est le nom opaque de nature `doc` de l'identifiant du
  document.
- **Numéros** : `<seq>` numérote les mises à jour de **cet appareil pour ce document**, à partir de 1. Il s'écrit en 16
  chiffres hexadécimaux en minuscules : l'ordre des noms est celui des numéros. Un numéro n'est jamais réutilisé ; le
  suivant vaut le plus grand numéro présent (mise à jour ou instantané), plus 1.
- **Mise à jour** `<seq>.enc` : une transaction Yjs.
- **Instantané** `s<seq>.enc` : la fusion (`merge_updates_v1`) de toutes les mises à jour 1..=seq de cet appareil
  pour ce document.
- **Durée de vie** : chaque fichier est écrit une fois et jamais réécrit. Il ne disparaît qu'au compactage, une fois
  couvert par un instantané.

### Trame

Texte clair, avant la compression Deflate et le scellement :

| Champ             | Taille   | Valeur                                  |
| ----------------- | -------- | --------------------------------------- |
| Signature         | 4 octets | `IKJ1`                                  |
| Format            | 2 octets | gros-boutiste ; 1 ou 2 (ci-dessous)     |
| Nature            | 1 octet  | 0 mise à jour, 1 instantané             |
| Numéro            | 8 octets | `<seq>`, gros-boutiste                  |
| Longueur appareil | 1 octet  |                                         |
| Appareil          | variable | identifiant de l'appareil auteur, UTF-8 |
| Longueur document | 2 octets | gros-boutiste                           |
| Document          | variable | identifiant du document, UTF-8          |
| Mise à jour Yjs   | le reste | encodage v1                             |

Un fichier n'est retenu que s'il correspond à son emplacement :

- l'appareil de la trame est celui du dossier ;
- le nom opaque du document est celui du dossier, et tous les fichiers d'un dossier portent le même document ;
- la nature et le numéro sont ceux du nom de fichier, et la nature est aussi celle de l'étiquette de scellement ;
- la mise à jour se décode.

Un fichier déplacé, renuméroté ou présenté comme un instantané est donc refusé (compté comme illisible). Un appareil
refuse aussi d'ajouter une mise à jour qui ne se décode pas : elle bloquerait les autres.

### Formats

Chaque fichier porte le format que demande son document ; `JOURNAL_FORMAT` (4) est le dernier que cette version
sait lire. La trame est la même dans les quatre formats : seul le numéro change.

| Format | Depuis                 | Fichiers                                                                                         |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------ |
| 1      | #100                   | tout document, carnet ou diagramme dont la page ne demande rien de plus                          |
| 2      | ADR 0020 §7 (lot M1.6) | mises à jour et instantanés d'un **document à blocs au schéma 2**                                |
| 3      | ADR 0022 §4 (lot 1)    | mises à jour et instantanés de **tous les états d'un carnet au schéma 3** : le carnet, ses pages |
| 4      | ADR 0023 §4 (lot W1.1) | mises à jour et instantanés de **tous les états d'un tableau blanc** : l'enveloppe, ses régions  |

- **Pourquoi** : une version d'avant ne connaît pas l'attribut `attachment` du nœud image, et le retire en
  modifiant le bloc ou un bloc voisin. Le schéma de la page ne l'arrête pas pour un document qu'elle tient en Yjs
  (§ 4). Devant un fichier au format 2, elle arrête la lecture de ce journal (`newer`) : elle ne reçoit pas le
  nœud, garde le document tel qu'il était, encore modifiable, et ses propres mises à jour (format 1) fusionnent
  chez les autres. Une fois à jour, elle reprend après son curseur.
- **Qui décide** : le cœur (`ydoc::update_format`, d'après le type et le schéma de la page), **à l'écriture** de
  chaque fichier : le schéma est lu avec la différence à publier, et le même format est donné à la mise à jour
  et au compactage qui la suit. Un appareil à jour qui a fusionné l'image d'un autre est au schéma 2 : il n'écrit
  plus jamais ce document au format 1, ni par une mise à jour ni par un instantané. Le schéma ne redescend pas :
  le journal d'un document passé au format 2 y reste, tant que sa page reste en base. Un seul coin fait
  exception : la page a été absente d'ici (corbeille, suppression reçue), le schéma gardé en base est parti avec
  elle, et elle revient par une version au schéma 1 alors que son état Yjs ne cite plus d'image. Ce que cet
  appareil écrit ensuite repart au format 1, sans danger : ces mises à jour ne portent aucune image, et la
  première qui en citerait une ferait remonter le schéma avant d'être écrite. Une page restée au schéma 1 alors
  qu'elle cite déjà une image (écrite avant ce lot) monte au moment où son état Yjs est amorcé, avant d'être
  publiée.
- **Document sans sa page** : le format se lit sur la page. L'état Yjs d'un document dont la page est absente
  (mise à la corbeille, suppression reçue, coffre remplacé par « rejoindre en remplaçant ») n'est pas publié :
  on ne saurait plus dire son format, et il partirait au format 1 avec ses images. Il garde ses modifications à
  publier ; elles partent au retour de la page, au bon format. Même règle pour les états des pages d'un carnet
  dont le carnet est absent.
- **Page à la corbeille** : pour le coffre, c'est une page supprimée, mais son journal continue d'être lu. Une
  mise à jour reçue pour elle (ou pour une page de son carnet) est appliquée à son état, qui avance sans page où
  ranger le résultat ; la copie que garde la corbeille reste celle du jour où la page y est partie.
  - **Retour** : restaurée, la page revient **au niveau de ses états**, jamais derrière. Dans la transaction de la
    restauration, son contenu est relu de l'état s'il en diffère (`SqliteStore::catch_up_with_states`), comme à la
    réception d'une mise à jour : un carnet est réassemblé depuis l'état du carnet et ceux de ses pages (une page
    ajoutée ou supprimée ailleurs entre-temps suit), un diagramme et un document depuis le leur, avec leurs index,
    tâches et relations, et une version d'avant si un document y perd beaucoup. Un tableau blanc est reconnu au type
    de sa page, pas à son état, et rejoint les états de son enveloppe et de ses régions (voir « Retour de la
    corbeille » plus bas). Une page déjà à leur niveau n'est
    pas réécrite : rien de plus n'est publié.
  - **Pourquoi** : une écriture aligne l'état sur le contenu écrit (`reconcile_doc`). Une page revenue en retard
    alignerait, à sa première écriture, l'état sur un contenu qui ne l'a pas absorbé : ce que les autres appareils
    ont ajouté serait retiré, et le retrait publié chez tous. Un état ne s'aligne jamais sur une page qui ne l'a
    pas absorbé.
  - **Ne sont pas touchés** : une page dont l'état attend encore son journal (elle le rejoint à son arrivée), une
    entrée scellée du journal intime (§ 7, jamais d'état), et un document laissé tel quel par le comblement de
    #638 (« Limite », plus bas) : son contenu porte un texte que l'état ne montre pas.
  - **Branche** : chaque page de la branche est traitée ainsi. Une sous-page revenue entre-temps par une version
    reçue garde sa version actuelle, lignes d'une base et pages d'un carnet comprises.
  - **Tests** : `tests/trash_restore_states.rs`, `trash.rs` et `ygaps.rs` dans le cœur.
- **Page importée d'une archive** (#647) : une archive n'écrit que les pages absentes d'ici, mais une page absente
  (à la corbeille, ou supprimée pour de bon) peut y avoir laissé son état. Elle suit la même règle que le retour de
  la corbeille : écrite sans que l'état la suive, puis remise au niveau de son état
  (`SqliteStore::import_page_archived`, `import_whiteboard_archived` pour un tableau blanc). Le contenu de
  l'archive, s'il en diffère, est gardé en version de la page (origine `from-archive`), versions automatiques
  coupées comprises, et le bilan de l'import le dit. Sans état tenu ici, la page s'importe telle quelle.
  - **Conséquence** : supprimer une page synchronisée puis importer une archive ne ramène pas son ancien contenu à
    l'écran ; il est dans les versions de la page, d'où il se restaure comme une écriture ordinaire.
  - **Tests** : `tests/archive_states.rs`, `tests/whiteboard_archive.rs` et `archive/states_tests.rs` dans le cœur.
- **Page supprimée pour de bon** : son état Yjs reste en base dès que l'appareil a commencé un passage. Rien
  dans le coffre ne dit qu'une suppression est définitive pour tous : la tombe est la même à la mise à la
  corbeille, et la page peut revenir (restaurée sur l'appareil qui l'a supprimée, version concurrente d'un
  appareil resté hors ligne, import qui reprend son identifiant). Sans son état, le document attendrait un
  journal que les curseurs ont déjà dépassé, puis prendrait pour état la première différence reçue : un
  document vide. Un appareil ne relit pas non plus son propre journal.
  - **Seule exception** : l'appareil qui n'a rien échangé avec un coffre depuis sa dernière connexion (jamais
    relié, délié, ou relié sans avoir encore synchronisé). À la suppression définitive (corbeille vidée, entrée
    supprimée, délai de conservation), l'état part avec la page, ses mises à jour en attente aussi
    (`SqliteStore::drop_unsynced_orphan_states`). Si la page revient ensuite par un coffre, l'appareil la reçoit
    comme un appareil neuf : nouvel identifiant à chaque connexion, journal lu depuis le début, celui de son
    ancien identifiant compris.
  - **Repère** : les curseurs du journal (`sync.docCursors`). Un passage les enregistre avant d'écrire le
    moindre fichier dans le coffre, la connexion et la déconnexion les oublient. Un passage interrompu dès sa
    première écriture compte donc comme un échange commencé. « Rien de publié pour cet état » ne suffirait
    pas : un passage peut écrire une version `yjs` ou une mise à jour avant de le noter en base.
  - **Restent toujours** : un état en attente de son journal, un état dont le coffre a reçu ou donné quelque
    chose, et tous les états d'un carnet si l'un d'eux est dans ce cas.
  - **Ce qui ne revient plus** : un texte écrit sur un appareil délié, jamais publié, dans une page qu'il a
    ensuite supprimée pour de bon. Si la page revient d'un coffre, c'est telle que le coffre la connaît.
  - **Tests** : `tests/deleted_page_states.rs`, et `ydoc.rs` dans le cœur.
- **Compatibilité** : une version à jour lit les quatre formats. L'en-tête du coffre ne change pas (format 2), ni
  les versions de pages (`RECORD_FORMAT` 1). Un coffre où aucun document ne cite d'image en pièce jointe, et où
  aucune page de carnet ne porte sa taille, et sans tableau blanc, ne contient que des fichiers au format 1.
- **Ce que voit l'appareil resté en arrière** : une **copie figée** du document, celle d'avant la première
  image, encore modifiable. Rien ne le dit sur le document. Le compte rendu de chaque passage compte un journal
  arrêté par appareil à jour qui a écrit ce document depuis (`newer`), et les réglages de synchronisation
  l'affichent : « 2 versions d'une version plus récente d'Inkoi, en attente de mise à jour ». Ses autres pages
  se synchronisent normalement. Constaté par un essai avec le code d'avant ce lot (commit `e7c1581`).
- **Tests** : `journal.rs` (lecteur limité au format 1 par `Journal::reading_up_to`), et
  `tests/attachment_image_schema.rs` (trois appareils, dont un resté en arrière ; journal compacté par les
  passages eux-mêmes ; page à la corbeille ; version concurrente au schéma 1 ; première image contre renommage).

#### Format 3 : carnet dont une page porte sa taille (ADR 0022 §4)

- **Pourquoi** : une version d'avant garde `size` sans le lire. Elle dessinerait la page en A4 portrait et
  laisserait écrire : un tracé posé dans la bande du bas d'une page en paysage tomberait hors de la page des
  autres appareils. Pour un carnet qu'elle tient en Yjs, donc tout carnet déjà synchronisé, le schéma de la page
  ne l'arrête pas (§ 4) : c'est le journal qui s'arrête devant elle.
- **Tout le carnet** : dès que le carnet est au schéma 3, chacun de ses états est écrit au format 3, celui du
  carnet (`<carnet>`) comme celui de chaque page (`<carnet>#<page>`), page à taille propre ou non, modifications
  en attente d'avant comprises. Une version d'avant qui recevrait l'ordre des pages sans la page à taille propre
  la retirerait de cet ordre à son premier enregistrement ; constaté par l'essai sur le code d'avant.
- **Qui décide** : `ydoc::update_format`, comme pour le format 2, d'après le schéma du carnet lu au moment
  d'écrire chaque fichier (mise à jour ou instantané). Le schéma ne redescend pas quand la dernière taille propre
  disparaît : le journal d'un carnet passé au format 3 y reste. Un carnet au schéma 2 reste au format 1.
- **Ce que voit l'appareil resté en arrière** : une **copie figée** du carnet, celle d'avant la première page à
  taille propre, encore modifiable, pages A4 comprises. Ce qu'il y écrit (format 1) fusionne chez les autres :
  rien n'est détruit ni tronqué, d'un côté comme de l'autre. Le compte rendu de chaque passage compte un journal
  arrêté par état et par appareil à jour qui l'a écrit depuis (`newer`). Constaté par un essai avec le code
  d'avant ce lot (commit `eab6c94`, `crates/inkoi-sync/tests/fixtures/sonde_taille_avant.rs`).
- **Tests** : `tests/sized_page_schema.rs` (trois appareils, dont un resté en arrière ; journal compacté par les
  passages eux-mêmes ; fusion du schéma au plus grand ; schéma inconnu ; première taille propre contre renommage).

#### Format 4 : tableau blanc (ADR 0023 §4)

- **Pourquoi** : une version d'avant ne connaît pas le type `whiteboard`. Elle garde la page telle quelle
  (`PageKind::Unknown`), mais `apply_remote_doc` ne regarde pas le type : au format 1, elle rangerait les états
  d'un tableau sans rien en comprendre (deux états gardés en base, jamais relus, constaté par l'essai sur le code
  d'avant). Devant le format 4, elle arrête la lecture du journal (`newer`) et ne tient **aucun** état du tableau.
- **Tout le tableau, dès le premier jour** : l'état de l'enveloppe (`<tableau>`) comme celui de chaque région
  (`<tableau>@<rx>,<ry>`), mises à jour et instantanés. Il n'y a pas de tableau au format 1.
- **Qui décide** : `ydoc::update_format`, d'après le type de la page propriétaire de l'état, trouvée par
  `ydoc::route_state` (« Tableaux blancs », plus bas).
- **Ordre des formats** : une version lit tous les formats jusqu'au plus grand qu'elle connaît. Le 4 ne s'écrit
  donc que par une version qui connaît le 3 (carnet au schéma 3, ADR 0022).
- **Ce que voit l'appareil resté en arrière** : la page, de type inconnu, avec la **copie figée** de la dernière
  version de page publiée (celle de la création, puis de chaque changement de titre, d'icône, de place ou
  d'apparence : pour une page tenue en Yjs, une modification du contenu seul ne publie pas de version). Elle
  s'ouvre sur l'avertissement « Créée par une version plus récente d'Inkoi », n'est jamais réécrite, ne se
  cherche que par son titre ; corbeille, archive et renommage la gardent telle quelle. Le compte rendu de chaque
  passage compte un journal arrêté par état et par appareil à jour (`newer`).
- **Ce que cet appareil renvoie** : après chaque version de page reçue pour ce tableau, il publie à son tour sa
  copie figée, sans `yjs` (pour lui, la page n'a pas d'état et son contenu entre dans l'empreinte), sous un
  vecteur qui prolonge celui qu'il a reçu. Renommer ou déplacer la page lui est permis, et publie la copie de même.
- **Ce qu'en fait l'appareil à jour** (ADR 0023 §4, amendement du 8 décembre 2026 ; `engine::resolve`) :
  - cette version n'apporte que ses **métadonnées** (titre, icône, place, apparence, corbeille, archive) ; le
    contenu du tableau, tenu en Yjs, ne bouge pas, et le cœur ne relit ni région ni état pour l'appliquer
    (`import_whiteboard_received`) ;
  - elle ne devient **jamais** une page « (version en conflit) », même si l'appareil à jour a dessiné entre deux
    passages et que la copie figée diffère de son tableau ;
  - si ses métadonnées sont déjà celles d'ici (l'empreinte de la fusion est celle de la page d'ici), l'appareil à
    jour **ne publie rien** : il note le vecteur reçu, et l'appareil d'avant n'a plus rien à republier. Sinon (un
    vrai renommage sur l'appareil d'avant), il les prend et publie une version `yjs` qui la prolonge, une fois ;
  - un appareil qui **rejoint** range la copie figée, attend les journaux en lecture seule et n'amorce rien
    (« Page et journaux dans le désordre », plus bas), qu'il ait lu ou non la version de l'appareil à jour : un
    tableau n'est jamais amorcé (amendement du 9 décembre 2026, #653). Avant lui, il fallait qu'une des versions
    lues dans le passage soit `yjs` ;
  - deux versions rivales (l'appareil à jour renomme pendant que la copie figée est en route) se départagent par
    la règle du § 4 : la version `yjs` l'emporte, une version de fusion clôt le conflit, sans copie ;
  - **levé par l'amendement du 9 décembre 2026** : un appareil à jour qui rejoint et ne trouve dans le coffre
    que la copie figée (ni la version de l'appareil à jour, ni un journal du tableau) l'amorçait comme un tableau
    ordinaire, avec des états rivaux de ceux qui arriveraient. Il attend maintenant, comme ci-dessus ;
  - **non couvert** : un renommage fait des deux côtés à la fois (le titre de l'appareil d'avant est perdu, le
    conflit est signalé), et un appareil en 0.2.0-beta.13, qui garde l'amorce tardive jusqu'à sa mise à jour.
- **Une fois à jour** : la base range le tableau gardé entier (`settle_inline_whiteboards`, après une
  sauvegarde), les journaux se lisent après les curseurs, le tableau rejoint les autres.
- Constaté par un essai avec le code d'avant ce lot (commit `e87132f`,
  `crates/inkoi-sync/tests/fixtures/sonde_tableau_avant.rs`).
- **Tests** : `tests/whiteboard_sync.rs` (deux et trois appareils, dont un resté en arrière ; appareil qui
  rejoint plus tard ; passage sans changement ; lecteur limité aux formats 1 à 3 ; version nommée ; copie figée
  renvoyée par un appareil d'avant, renommage fait sur lui, appareil qui rejoint après elle ; appareil qui ne lit
  que le dossier de l'appareil d'avant, tableau dessiné puis renommé ; tableau publié `yjs` dès son premier
  passage ; tableau sans état jamais amorcé), et `ywhiteboard/tests.rs` dans le cœur.

### Écriture

`Journal::append(document, mise à jour, format)` écrit `<seq>.enc` de façon atomique et renvoie le numéro. Un format
que cette version ne connaît pas est refusé, sans rien écrire. Les appels d'un même appareil sont sérialisés par
l'appelant, comme un passage de synchronisation.

### Compactage

`Journal::compact(document, politique, format)` se déclenche au-delà de **64 mises à jour** ou de **256 Kio** de
fichiers depuis le dernier instantané (`CompactPolicy::default()`). `format` est celui que demande le document au
moment de compacter, comme pour une mise à jour. Il suit trois étapes :

1. lire le dernier instantané et toutes les mises à jour suivantes. Si un fichier de l'appareil est illisible,
   manquant ou d'un format plus récent, rien n'est fusionné ni supprimé ;
2. écrire l'instantané `s<n>.enc`, `n` étant le dernier numéro lu, au plus récent du format demandé et de ceux
   des fichiers fusionnés (un instantané qui contient une mise à jour au format 2, ou celui d'un document passé
   au schéma 2, est au format 2) ;
3. **seulement ensuite**, supprimer les mises à jour 1..=n et les instantanés plus anciens.

Un arrêt entre les étapes 2 et 3 ne perd rien : les fichiers restants sont couverts et seront supprimés au compactage
suivant. Un appareil ne compacte que son propre journal.

Un fichier **refusé** que l'instantané lu ensuite couvre n'empêche pas le compactage (étape 1) : un lecteur l'a dépassé
par cet instantané sans rien perdre. Mais l'étape 3 ne supprime **que les fichiers que cette lecture a lus** : un
fichier refusé, illisible à l'instant (droits, support) ou d'un format plus récent reste dans le dossier, et le journal
se compacte autour de lui. Un journal qui garde ainsi quelques fichiers abîmés reste borné ; chaque lecture les tente de
nouveau (un déchiffrement chacun). Un fichier refusé ou d'un format plus récent **au-delà** de ce qui se lit empêche
toujours le compactage.

Les fichiers couverts par l'instantané mais pas encore lus (laissés en place par un défaut, puis dépassés par un
instantané de réparation) sont lus eux aussi, après l'instantané : un fichier redevenu lisible rend ce qu'il porte, et
c'est seulement après l'avoir lu qu'un compactage peut le supprimer. Leur format compte dans celui de l'instantané du
compactage, comme celui des fichiers de la suite. Un fichier d'un format plus récent laissé ainsi sous un instantané
n'est pas lu par cette version et n'empêche pas le compactage (un instantané le couvre déjà sans le contenir ; il n'est
pas supprimé) ; il est compté dans `newer`, une fois par un lecteur (son curseur le dépasse avec la suite) et à chaque
passage où son auteur réécrit ce document (`Healing::ReadsPastNewer`).

### Instantané de réparation

Quand le journal d'un appareil pour un document ne se lit plus d'un bout à l'autre (fichier refusé ou manquant qu'aucun
instantané ne couvre), l'appareil y pose un instantané au numéro suivant (`Journal::heal`), sans rien supprimer ni
remplacer : en changeant de dossier (M2.5), à chaque passage pour les journaux où il vient d'écrire, et à la revue (au
plus une fois par heure) pour ceux dont la liste des fichiers a changé. L'instantané contient tout l'état local du
document réuni à tout ce qui se lit encore du journal, fichier par fichier, au-delà du fichier refusé ou du trou aussi
(`Journal::salvage`) : un état local en retard (base restaurée) n'en retire rien. Même format de fichier qu'un instantané de compactage ; il prend le plus
récent du format du document et de ceux des fichiers du journal. Un fichier d'un format plus récent n'est pas un défaut
du journal, mais un trou qui le suit en est un (une version plus récente s'y arrêterait). Un fichier d'un format plus
récent **au-delà de l'arrêt** de la lecture bloque la réparation (`Healing::Newer`, compté avec `newer`) : cette version
ne sait pas ce qu'il porte, elle ne le couvre pas d'un instantané et ne le laisse pas supprimer par un compactage.

### Lecture

`Journal::read_remote(curseurs)` lit les journaux des autres appareils. Les curseurs (`Cursors`, sérialisables) sont
gardés par l'appelant : un par appareil et par document (`<appareil>/<nom>`), qui retient le dernier numéro appliqué.
Pour chaque dossier :

- si aucun numéro n'est plus grand que le curseur, rien n'est déchiffré (seuls les noms sont lus) ;
- sinon, on lit les mises à jour **consécutives** à partir de curseur + 1 ;
- si la suivante manque ou est illisible, on repart du plus récent instantané qui la couvre. C'est le cas d'un
  curseur antérieur à un compactage, ou d'une mise à jour incomplète déjà couverte. Appliquer deux fois une même
  mise à jour Yjs ne change rien, et un instantané peut recouvrir ce qui était déjà lu ;
- la lecture s'arrête au premier **trou** (fichier pas encore arrivé : `missing`), au premier fichier **illisible**
  (`unreadable`) ou au premier fichier d'un **format plus récent** (`newer`). Un fichier illisible dépassé par un
  instantané qui le couvre n'est pas compté dans `unreadable` ;
- le curseur n'avance que sur la suite lue en entier.

Les mises à jour lues pour un même document, tous appareils confondus, sont rendues fusionnées en une seule
(`DocUpdate`). L'appelant les applique à son `Y.Doc`. `Journal::own_state` rend la fusion de tout ce que cet appareil
a publié pour un document (reconstruction locale, vérifications).

Une mise à jour reçue qui suppose une structure que l'appareil n'a pas encore (trois appareils, journaux lus dans
un autre ordre ; pages touchées par #635 avant son correctif) est **appliquée et gardée** : ce qui ne s'intègre pas
attend, l'état réencodé le porte toujours (`encode_state_as_update_v1` y fusionne ce qui attend), et tout s'intègre
dès que la structure manquante arrive. yrs et Yjs n'attendent pas la même chose : yrs 0.28 intègre par-dessus un trou
d'horloges une structure dont ni les voisins ni le parent ne manquent (`Skip`), Yjs attend toute la suite du client. Seules les mises à jour de l'éditeur de cet appareil sont refusées dans ce cas
(`docUpdateIncomplete`, `save_doc` et `merge_doc_update`) : elles viennent d'un `Y.Doc` qui a tout ce qu'elles
supposent, et un trou y dit qu'une écriture s'est perdue.

**Comblement des pages touchées par #635** (#638, complément de l'ADR 0005 du 8 décembre 2026). Sur l'appareil qui
les a écrites, les pages dont un client n'a pas son horloge 0 (trou exact `[0, 1)`) sont réparées une fois, au
premier passage après la mise à jour : l'horloge 0 du client reçoit une structure effacée (GC) de longueur 1. En
encodage v1 : `01 01 <client en varuint> 00 00 01 00` (un client, une structure, horloge 0, GC, longueur 1, aucune
suppression). Le comblement part dans le journal de l'appareil comme toute modification (différence entre l'état et
`shared`) ; le format du fichier est celui du document, rien d'autre ne change dans la trame.

- **Qui comble** : l'appareil dont le client est. Un client est de cet appareil s'il est dans `doc_clients`, ou si
  aucun journal d'un **autre** appareil (identifiant précédent de cet appareil compris) n'en porte de structure pour
  ce document (`Journal::others_clients`). Un journal qui ne se lit pas jusqu'au bout (fichier pas encore arrivé,
  refusé, d'un format plus récent) fait attendre le passage suivant ; ces journaux sont relus à chaque passage pour
  cette page seule, tant qu'elle attend (une page à la corbeille attend son retour sans rien relire). Un client
  étranger n'est jamais comblé : son trou peut être une structure pas encore reçue, qu'un GC publié effacerait
  partout.
- **Republication d'un client troué** : la différence à publier se calcule depuis le vecteur d'état de `shared`,
  qui ne compte pas un client dont l'horloge 0 manque. Un appareil qui tient le trou republie donc tout ce client à
  chaque envoi de ce document. Conséquence pour la règle précédente : dès qu'un autre appareil a écrit dans une page
  touchée, son journal porte le client, et l'appareil auteur le tient pour étranger. La page reste telle quelle sur
  tous les appareils ; c'est dit une fois de chaque côté (essai `a_client_republished_by_another_device_is_left_aside_on_both`).
  Un appareil seul n'est pas concerné.
- **Réception** : le comblement reçu s'applique comme toute mise à jour. Ce qui attendait s'intègre (dans Yjs, toute
  la suite du client ; dans yrs, ce qu'il avait laissé en attente), et le contenu de la page est relu de l'état.
- **Convergence** : les octets ne dépendent que du client. Deux appareils qui comblent le même client chacun de leur
  côté écrivent la même structure ; Yjs et yrs la reçoivent deux fois sans rien changer. L'ordre ne compte pas :
  comblement reçu avant ce qui attendait, après, ou deux fois, l'état est le même. Une vraie horloge 0 arrivée
  ensuite serait ignorée : c'est pourquoi seul l'auteur comble.
- **Limite** : une page dont le comblement effacerait quelque chose (texte tapé dans le paragraphe perdu, bloc posé
  contre lui) n'est pas comblée ; elle reste comme avant, sur tous les appareils, et c'est dit une fois. Un appareil
  d'avant ce correctif qui touche une page après la réparation crée un nouveau client troué : le repérage n'est pas
  refait, il faut le mettre à jour.
- **Tests** : `tests/doc_gaps.rs` (auteur puis autre appareil, autre appareil d'abord, deux comblements du même
  client, comblement reçu deux fois ou lu d'un coup par un troisième appareil, journal d'un autre appareil qui ne se
  lit pas jusqu'au bout, client republié par un autre appareil), `ygaps.rs` dans le cœur, et
  `src/features/editor/gapRepair.test.tsx` (Yjs et le vrai éditeur sur l'état réparé par le cœur).

### Carnets (#109)

Depuis #109, les carnets passent aussi par le journal, un tracé par élément de `Y.Array` (ADR 0005). Pour qu'enregistrer
un tracé ne relise que sa page, un carnet est découpé en plusieurs états, chacun avec son journal :

| Identifiant d'état | Contenu                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<carnet>`         | carte `nbMeta` (champs du carnet : papier par défaut, champs inconnus) et tableau `nbOrder` (identifiants des pages, dans l'ordre)                                 |
| `<carnet>#<page>`  | carte `pageFields` (papier, couleur, décorations, images, textes, PDF de la page, taille propre `size`) et tableau `strokes` (un tracé par élément, en texte JSON) |

- Les champs suivent la règle « dernier écrivain », un par un ; les tracés et les pages s'ajoutent et se retirent sans
  conflit. Une page ajoutée des deux côtés n'apparaît qu'une fois ; une page retirée de `nbOrder` disparaît du carnet.
- Le cœur reporte chaque écriture du carnet dans ces états, en comparant les tracés par leur texte : un tracé inchangé
  garde son élément, un tracé gommé ou déplacé est supprimé puis réinséré (`crates/inkoi-core/src/ynotebook.rs`).
  L'interface ne change pas.
- **Amorce** : après un passage, un carnet déjà à jour (inchangé depuis sa dernière version échangée) reçoit ses
  états, au nom d'un client dérivé de son identifiant et de son contenu. Deux appareils au même carnet créent donc la
  même amorce, et elle ne duplique rien. Un second passage publie la version `yjs` et les journaux. Un carnet modifié
  ici depuis le dernier passage attend le suivant.
- Un carnet reçu d'un appareil qui le tient en Yjs, sans état ici, attend son journal, comme un document.
- **Page du carnet qui attend son journal** (#646) : une page que `nbOrder` cite et dont l'état `<carnet>#<page>`
  n'est pas arrivé (le client de fichiers copie les journaux dans n'importe quel ordre). Elle se lit depuis la copie
  d'ici s'il y en a une, sinon elle n'apparaît pas encore. Une écriture du carnet la garde à sa place dans
  `nbOrder` (après la page qui la précédait, sinon en tête) et n'amorce rien à sa place : son état est celui de
  l'appareil qui l'a écrite, pas une amorce d'ici qui doublerait ses tracés. Une écriture demandée sur cet appareil
  qui la touche (ses tracés ou ses champs fournis) est refusée (`awaitingJournal`) ; une écriture venue d'ailleurs
  (version reçue, import) la laisse telle quelle. L'éditeur montre tout le carnet en lecture seule tant qu'une de
  ses pages attend ; sa copie modifiable (#649, § 4) porte les pages présentes ici et dit combien manquent.
- **Page dont le journal arrive avant celui du carnet** : son état est gardé ; elle apparaît quand `nbOrder` la
  cite. Une page retirée ailleurs reste ici tant que le journal du carnet qui la retire n'est pas arrivé, et
  s'écrit encore ; elle disparaît à son arrivée, et ce qui a été écrit sur les autres pages entre-temps reste.
- Une mise à jour d'une page du carnet est annoncée sous l'identifiant du carnet, celui que suit son éditeur.
- **Taille propre d'une page** (ADR 0022) : `size` est un champ de la page comme les autres, dans `pageFields` ;
  absent, la page est un A4 en portrait. La première page qui en porte un fait passer le carnet au schéma 3 et
  tous ses journaux au format 3 (« Formats », plus haut). Une taille reçue par le journal n'est jamais refusée ni
  corrigée : le cœur ne la valide qu'à l'écriture demandée sur cet appareil.

### Diagrammes (#124)

Depuis #124, les pages Diagramme passent aussi par le journal, en un seul état (l'identifiant de la page) :

| Racine                       | Contenu                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `dgMeta`                     | carte des champs du diagramme (`schema`, `mode`, `viewport`, champs inconnus), chacun en texte JSON |
| `dgNodes`, `dgEdges`         | cartes des formes et des connecteurs : clé = identifiant, valeur = l'objet en texte JSON            |
| `dgNodeOrder`, `dgEdgeOrder` | tableaux des identifiants, dans l'ordre (affichage, enfants d'une carte mentale)                    |
| `dgInk`                      | tableau des tracés du tableau blanc, un par élément, en texte JSON                                  |

- Deux appareils qui modifient deux formes différentes gardent les deux changements ; une même forme modifiée des
  deux côtés suit la règle « dernier écrivain ». Ajouts et suppressions de formes, de connecteurs et de tracés se
  fusionnent sans copie en conflit (`crates/inkoi-core/src/ydiagram.rs`, testé).
- Les champs sont rangés en texte JSON : yrs garde les objets dans une table sans ordre, et l'amorce d'un même
  diagramme doit donner les mêmes octets sur chaque appareil.
- Amorce, report des écritures et attente d'un état reçu : comme pour les carnets.

### Tableaux blancs (ADR 0023 §4, lot W1.1)

Les tracés d'un tableau blanc sont découpés comme il est rangé en base (`docs/formats/whiteboard.md`), pour
qu'enregistrer un tracé ne relise et n'envoie que sa région ; tous ses autres objets sont dans l'état de
l'enveloppe, pour qu'un objet n'ait qu'une entrée où qu'il soit sur le plan :

| Identifiant d'état    | Contenu                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<tableau>`           | l'enveloppe : carte `wbMeta` (`schema`, `background`, champs inconnus, chacun en texte JSON) et carte `wbItems` (tous les objets qui ne sont pas des tracés) |
| `<tableau>@<rx>,<ry>` | une région : carte `wbItems` (ses tracés). Une région sans tracé n'a pas d'état                                                                              |

Cette forme date de l'amendement du 8 décembre 2026 à l'ADR 0023 § 4 : avant lui, l'état d'une région portait tous
ses objets, et celui de l'enveloppe les seuls cadres et connecteurs. Elle a changé **sans format 5** du journal :
aucun tableau n'existait avant le lot W1.2 (la vue, #620, la première à en créer) et aucune version publiée
n'avait écrit le format 4.

Dans `wbItems`, une entrée par objet, sous son identifiant :

- un **tracé** (ou ce qui n'est pas un objet JSON) est une seule valeur, l'objet en texte JSON, comme dans un
  carnet : modifié, il est remplacé en entier ;
- tout autre objet est une **carte de champs** (`Y.Map`), chaque champ en texte JSON : un post-it déplacé sur un
  appareil et recoloré sur l'autre garde les deux changements ; un même champ changé des deux côtés suit le
  dernier écrivain ;
- le champ `text` d'un post-it, d'une forme ou d'un texte est un **`Y.Text`** : le cœur reçoit le texte entier,
  en déduit la différence (préfixe et suffixe communs, coupés entre deux caractères) et l'applique. Deux frappes
  à deux endroits du même post-it se gardent toutes les deux ;
- sa mise en forme (`rich`, #703) est un champ ordinaire, au dernier écrivain : elle porte sa propre copie du texte et
  se recale sur `text` à la lecture (`docs/formats/whiteboard.md`, « Texte riche »). Le journal ne change pas de format ;
- un **connecteur** garde le dernier point connu de chaque bout dans un champ à lui, `from.point` et `to.point`
  (lot W1.4, #622) : un bout rattaché à un autre objet sur un appareil et le point du même bout réécrit sur l'autre
  (son ancien objet déplacé) se gardent tous les deux. `from` et `to` (objet visé, côté, champs inconnus) ne se
  réécrivent que si l'un d'eux change, et portent alors aussi le point du moment, pour une version d'avant ce lot
  qui ne lit pas `from.point`. Le cœur recompose le bout à la lecture (`from.point` l'emporte) : ni la table, ni la
  forme d'échange, ni l'interface ne voient ces champs ;
- un objet supprimé d'un côté et modifié de l'autre est supprimé : la carte retirée emporte ses champs.

**Identifiants d'état.** Le séparateur d'une région est `@`, pas le `#` des pages de carnet. Tout ce qui lit un
identifiant d'état passe par **une seule fonction**, `ydoc::route_state`, qui rend la page propriétaire et la
nature de l'état : page entière, page de carnet (`#`), région de tableau (`@` suivi de `<rx>,<ry>` sous sa
forme canonique), ou « autre » (un `@` suivi d'autre chose : rattaché à sa page pour le format et la
suppression, appliqué nulle part). Un état de région n'atteint jamais le chemin des carnets, et l'inverse
(`a_region_state_never_reaches_the_notebook_path_and_the_reverse`). Les identifiants de page sont des UUID,
sans `@` ni `#`.

- **Report des écritures** (`crates/inkoi-core/src/ywhiteboard.rs`) : les tracés écrits ou retirés sont reportés
  dans l'état de leur région, comparé à ses tracés rangés ; les autres objets écrits ou retirés, dans l'état de
  l'enveloppe, champ par champ, **eux seuls** (l'écriture n'aligne pas tout l'état sur la table : `amend_envelope`).
  Les champs du tableau n'y sont reportés que s'ils changent. Une région reçoit son état à son premier tracé, une
  région vidée de ses tracés garde le sien, vide. L'interface n'en sait rien. Une écriture sans effet (objet
  renvoyé tel quel, retrait d'un objet absent, écriture vide) ne reporte rien et ne change pas la date du tableau :
  le passage suivant n'a rien à relire.
- **Réception** : la mise à jour d'une région ne relit et ne réécrit que cette région (ses tracés remplacés, ses
  objets gardés, bornes, index). Celle de l'enveloppe compare ses objets avant et après, et ne réécrit que les
  régions où un objet est apparu, a changé ou a disparu (les deux régions d'un objet déplacé), avec leur texte
  cherché ; les tracés de ces régions restent ceux de la table (`refresh_whiteboard_envelope`). Un état reçu avant
  la page de son tableau attend la page : il est gardé, et c'est lui qui est rangé quand la page arrive.
- **Tenu en Yjs dès sa création** (ADR 0023 §4, amendement du 9 décembre 2026, #653). Créer un tableau écrit sa
  page et l'état de son enveloppe, vide, dans la même transaction (`create_page`, `hold_new_whiteboard`),
  synchronisation configurée ou non. Il n'y a **pas d'amorce** : ni un passage, ni une écriture, ni le retour de
  la corbeille ne crée l'état d'enveloppe d'un tableau qui n'en a pas.
  - **Un tableau sans état d'enveloppe n'a pas été créé ici** (page du coffre, archive sans états, base ou
    corbeille d'avant ce lot) : il attend ses journaux (`whiteboard_awaiting`, `awaits_journal`), en lecture seule, et rejoint ses
    états au premier journal reçu (`await_unheld_whiteboard` pose alors l'attente de ce qui n'est pas arrivé).
    Aucune migration : la règle se lit à l'absence de la ligne.
  - **Publié `yjs` dès sa première version** : l'instantané d'un passage tient tout tableau pour `yjs`, qu'il ait
    un état ou non, et le journal de son enveloppe part au même passage, même vide. Ce journal vide lève l'attente
    de l'appareil qui a reçu la page d'un tableau où rien n'a été écrit.
  - **Chemins** : création, duplication et modèle (création puis `update_page`), version restaurée comme copie
    et copie modifiable créent un tableau ici ; l'import d'une archive et la page reçue du coffre n'en créent
    pas, et n'amorcent rien à la place du journal attendu. Le retour de la corbeille rend au tableau ses états ;
    sans état, il revient en attente.
  - **Archive « toutes mes données »** (#656) : elle emporte les états tenus d'un tableau, et l'import les
    repose avant d'écrire la page, rangée d'après eux comme une page reçue après ses journaux. Ce n'est pas une
    amorce : ce sont les états de l'appareil qui a exporté, le même document Yjs. Un état déjà ici est fusionné
    avec celui de l'archive ; l'état reposé part en entier au passage suivant (`shared` vide), ce qui ne double
    rien. Un appareil restauré d'une archive, même plus ancienne que le coffre, le rejoint donc par une simple
    fusion : ce qui a été effacé depuis ne revient pas. Sans états (archive d'avant, moteur de démonstration),
    le tableau attend, comme ci-dessus. Format et cas d'erreur : `docs/formats/whiteboard.md`, « Archive » ;
    essais à vrais passages : `tests/whiteboard_archive.rs`.
  - Avant ce lot : « comme pour un carnet, après un passage, un tableau déjà à jour reçoit ses états », au nom
    d'un client dérivé de son identifiant et de son contenu. Un appareil qui ne lisait que la copie figée d'un
    appareil d'avant amorçait ainsi des états rivaux.
- **Page et journaux dans le désordre.** Un tableau a un journal par état, et le client de synchronisation des
  fichiers les copie dans n'importe quel ordre, avant ou après la version de la page. La règle :
  **un état (les tracés d'une région, l'enveloppe et ses objets) ne s'aligne jamais sur une table qui ne l'a pas
  absorbé** (sinon la première écriture d'ici retire de l'état, donc chez tous, ce que la table n'a pas). Elle se tient là où la table peut reculer,
  à l'écriture d'une page reçue (`import_whiteboard_received`) :
  - chaque partie du tableau (l'enveloppe et tous les objets ; les tracés d'une région) dont l'état est déjà ici
    est rangée d'après cet état, pas d'après la copie reçue avec la page, qui peut dater d'avant ;
  - chaque partie dont l'état n'est pas arrivé est celle de la copie, et **attend son journal** (état marqué
    `awaiting`), toujours : un tableau reçu est tenu en Yjs là où il a été créé (#653). Avant, il fallait qu'une
    des versions de page lues le dise (`yjs`) ou qu'un de ses états soit déjà ici ;
  - ce qui attend se lit et ne s'écrit pas : `whiteboards_write` est refusé (`awaitingJournal`, comme toute page
    qui attend, #646) tant que l'enveloppe attend, puis pour tout tracé écrit ou retiré dans une région en attente
    (ses objets, eux, s'écrivent : ils sont dans l'enveloppe) ; `update_page` avec un contenu, tant qu'une partie
    attend (`whiteboard_awaiting`). Le reste du tableau s'écrit. `awaits_journal` (commande `pages_awaiting`) est
    vrai tant que l'enveloppe ou une région attend, ou que le tableau n'a pas d'état d'enveloppe : il se lit dans
    les lignes d'état et non dans le contenu de l'état de l'enveloppe, vide pour un tableau sans champ ni cadre. Les écritures tirées des états (journal de l'enveloppe
    ou d'une région, retour de la corbeille) ne passent pas par ce refus : elles rangent la table d'après l'état
    reçu, et un journal attendu lève l'attente avant d'écrire. Aucun état n'est
    amorcé ici à la place de celui qu'on attend : deux états rivaux d'une même région feraient perdre, à la
    fusion, ce que l'un des deux appareils a écrit dans chaque objet ;
  - la version de la page reçue à nouveau pendant qu'il est tenu en Yjs ici ne change que ses métadonnées (§ 4) :
    le cœur n'écrit que la ligne de la page, sans relire une région ni un état (`import_page_metadata`). Le
    schéma en base ne change pas : il décrit le contenu, que ce chemin ne réécrit pas, et il ne redescend jamais
    (une copie figée d'un schéma plus ancien ne le baisse pas). Une version d'un schéma plus récent ne prend pas
    ce chemin : elle est gardée telle quelle, comme partout ;
  - essais : `crates/inkoi-sync/tests/whiteboard_sync.rs`, par de vrais passages où l'on retient le dossier d'un
    journal (celui de l'enveloppe, celui d'une région, tous sauf un), page reçue avant ou après.
- **Retour de la corbeille.** Les journaux reçus pendant qu'un tableau est à la corbeille sont gardés dans ses
  états, sans page où les ranger. À son retour, l'enveloppe, les objets et les tracés de chaque région sont remis
  au niveau de leurs états (`absorb_whiteboard_states`, appelé par `catch_up_with_states` comme pour toute page
  tenue en Yjs), jamais tels qu'au jour de son départ : même règle. Le chemin des documents n'est jamais pris (il
  garderait une version d'avant à tort), et une région n'est rangée que si la restauration remet son tableau : un
  tableau revenu entre-temps par la synchronisation garde les siennes.
- **Forme des états.** Un objet dont un champ n'est pas du texte JSON lisible est ignoré à la lecture d'un
  état, et un champ d'un type Yjs que cette version ne connaît pas est sauté, donc retiré de l'état à la
  prochaine écriture de l'objet. **Toute nouvelle forme d'état** (un autre type partagé pour un champ, une
  autre carte) **demande donc un nouveau format du journal**, devant lequel les versions d'avant s'arrêtent ;
  la changer au format 4 ferait perdre des données sans bruit sur un appareil pas encore à jour.
- **Changement de région** (amendement du 8 décembre 2026).
  - Un **objet à carte de champs** n'a qu'une entrée, dans l'état de l'enveloppe : changer de région, c'est
    changer ses champs de position. Déplacé d'un côté et modifié sur place de l'autre (teinte, texte, ou les
    deux), il garde tout, en un seul exemplaire (`a_region_change_against_a_change`) ; déplacé vers deux régions
    par deux appareils, il n'est que dans une, celle du dernier écrivain de chaque champ
    (`two_moves_to_two_regions_leave_a_single_item`).
  - Un **tracé** déplacé dans une autre région est retiré de l'état de l'une et écrit dans l'état de l'autre.
    Retouché ailleurs pendant ce temps (une valeur réécrite), il se retrouve dans les deux régions, sous le même
    identifiant : les deux sont gardés, et le second reçoit l'identifiant `<id>~<rx>,<ry>~<n>` à la prochaine
    écriture qui le nomme, le même sur chaque appareil.
  - Un identifiant sert donc une fois par état : un objet, une fois sur tout le tableau ; un tracé, une fois dans
    sa région. Un tableau reçu qui porte deux objets au même identifiant (archive, version d'avant) est rangé
    avec le second renommé de la même façon.
- **Versions de la page** : restaurer une version écrit les régions comme une modification ordinaire, que les
  autres appareils reçoivent par le journal.

### Évolutions prévues

- Un instantané ne couvre que les mises à jour de son auteur. Le journal d'un appareil retiré du coffre reste donc
  lisible jusqu'à ce qu'un instantané commun le remplace (non prévu pour l'instant).

## 6. Pièces jointes

`attachments/<nom>.enc` est nommé d'après l'identifiant de la pièce jointe (nature `attachment`). Le texte clair vaut :

- la longueur de l'identifiant, sur 4 octets gros-boutistes ;
- l'identifiant ;
- les octets du fichier, non recompressés (images, PDF et vidéos le sont déjà).

Une pièce jointe est écrite une fois et jamais modifiée. Sans retrait, la synchronisation fait l'union des dossiers :
un fichier qui manque d'un côté est envoyé ou reçu.

### Retraits (M2.3, amendement de l'ADR 0020)

Une pièce jointe orpheline mise de côté puis retirée au bout de son délai (30 jours) est publiée :

- `devices/<appareil>/attachments-removed.enc` (nature `attachments-removed`, JSON scellé et compressé comme les
  autres) liste les retraits de l'appareil : `[{ "id": "<identifiant>", "removedAt": "<date RFC 3339>" }]`, triés par
  identifiant. Un retrait y reste 180 jours. Le fichier n'est écrit que si la liste a changé, et pas du tout tant
  qu'elle est vide.
- La liste est publiée en tête du passage, **avant** que la copie du coffre (`attachments/<nom>.enc`) soit effacée :
  un appareil qui verrait la copie disparaître sans la liste la remettrait. L'effacement vient après l'application
  des pages reçues, une seule fois, et seulement si rien ne cite plus le fichier ici (relu sous le verrou de
  l'écrivain, tenu jusqu'à l'effacement). Cité de nouveau (une page reçue
  dans le même passage), le retrait sort de la liste, la copie reste et le fichier redescend ; inconnu (journal
  verrouillé), l'effacement attend. Il est noté avant d'être fait : un arrêt entre les deux laisse la copie au coffre.
  Une copie qui ne s'efface pas est comptée (`attachmentsUnremoved`) et retentée au passage suivant, sans arrêter le
  passage. Un fichier remis ensuite par un autre appareil (il le cite encore) reste au coffre.
- **À la réception**, chaque appareil réunit les listes de tous. L'union des dossiers laisse de côté les identifiants
  listés ; après l'application des pages reçues, chacun est réglé sur ce qui le cite ici (inventaire du cœur) :

  | Ici                               | L'appareil                                                  |
  | --------------------------------- | ----------------------------------------------------------- |
  | Fichier présent, cité ou gardé    | le garde ; s'il manque au coffre, l'y remet                 |
  | Fichier présent, inconnu          | le garde, sans le remettre, et réexamine au passage suivant |
  | Fichier présent, rien ne le cite  | le met de côté (30 jours ici aussi), sans le remettre       |
  | Fichier absent, présent au coffre | le télécharge seulement s'il est cité ou gardé ici          |

  Un retrait reçu est appliqué une fois par fichier : après « Remettre », il n'est pas réappliqué. Un identifiant
  listé qui n'a pas la forme d'une pièce jointe (`../…`) est écarté. L'inventaire n'est refait que si un identifiant
  listé concerne l'appareil, et que la liste en attente ou les clés du journal ouvertes ont changé, que le passage a
  envoyé ou reçu des pages, des documents, des versions ou des espaces, que le dernier calcul a échoué (téléchargement
  illisible, copie non effacée), ou qu'il date de plus d'une heure.

- **Images de la bibliothèque des décors** (§ 12) : la bibliothèque reçue d'un autre appareil est un réglage d'ici,
  cité comme les autres. Ses images ne sont donc jamais proposées au nettoyage sur l'appareil qui la reçoit. Une
  image retirée ici avant cette version (rien ne la citait encore) et citée par la bibliothèque reçue ensuite sort
  de la liste des retraits : l'appareil qui l'a encore la remet au coffre, celui qui l'avait retirée la retélécharge.

- **Ancienne version d'Inkoi** : elle ne lit pas ces listes, garde sa copie et la republie au coffre. Les appareils à
  jour ne la téléchargent pas si rien ne la cite chez eux. Elle signale `attachments-removed.enc` comme un fichier
  étranger (§ 10), sans rien supprimer.

## 7. Journal intime verrouillé (#111)

`journal-keys.enc` (nature `journal-keys`) liste les enveloppes de la clé du journal connues de l'appareil, en JSON :
`keyId`, `kdf` (paramètres Argon2id), `byPassphrase` et `byRecovery` (la clé scellée par la phrase et par la clé de
secours, base64), `createdAt`, `updatedAt`. Ouvrir le coffre ne suffit pas : il faut encore la phrase du journal ou sa
clé de secours.

- **Fusion** : à chaque passage, l'appareil reprend les enveloppes des autres. Une clé inconnue est ajoutée ; pour une
  même clé, la plus récente (`updatedAt`) remplace l'autre, ce qui propage un changement de phrase. Rien n'est jamais
  retiré. Le fichier n'est réécrit que si la liste a changé.
- **Entrées** : une version de page d'une entrée verrouillée (§ 4) porte son contenu scellé tel qu'il est en base
  (`{"$sealed": {...}}`, titre vide) et ses métadonnées réduites à la date. Elle n'a pas d'état Yjs : deux
  modifications simultanées donnent une copie en conflit. Le scellé reste lié à l'entrée d'origine (`entry`) : la
  copie s'ouvre avec la même clé, et seule la marque « (version en conflit) » est en clair.
- **Retirer le verrouillage** ne vaut que pour l'appareil : ses enveloppes reviennent des autres au passage suivant.
  Pour le retirer, il faut le faire sur chaque appareil.

## 8. Espaces (E1.5, ADR 0017 §4)

`spaces.enc` (nature `spaces`) liste les espaces de l'appareil et ses suppressions, en JSON (`SpaceState`) :
`id`, `name` (vide pour « Personnel » d'origine, affiché traduit), `icon`, `color` (nom de teinte de la palette),
`position`, `updatedAt`, et `deleted: true` pour une suppression (les autres champs sont alors vides).

- **Fusion** (`SqliteStore::merge_spaces`) : à chaque passage, avant les versions de pages, l'appareil reprend les
  espaces des autres. Pour chaque espace, l'état le plus récent (`updatedAt`) l'emporte ; à égalité, l'espace existant
  plutôt que sa suppression. Renommer, changer la teinte ou l'ordre date l'espace. Le fichier n'est réécrit que si la
  liste a changé.
- **Suppressions** : supprimer un espace (vide) laisse une tombe datée (réglage `spaces.deleted`, jamais exporté). Une
  suppression reçue n'efface qu'un espace vide ici, et jamais le dernier : sinon l'espace est redaté, et sa nouvelle
  version le fait revenir sur les autres appareils. Un espace qui contient des pages n'est donc jamais supprimé par la
  synchronisation.
- **Pas de synchronisation partielle** : tous les espaces vont dans le même coffre.

## 9. Relier un appareil (#171)

Le choix est explicite (`ConnectMode`, `sync_connect`) :

- **Créer** : premier appareil. Refusé si le dossier contient déjà un en-tête (`VaultExists`).
- **Rejoindre** : appareil suivant. Refusé si l'en-tête n'y est pas encore (`SyncVaultNotFound`) : l'outil de
  synchronisation (QSync, OneDrive…) n'a peut-être pas fini de copier le dossier. L'interface relit alors le dossier
  sous le même jeton (`sync_inspect_folder`) plutôt que de créer un second coffre au même endroit.

En rejoignant, deux façons de traiter ce que l'appareil contient déjà :

- **Fusionner** : ses pages et ses espaces sont publiés comme ceux des autres.
- **Reprendre le coffre** (copie miroir d'un autre appareil) :
  1. copie de la base (`SqliteStore::backup`, `VACUUM INTO`) dans le dossier `backups/` des données de l'application,
     nommée `notylus-<date>-<n°>-before-sync.db`, avec la rotation des sauvegardes d'avant migration ;
  2. pages racines à la corbeille (branches entières, restaurables) ;
  3. espaces (`SqliteStore::yield_spaces_to_vault`) : les vides partent sans tombe, celui qui reste est daté de
     l'origine des temps, les tombes locales sont oubliées. Le premier passage prend donc les espaces du coffre et n'en
     publie aucun d'ici qui viendrait s'ajouter aux autres appareils ;
  4. état de synchronisation remis à zéro, comme pour une fusion.

## 10. Fichiers étrangers (#171)

`inkoi_sync::foreign_files` liste ce que le coffre contient hors de ses noms attendus (§ Vue d'ensemble) : en-tête,
`devices/<32 hex>/` avec `device.enc`, `spaces.enc`, `journal-keys.enc`, `attachments-removed.enc`, `decor-library.enc` (§ 12),
`pages/<32 hex>.enc` et
`docs/<32 hex>/<seq>.enc` ou `s<seq>.enc`, `versions/<32 hex>/<32 hex>.enc` (§ 11), `attachments/<32 hex>.enc`. Les fichiers cachés (temporaires d'Inkoi,
`.DS_Store`, dossiers de service des outils) et `desktop.ini` / `Thumbs.db` sont ignorés. Le reste est le plus souvent
une copie en conflit d'un outil de synchronisation (« (1) », « conflicted copy », « .sync-conflict-… ») : Inkoi ne la
lit pas (son nom ne correspond à aucun objet), mais la signale dans les réglages, au choix du dossier et à l'ouverture
du tableau de bord (`sync_check_folder`, lecture seule ; rien n'est supprimé).

## 11. Versions nommées (V1.6, ADR 0018 §6)

`devices/<appareil>/versions/<page>/<nom>.enc` (nature `version`) : une version nommée de la page, telle qu'elle est
rangée dans la base (`VersionRecord`, `format` 1, ou 2 pour un tableau blanc découpé par régions) : identifiant, page, date, origine, nom, type, schéma, titre,
icône, métadonnées (couverture, espace, `page_meta`), manifeste binaire (base64), empreinte, taille, et ses morceaux
déjà compressés (empreinte BLAKE3 en hexadécimal, données en base64). `<page>` = `file_name("page", id)`, `<nom>` =
`file_name("version", id)`.

- **Publier** : chaque version nommée de l'appareil a son fichier, écrit une fois, réécrit seulement si son nom
  change, retiré si son nom est retiré ou la version supprimée (l'appareil n'écrit que dans son dossier). Les
  versions d'une entrée scellée du journal ne partent pas ; celles reçues d'un autre appareil ne sont pas
  republiées. Suivi : réglage local `sync.versions`, oublié avec l'état de synchronisation (nouveau coffre).
- **Recevoir** : après l'application des pages, les fichiers des autres appareils sont lus quand leur empreinte
  (date, taille) change. Chaque morceau est vérifié (BLAKE3 de son texte) ; un enregistrement abîmé n'écrit rien.
  Une version déjà là n'est pas dupliquée (même identifiant), son nom suit. Une version dont la page n'est pas
  encore arrivée est relue au passage suivant. Retirée du coffre par son auteur, elle reste sur l'appareil qui l'a
  reçue. Un `format` plus récent est laissé de côté (compté dans `newer`).
- **Format 2** (ADR 0023 §4) : la version d'un tableau blanc, un morceau par région (rangement 4 du manifeste).
  Toute autre version part encore au format 1. Au format 1, une version d'avant aurait compté ce manifeste
  illisible à chaque passage (essai sur le code d'avant) ; au format 2, elle le laisse de côté comme plus récent.
- **Format du coffre** : inchangé (2). Un appareil resté sur une version d'avant n'ouvre ni ne lit ces fichiers ;
  il signale seulement le dossier `versions` dans ses « fichiers étrangers » (§ 10, lecture seule), jusqu'à sa mise
  à jour. Passer au format 3 l'aurait obligé à refuser tout le coffre.

## 12. Bibliothèque des décors (#665)

`devices/<appareil>/decor-library.enc` (nature `decor-library`, JSON scellé et compressé comme les autres) publie la
bibliothèque des décors de l'appareil (« Mes images », réglage `decor.library`, #663). Les images voyagent comme
toute pièce jointe (§ 6) ; seule leur liste est ici. Règle de fusion dans le cœur
(`inkoi_core::decor_library`), lecture et publication dans `inkoi-sync/src/decor.rs`.

```json
{
  "format": 1,
  "entries": [
    {
      "key": "h:3f2a…",
      "added": { "at": 1797400000000, "seq": 4 },
      "id": "<pièce jointe>.png",
      "kind": "png",
      "fields": {
        "at": 1797400000000,
        "seq": 4,
        "name": "Fougère",
        "collection": "Stickers",
        "tags": ["Fleurs"],
        "origin": "files"
      },
      "removed": { "at": 1797400500000, "seq": 0 }
    }
  ]
}
```

- **Une entrée par image**, sous une clé : `h:<empreinte>` pour une image importée avec l'empreinte de son fichier
  d'origine (`hash`), `i:<pièce jointe>` pour une image d'avant #663, qui n'en a pas. Le fichier publie le registre
  entier : images présentes, retirées, et ce que l'appareil a reçu des autres.
- **Trois registres datés par entrée**, chacun fusionné au plus récent puis, à date égale, au plus grand contenu
  (JSON canonique) : le dernier ajout (`added`, avec la pièce jointe qu'il a apportée), les champs (`fields` : nom,
  collection, étiquettes, origine) et le dernier retrait (`removed`). Une image est présente si son dernier ajout
  est plus récent que son dernier retrait. La fusion est commutative, associative et idempotente : le résultat ne
  dépend ni de l'ordre des passages ni du nombre d'appareils.
- **Dates** : millisecondes, puis rang dans l'opération (l'ordre des images d'un import). Une date posée par un
  appareil est toujours postérieure à toutes celles que son registre connaît : une image réimportée après un retrait
  reçu revient, même si l'horloge de l'autre appareil avance. Les images rangées avant cette version reçoivent la
  date 0 : tout retrait daté l'emporte sur elles.

Ce que cela donne :

| Situation                                                         | Résultat                                                                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Ajouts des deux côtés, hors ligne                                 | tous gardés                                                                                                         |
| Renommage (image ou collection) des deux côtés                    | le dernier l'emporte                                                                                                |
| Image retirée ici, encore présente ailleurs                       | retirée partout ; elle ne revient pas                                                                               |
| Image réimportée après son retrait                                | elle revient                                                                                                        |
| Retrait et renommage simultanés                                   | le retrait l'emporte s'il est plus récent que le dernier ajout                                                      |
| Collection retirée ici, images ajoutées ailleurs entre-temps      | seules les images connues ici sont retirées ; les autres restent, dans la collection                                |
| Même zip importé sur deux appareils (même empreinte)              | une seule image ; les deux appareils gardent la même pièce jointe, celle du dernier ajout                           |
| Images d'avant #663 (sans empreinte), même fichier des deux côtés | gardées côte à côte (deux pièces jointes, rien ne permet de les reconnaître) : un double possible, jamais une perte |

- **Image écartée comme double** (même zip) : la décoration déjà posée avec elle reste citée par sa page et ne
  casse pas. Tant que la pièce jointe retenue n'est pas arrivée ici (présente dans le dossier des pièces jointes,
  donc lisible), la copie d'ici qu'elle remplace reste citée par la bibliothèque : le nettoyage ne retire pas la
  seule image utilisable. Cette correspondance (`decor.libraryStandins`) est propre à l'appareil : elle n'est ni
  publiée ni exportée, et le registre retient la même pièce jointe partout. L'image arrivée, ou retirée de la
  bibliothèque, la copie n'est plus citée : rien d'autre ne la citant, elle devient orpheline et le nettoyage peut
  la retirer, comme une image retirée. En attendant, l'entrée reste montrée « en attente » : la copie d'ici n'est
  ni montrée ni posable à sa place.
- **Plafond** : 5 000 images peuvent s'ajouter sur un appareil. La réunion de plusieurs bibliothèques n'est jamais
  coupée : elle peut dépasser ce nombre, tout reste affiché, et l'interface le dit (« vos appareils réunissent … ») ;
  aucun import ne passe tant qu'il n'y a pas de place. Un registre reçu de plus de 100 000 entrées est tenu pour
  abîmé.
- **Réglages** : `decor.library` n'est plus que la vue du registre (images présentes, dans l'ordre de leur dernier
  ajout), écrite par le cœur. Le registre (`decor.libraryState`), ses repères (`decor.libraryMark` : empreintes
  de la vue et du registre, dossier, date et taille du fichier d'ici écrit ou relu, appareils pas encore lus) et les copies tenues
  (`decor.libraryStandins`, absent quand il n'y en a pas) ne sont ni exportés ni lus par l'interface, et survivent à la
  déconnexion du coffre. Pas de migration de la base : une bibliothèque d'avant devient le registre telle quelle,
  à son premier passage ou à sa première opération.
- **Écritures** : l'interface ne réécrit plus la liste ; elle demande une opération (`decor_library_change` :
  ajouter, retirer, renommer ou retirer une collection), appliquée sous le verrou de l'écrivain à la bibliothèque du
  moment. Un passage de synchronisation entre deux écritures (un import écrit au plus une fois par seconde) passe
  donc avant ou après, jamais au milieu : aucun des deux n'efface l'autre. Une liste écrite autrement dans le réglage
  (archive reprise) n'en retire rien : ses images nouvelles ou changées sont reprises, celles qui y manquent sont
  remises.
- **Lecture** : à chaque passage, avant les versions de pages, l'appareil lit les fichiers des autres dont la date ou
  la taille a changé (et ceux de moins de deux minutes). Un fichier illisible, non téléchargé ou d'un `format` plus
  récent n'efface rien et ne s'applique pas : il est compté (`unreadable`, `notDownloaded`, `newer`) et relu au
  passage suivant. Tant qu'il ne se lit pas, ce qu'il cite n'est pas connu : aucune pièce jointe n'est dite
  orpheline ici (source « illisible » de l'inventaire), et rien ne part au nettoyage.
- **Fichier d'ici** : son dossier, sa date et sa taille sont notés à chaque écriture et à chaque lecture. Quand ils
  changent (base restaurée d'une sauvegarde, dont les repères datent d'avant les dernières publications ; autre
  dossier du coffre ; fichier recopié), il est relu et réuni au passage suivant, avant la réunion : rien de ce qui a
  été publié depuis ne se perd, et rien n'est dit orphelin. Seul l'appareil écrit ce fichier : le dossier, la date et
  la taille suffisent, même récent. Illisible ou non téléchargé, il compte comme « pas encore lu » (rien n'est dit
  orphelin) et n'est pas remplacé.
- **Publication** : le fichier est réécrit seulement si le registre n'est plus celui qu'il dit. Relu, il n'est pas
  réécrit s'il dit déjà tout le registre, et il est republié s'il en dit moins (coffre revenu d'une copie plus
  ancienne). Pas relu, c'est celui que l'appareil a écrit ou lu en dernier : son contenu est déjà réuni, et il est
  remplacé sans être relu, même non téléchargé.
- **Images pas encore arrivées** : une entrée reçue avant sa pièce jointe est montrée « en attente » dans le
  sélecteur, sans pouvoir être posée, et n'est jamais retirée ; elle s'affiche dès que le fichier arrive.
- **Retraits gardés** : une entrée retirée reste dans le registre (quelques centaines d'octets) pour ne pas revenir
  d'un appareil qui l'aurait encore. Le registre ne grandit qu'avec le nombre d'images différentes jamais rangées.
- **Déplacer le coffre** (#662) : le fichier est copié, vérifié et retiré comme les autres fichiers de l'appareil ;
  un double fait de zéros dans le nouveau dossier empêche de retirer l'ancien.
- **Format du coffre** : inchangé (2). Un appareil resté sur une version d'avant ne lit pas ce fichier : il le signale
  dans ses « fichiers étrangers » (§ 10, lecture seule), le copie avec le coffre et continue de synchroniser (essai
  sur le code de 0.2.0-beta.14 : `crates/inkoi-sync/tests/fixtures/sonde_decors_avant.rs`). Les images de la
  bibliothèque reçue ne sont pas citées chez lui, comme avant : il ne les propose au nettoyage que si rien d'autre ne
  les cite, et les appareils à jour les remettent alors (§ 6). Une version future qui changerait le format écrirait
  `format` 2 : celle-ci la laisse de côté (comptée dans `newer`), sans rien retirer, et garde les champs qu'elle ne
  connaît pas d'une entrée au format 1.
