# Sécurité

Ce document décrit ce qu'Inkoi protège, et ce qu'il ne protège pas. Les secrets des connecteurs et des
fournisseurs d'IA vivent dans le trousseau du système (crate `keyring`), jamais en base ni dans l'interface ; le coffre
de synchronisation est décrit dans [SYNC-FORMAT.md](SYNC-FORMAT.md).

## Trousseau du système

Les secrets des connecteurs, les clés d'IA et la clé du coffre de synchronisation (si l'utilisateur la fait garder)
vivent dans le trousseau du système, jamais en base, dans un fichier ou dans l'interface (qui ne reçoit que des
booléens : `hasKey`, `hasToken`). Détail : [ARCHITECTURE.md](ARCHITECTURE.md), connecteurs.

- **macOS** : un seul élément (`Inkoi` / `secrets`) les garde tous ; sa liste d'accès n'admet que l'application qui
  l'a créé et celles que l'utilisateur a autorisées, reconnues par l'exigence désignée de leur signature. Une version
  signée par le certificat d'Inkoi (docs/SIGNATURE.md, « Signature du code macOS ») est reconnue d'une version à
  l'autre ; une version non signée ne l'est que par l'empreinte de son code, et redemande l'accès après chaque
  compilation. Le certificat auto-signé n'atteste rien pour un tiers : Gatekeeper ne l'approuve pas.
- **Ce qui n'est pas protégé** : une application que l'utilisateur autorise (« Autoriser », « Toujours autoriser »)
  lit tout l'élément, donc tous les secrets à la fois, comme l'application Inkoi elle-même ; un élément par secret ne
  changeait rien pour une application autorisée. Le contenu de l'élément est en clair pour qui le déverrouille (mot
  de passe de session).
- **Aucun effacement à l'aveugle** : après une lecture refusée ou en échec, rien n'est écrit ni effacé jusqu'à la
  fermeture ; une reprise d'un ancien élément n'efface l'ancien qu'après avoir relu le nouveau.
- **Rien de secret dans les journaux ni les erreurs** : seulement les noms des clés et la cause rapportée par le
  système.
- **Mémoire** : les secrets gardés en mémoire par l'élément unique (macOS) et le texte écrit au trousseau sont effacés
  à leur libération (`Zeroizing`, tampon d'écriture dimensionné d'avance pour ne pas être recopié), comme les
  relectures de l'élément, de sa copie de quarantaine et d'un ancien élément après son effacement. Ce qui ne l'est
  pas, sur les trois systèmes : la copie rendue par chaque lecture (`SecretStore::get` du kit rend un `String`, que
  les connecteurs et l'IA gardent ensuite), les tampons internes de `serde_json` à la lecture de l'élément, ceux de
  `keyring` et du système, et le cache du `KeyringStore` du kit sous Windows et Linux. La clé du coffre de
  synchronisation passait directement par `keyring`, enveloppée dans `Zeroizing` ; elle passe maintenant par le
  trousseau de la session : sa copie lue reste enveloppée (`sync.rs`), mais sous Windows et Linux sa forme
  hexadécimale reste dans le cache du kit jusqu'à la fermeture (sous macOS, dans la mémoire effacée de l'élément).
  Un processus qui lit la mémoire d'Inkoi voit de toute façon la clé déverrouillée, gardée pour la session.
- **Ancien élément qui ne s'efface pas** (macOS : `keyring` ne dit pas l'échec d'un effacement) : l'enregistrement
  qui l'effacerait échoue, plutôt que de laisser l'ancienne valeur revenir, et le message nomme le service et le
  compte (`Notylus : connector:…`). Le supprimer à la main : Trousseaux d'accès, rechercher le service, ouvrir
  l'élément du compte indiqué, puis Supprimer ; recommencer ensuite dans Inkoi.
- **Copie de quarantaine** : un élément des secrets illisible est copié tel quel (`secrets.quarantaine.<empreinte>`)
  avant d'être remplacé. Elle peut contenir tous les jetons et la clé du coffre ; « Déconnecter » ne l'efface pas.
  Le message du lancement demande de la supprimer dans Trousseaux d'accès une fois tout remis.
- **Signature du code (macOS)** : le trousseau reconnaît Inkoi à l'exigence désignée de sa signature (certificat
  « Inkoi Signature », docs/SIGNATURE.md). Qui peut signer avec ce certificat peut produire un programme au même
  identifiant, que le trousseau laisserait lire tout l'élément des secrets sans question. D'où : la clé privée du
  certificat ne sert qu'à `codesign`, avec « Autoriser » (une fois par compilation) plutôt que « Toujours autoriser »,
  ou dans un trousseau à part verrouillé ; son `.p12` ne va dans les secrets GitHub que si une version doit être
  compilée par Actions (quiconque peut modifier un workflow du dépôt peut l'en extraire). Ce n'est pas une
  régression : sans signature ni exécution renforcée, une injection de code dans Inkoi suffisait déjà.

## Journal verrouillable (#111, ADR 0012)

### Ce qui est chiffré

Une entrée du journal est un document daté (`page_meta.appearance.journal.date`). Une fois le verrouillage activé,
chaque entrée est **scellée** : son titre, son icône, sa couverture, son contenu, son humeur, sa météo, ses étiquettes
et sa description sont chiffrés ensemble (XChaCha20-Poly1305) dans la colonne `content` de `pages`. Restent en clair :
l'identifiant de la page, son type, sa place dans l'arbre, ses dates de création et de modification, la date de
l'entrée, l'épingle et la marque `locked`.

- **Clé du journal** : 32 octets aléatoires. Elle est gardée dans `journal_keys` sous deux enveloppes : l'une scellée
  par une clé dérivée de la phrase secrète (Argon2id, 64 Mio, 3 passes, sel aléatoire), l'autre par la **clé de
  secours** (256 bits aléatoires écrits en 24 mots BIP39, en français ou en anglais). Changer de phrase ne rescelle que
  l'enveloppe.
- **Jamais indexé** : une entrée n'a ni texte dans l'index de recherche, ni rétrolien, ni tâche extraite, ni état Yjs,
  même déverrouillée. Le journal se parcourt par son panneau (calendrier, « ce jour-là »).
- **Déverrouillé**, la clé ne vit que dans la mémoire du processus Rust (`Zeroizing`, effacée à sa libération) ;
  l'interface ne reçoit que l'état (`enabled`, `unlocked`) et les entrées qu'elle ouvre.
- **Effacement** : à l'activation, la base est reconstruite (`VACUUM`, journal WAL vidé) pour que les textes d'avant
  ne restent pas dans les pages libres ; ensuite, `secure_delete` efface ce qui est supprimé ou remplacé. Au
  verrouillage, l'index de recherche est compacté et le journal WAL vidé.
- **Corbeille, archive, synchronisation** recopient une entrée telle qu'elle est stockée : scellée.
- **Images d'une entrée** : une image ajoutée à la main dans une entrée (bouton « Photo », commande « / », collage,
  glisser-déposer) reste dans son contenu, en `data:`, et est donc scellée avec lui ; un bloc image collé d'une page
  ordinaire y est redessiné de la même façon et ne cite plus sa pièce jointe. C'est l'exception de l'ADR 0020 (§ 2),
  qui range ailleurs les images en pièces jointes. Elle vaut pour toute entrée, verrouillage activé ou non : l'activer
  plus tard scelle tout ce que les entrées contiennent déjà. Au verrouillage, les images gardées prêtes pour une copie
  sont oubliées. Qu'une page soit une entrée, c'est le cœur qui le dit quand le cache de l'interface ne le dit pas ;
  sans réponse, la page est tenue pour une entrée et aucune pièce jointe n'est écrite.
- **Interface** : la clé de secours n'est montrée qu'une fois, à l'activation, et oubliée à la fermeture de la
  fenêtre. Le journal se verrouille seul après quelques minutes sans activité (1 à 60, 10 par défaut), et au réveil
  si ce délai est passé ; au verrouillage, toute l'interface est remontée pour ne rien garder d'une entrée.
- **IA** : depuis une entrée du journal, toute demande montre d'abord le texte envoyé et attend une confirmation.

### Ce que cela protège

- Un appareil perdu, volé ou éteint : sans la phrase ni la clé de secours, le texte du journal est illisible dans
  `notylus.db`, ses sauvegardes postérieures à l'activation et le coffre de synchronisation (test :
  `crates/inkoi-core/tests/journal.rs`).
- Un tiers qui lit le coffre de synchronisation : les entrées y sont scellées par la clé du journal, sous le
  chiffrement du coffre.

### Ce que cela ne protège pas

- **Un logiciel malveillant actif pendant que le journal est déverrouillé** (lecture de la mémoire, capture d'écran,
  frappe au clavier).
- **Les sauvegardes faites avant l'activation** (`backups/`, avant une migration) et les exports déjà écrits : ils
  gardent le journal en clair. Les supprimer à la main si besoin.
- **Les métadonnées en clair** : la date de chaque entrée, leur nombre et leurs dates de modification restent
  visibles.
- **Les fichiers joints à une entrée** : un fichier, une vidéo ou un enregistrement (note vocale) joint à une entrée
  est écrit dans le dossier `attachments/` de l'appareil, en clair, comme pour toute page. Seul le bloc qui le cite
  (son nom, son type, sa taille) est scellé avec l'entrée. C'était déjà le cas avant l'ADR 0020 ; le coffre de
  synchronisation, lui, chiffre ces fichiers comme le reste.
- **Une image jointe comme fichier** : choisie par la commande « / fichier », ou déposée dans un encart de fichiers,
  une image est un fichier joint comme un autre, même si elle s'affiche : elle est dans `attachments/`, en clair, et
  garde ses métadonnées (position, appareil). Seule une image mise dans un bloc image reste dans l'entrée.
- **La couverture de bibliothèque d'une entrée** (image choisie dans « Couverture » de la bibliothèque) est
  enregistrée en pièce jointe (`couverture-<identifiant de la page>.jpg`) : elle est en clair, et son nom dit à
  quelle entrée elle appartient. Son nom n'ayant pas la forme `<uuid>.<ext>`, le nettoyage des pièces jointes (lot
  M2.3) ne la retire jamais : la supprimer à la main si besoin.
- **Une image d'entrée ajoutée entre le 29 et le 30 novembre 2026** (lot M1.3 de l'ADR 0020, avant la décision
  ci-dessus) : elle a été enregistrée en pièce jointe, et l'entrée la cite toujours. Son fichier reste en clair dans
  `attachments/` tant que quelque chose le cite : l'entrée, une de ses versions, la corbeille. Pour la sceller,
  retirer l'image de l'entrée et l'y ajouter de nouveau : elle revient dans l'entrée chiffrée. L'ancien fichier
  devient orphelin quand plus aucune version ne le cite ; Réglages › Données › Pièces jointes le met alors de côté, et
  il est retiré de l'appareil et du coffre de synchronisation 30 jours plus tard (lot M2.3), journal ouvert au
  moment du choix et du retrait. Une sauvegarde de `backups/` ou une archive exportée avant le retrait le garde.
- **Une phrase oubliée sans clé de secours** : le journal est perdu. Personne, Inkoi compris, ne peut le rouvrir.

### Limites connues

- Seuls les documents peuvent être des entrées scellées.
- Deux modifications simultanées d'une même entrée sur deux appareils donnent une copie en conflit (pas de fusion
  Yjs pour une entrée scellée).
- Une entrée écrite sur un appareil qui n'a pas encore reçu la clé reste en clair jusqu'au premier déverrouillage sur
  cet appareil.
- La clé voyage dans le coffre sous ses enveloppes (`journal-keys.enc`) : un autre appareil ouvre le journal avec la
  même phrase. Retirer le verrouillage sur un seul appareil ne suffit pas : la clé revient des autres
  ([SYNC-FORMAT.md](SYNC-FORMAT.md), § 7).

## Outils de l'IA (C4b.1)

L'Assistant peut utiliser les actions des connecteurs activés (GitHub, Jira, Confluence…), seulement si
l'utilisateur coche « Outils des connecteurs » (désactivé par défaut, non disponible avec Copilot CLI).

- **Lectures et écritures** : seules les actions listées dans `inkoi_connectors::ai_tools::READS` sont des lectures.
  Toute autre action, y compris une action ajoutée plus tard à un connecteur, est une écriture.
- **Aucune écriture sans confirmation** : le cœur (`ai_tools::authorize`, `ai_tool_run`) bloque une écriture qui
  n'arrive pas avec `confirmed` ; l'interface ne l'envoie qu'après un clic sur « Autoriser » dans la carte qui montre
  ses paramètres. Testé côté cœur et côté interface.
- **Actions de compte** (connexion, déconnexion, test, synchronisation) : jamais proposées au modèle.
- **Journal des actions** (`ai.toolLog`, Réglages › IA) : chaque appel, exécuté, refusé ou bloqué, avec ses
  paramètres abrégés ; 200 entrées au plus, sur l'appareil, effaçable.
- **Données envoyées** : les résultats des lectures partent au fournisseur d'IA choisi, comme le reste de la
  discussion. Les pages ne sont pas des outils : seule la page jointe sur accord est envoyée, jamais un journal
  verrouillé.

### Serveurs MCP (C4b.2)

- **Outils toujours confirmés** : un outil d'un serveur MCP est une écriture pour Inkoi, quoi qu'il annonce
  (`ai_tools::mcp_catalog`) ; il ne part qu'après « Autoriser », et chaque appel est journalisé.
- **Programmes locaux (stdio)** : lancés sur l'appareil avec les droits de l'utilisateur, sans interpréteur de commandes
  (aucun argument n'est interprété), arrêtés en fin de session. Inkoi ne lance que les commandes saisies dans les
  réglages ; l'aide et l'écran de réglages rappellent de n'ajouter que des serveurs de confiance.
- **Secrets** : jeton HTTP et valeurs des variables d'environnement au trousseau du système, jamais en base ni rendus à
  l'interface.
- **Aucune capacité cliente** : Inkoi ne déclare ni échantillonnage, ni racines, ni questions ; un serveur ne peut donc
  ni faire appeler un modèle, ni lire des fichiers par Inkoi. Ses demandes reçoivent « méthode inconnue » (sauf `ping`).

### Serveur MCP d'Inkoi (C4b.3)

- **Désactivé par défaut** : sans `enabled` dans `mcp.json` (Réglages › IA), `inkoi --mcp` refuse de démarrer.
- **Lecture seule** : connexion SQLite `query_only`, aucun outil d'écriture ; le serveur ne migre jamais la base.
- **Journal verrouillé jamais exposé** : une entrée scellée est retirée de chaque réponse (liste, recherche, tâches)
  par sa colonne `content`, même si un index en gardait une trace ; sa lecture répond « page introuvable ».
- **Espaces choisis** : seules les pages des espaces cochés sont visibles ; un autre espace demandé est refusé.
- **Local** : transport stdio seulement, lancé par l'assistant de l'utilisateur sur le même appareil ; aucun port ouvert.

## Alertes connues sur les dépendances

Alertes de Dependabot, `npm audit` ou `cargo deny check advisories` qui restent ouvertes, et pourquoi (relevé du
29 décembre 2026). À retirer d'ici dès qu'un correctif existe.

- **`nanoid` 2** (par `hunspell-asm`, correcteur d'orthographe) : tailles de `nanoid` non entières, nulles ou
  négatives. La bibliothèque n'appelle que `nanoid(45)`, une constante, pour nommer un fichier en mémoire. `nanoid` 3
  n'exporte plus la même fonction : la forcer casserait le correcteur.
- **`quick-xml` 0.38** (RUSTSEC-2026-0194 et 0195, par Typst › `citationberg`) : lecture très lente ou gourmande d'un
  XML piégé. Ce chemin lit les styles de citation ; l'export en livre n'en fait lire aucun à Typst. À corriger par une
  version de Typst.
- **`chrono`** (RUSTSEC-2026-0543) : plus maintenu, sans faille annoncée ni remplaçant direct.
