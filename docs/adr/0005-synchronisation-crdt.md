# 0005. Synchronisation : fusion bloc par bloc avec Yjs (`yrs`)

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 3 (synchronisation)

## Contexte

`notylus-sync` fusionne **page par page**. Deux modifications concurrentes d'une même page
donnent une gagnante (la plus récente) et une copie « (version en conflit) ».

C'est sûr, mais pénible dès que l'on écrit sur deux appareils, par exemple un document au bureau
et une annotation sur iPad (ADR 0009). Le chiffrement, l'écriture par appareil et les vecteurs de
versions sont solides et réutilisables.

## Options

|                                                     | Rester à la page | **Yjs / `yrs`**                                                                                    | Loro                                                                  |
| --------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Granularité                                         | Page             | Caractère, bloc, élément de liste ou de map                                                        | Idem, plus l'historique et les déplacements d'arbres natifs           |
| Éditeur                                             | —                | **`y-prosemirror` officiel**, extension TipTap `Collaboration` (MIT), annuler et rétablir partagés | `loro-prosemirror` (communautaire), pas d'extension TipTap officielle |
| Rust                                                | —                | `yrs` (MIT), format binaire compatible avec `yjs`                                                  | Cœur écrit en Rust (MIT), le même code en WASM pour le JS             |
| Maturité                                            | —                | Très large adoption, format stable depuis des années                                               | Format stable depuis la 1.0 (octobre 2024), écosystème plus jeune     |
| Poids côté interface (ordre de grandeur, à mesurer) | 0                | `yjs` : quelques dizaines de Ko gzip                                                               | module WASM de l'ordre du Mo                                          |
| Carnets, diagrammes, bases                          | —                | `Y.Map` / `Y.Array`                                                                                | Idem, plus `MovableList` et `Tree`                                    |
| Coût                                                | 0                | Élevé (refonte du format du coffre)                                                                | Élevé, plus l'intégration de l'éditeur                                |

## Choix proposé : Yjs (`yjs` côté interface, `yrs` côté cœur), par étapes

1. **Documents d'abord** (phase 3) : l'état de chaque document est un `Y.Doc` (`y-prosemirror`).
   Le cœur garde le **dernier JSON ProseMirror dérivé** pour l'index, les relations et les exports.
   Les exports ne changent donc pas.
2. **Format du coffre v2** : par appareil, un **journal de mises à jour Yjs** chiffrées
   (`devices/<id>/docs/<HMAC>/<seq>.enc`) plus des **instantanés** périodiques qui compactent le
   journal. Le chiffrement (XChaCha20-Poly1305, clé dérivée par Argon2id) et le principe
   « un appareil n'écrit que chez lui » sont conservés. Les vecteurs de versions restent pour les
   pages non CRDT.
3. **Puis** carnets (un tracé = un élément de `Y.Array`, ajout et suppression sans conflit),
   diagrammes et lignes de bases (`Y.Map` par ligne), au fil des phases 4 à 7.
4. **Migration** : le premier passage v2 transforme chaque page en mise à jour initiale. Les
   appareils v1 voient un coffre « format 2 » et demandent la mise à jour, sans écraser.

## Conséquences

- Fin des copies en conflit pour les documents. Le dernier écrivain ne gagne plus que pour les
  métadonnées simples (titre, place), selon une règle explicite.
- Les journaux de mises à jour grossissent : on compacte à partir de N mises à jour ou de X Ko.
  Le test de performance porte sur un document de 2 000 blocs et 10 000 mises à jour.
- Le chiffrement porte sur des mises à jour binaires et non plus sur des pages JSON :
  `docs/SYNC-FORMAT.md` sera tenu à jour comme le fait Kagiryu pour son format de coffre.
- Réexaminer Loro si `loro-prosemirror` obtient une intégration TipTap officielle **avant** le
  début de la phase 3. Le coût de bascule est alors limité, parce que le format du coffre v2
  stocke des « mises à jour opaques ».

## Complément (5 décembre 2026, #592) : blocs déplacés

**Constat.** Yjs ne déplace pas : un bloc déplacé (glisser, Tab, Maj + Tab, monter, descendre,
« Transformer », annulation, écriture hors de l'éditeur) est supprimé puis réécrit ailleurs, dans
un nouvel élément. Ce qu'un autre appareil tape au même moment dans l'ancien élément y reste, et
disparaissait à la fusion.

**Un déplacement qui garde l'élément Yjs ne tient pas.** `yjs` 13 n'a ni opération de déplacement,
ni moyen de rattacher un type déjà intégré à un autre parent. `yrs` sait déplacer dans un tableau
(`move_to`), mais écrit pour cela un contenu que `yjs` ne lit pas : l'éditeur ne lirait plus le
document, et les versions d'avant non plus (ADR 0020 §7). Enfin `y-tiptap` écrit lui-même les
transactions de l'éditeur : il recrée tout nœud déplacé, et entre deux voisins de même type il
réécrit les textes sur place. Garder l'élément demanderait de remplacer cette liaison.

**Choix : un registre des déplacements et le report de la frappe à la fusion.**

- **Ce qui est synchronisé en plus** : une carte `moves` à la racine du `Y.Doc`, une entrée par
  déplacement. Clé : `<source>/<client>:<début>`, l'identifiant Yjs (`client:horloge`) de l'élément
  ou du texte dont le contenu part, puis l'écriture qui le déplace (son client, son horloge de
  début). Deux déplacements du même type ont deux clés : aucun n'écrase l'autre. Valeur : `to`
  (celui qui le remplace), `by` (l'écriture : client, horloges de début et de fin), `known` (par
  client Yjs, l'horloge que l'auteur du déplacement connaissait) et, pour un texte, `src` (d'où
  vient chaque caractère de la copie : des suites de cinq nombres, client et horloge du caractère
  dans la copie, client et horloge de celui qu'il recopie, longueur). Le cœur, qui note plusieurs
  blocs d'un coup, range `known` une fois sous la clé `@client:début`. Rien d'autre ne change dans
  le document. Le coffre est une donnée reçue : les deux moitiés lisent une entrée par la même
  règle, tenue par une table commune (`ymove_entries.json`). Un identifiant s'écrit en chiffres,
  sans zéro de tête, client d'au plus 53 bits et horloge d'au plus 32 ; une entrée abîmée (clé
  d'une autre forme, `to` illisible, `by` illisible ou qui contredit sa clé) est ignorée ; dans
  `known`, un client ou une horloge illisible est lu comme inconnu de l'auteur (une frappe peut
  être reportée deux fois, jamais perdue) ; un `src` illisible (nombre hors bornes, suite qui
  sortirait des horloges de Yjs) est écarté, l'entrée reste mais ne règle plus aucun doublon.
  Aucun calcul sur une horloge reçue ne peut déborder. Un témoin de retrait se lit de même : ses
  deux identifiants s'écrivent comme ceux d'une clé d'entrée, sinon la clé n'en est pas un.
- **Témoin de retrait** : la clé `!<source>/<client>:<horloge>` (valeur `1`), écrite avec le
  retrait d'un exemplaire perdant par l'appareil qui le retire. Une suppression Yjs ne porte pas
  d'horloge : sans lui, le retrait pourrait arriver seul, dans une mise à jour qui n'apporte rien
  au registre, et ne réveiller personne. Avec lui, l'appareil qui avait gardé l'exemplaire revoit
  le doublon en recevant le retrait.
- **Qui écrit le registre** : l'appareil qui déplace. L'éditeur (`blockMoves.ts`) apparie, après
  chaque transaction locale, les types supprimés et les types créés de même contenu, descendants
  compris, et les textes réécrits sur place. Le cœur (`ymove.rs`) note les blocs qu'une écriture
  hors de l'éditeur fait vraiment changer de place : un bloc resté identique à sa place relative
  garde son élément (plus longue sous-suite commune des blocs identiques, exacte jusqu'à 256
  blocs changés de chaque côté), il n'est ni supprimé, ni réécrit, ni noté.
- **Qui reporte** : l'appareil qui a tapé, à la fusion du déplacement, pour ses propres frappes
  seulement (deux appareils qui reporteraient la même frappe la doubleraient). Est reporté ce qui
  était en vie dans l'ancien élément et que l'auteur du déplacement ne connaissait pas (`known`) :
  texte tapé, blocs ajoutés dans un conteneur déplacé. Un élément écrit par un autre appareil, que
  l'auteur du déplacement ne connaissait pas, est reporté par son auteur ; s'il porte aussi une
  unité de cet appareil (une frappe, un report déjà fait), cet appareil le reporte aussi, en
  entier : son auteur le reportera peut-être sans elle, s'il ne l'a pas encore reçue. Le bloc peut
  rester en double, rien n'est perdu. Les fusions de l'application se font dans le
  cœur (`apply_remote_doc`) ; l'éditeur applique la même règle à ce qui serait fusionné dans son
  `Y.Doc`. Le report est une modification locale : il part au passage suivant. Le registre n'est lu
  que si la mise à jour reçue lui apporte une entrée : une fusion qui ne déplace rien ne le
  parcourt pas. Il pèse dans l'état comme tout contenu (environ 64 octets par entrée), et une
  fusion charge l'état : mesures dans `docs/PERFORMANCE.md`.
- **Le même bloc déplacé des deux côtés** : deux entrées de la même source, qu'aucune ne suit
  (`known` de l'une ne couvre pas l'écriture de l'autre). Tout appareil qui les voit toutes les
  deux désigne le même exemplaire gagnant (le plus grand client, puis l'écriture la plus tardive)
  et règle le doublon à la fusion même, avant qu'il ne s'affiche : chacun reporte dans le gagnant
  ce qu'il a écrit dans l'autre exemplaire, puis l'autre est retiré. Personne n'attend l'auteur de
  l'exemplaire perdant, et un retrait fait par deux appareils ne retire qu'une fois. Ce que la
  copie perdante a recopié se suit caractère par caractère (`src`) : une frappe que seul le
  perdant connaissait est reportée par son auteur, et par lui seul. Le retrait ne laisse rien de
  vide : l'élément de liste, la liste ou l'enveloppe écrite par le même déplacement partent avec
  l'exemplaire ; dans un conteneur qui existait avant, il laisse un paragraphe vide. **Dans le
  doute, les deux exemplaires restent** (aucun texte n'est retiré) : exemplaire perdant déjà
  déplacé de nouveau ou dont un texte a été réécrit sur place depuis, bloc transformé d'un côté
  (seul le texte est en double), rencontre d'un texte réécrit sur place et d'une copie neuve,
  contenus différents passés par le même texte (deux voisins échangés sur place, puis l'un d'eux
  déplacé), provenance illisible.
- **Un retrait ne laisse jamais un autre appareil sans report.** Le doute d'un appareil n'annule
  pas le retrait décidé par un autre, qui en savait moins (il n'avait pas reçu le déplacement
  suivant). Quand l'exemplaire perdant arrive retiré, ce qu'il portait de cet appareil ne reste
  pas dans le doute : une frappe faite dans un texte seul en double rejoint le gagnant ; tout le
  reste (une frappe dans un exemplaire gardé dans le doute, le contenu d'un autre bloc arrivé par
  une réécriture sur place, un saut de ligne) est **reposé** avec l'exemplaire, à sa place, tel
  qu'il était, avec l'élément de liste ou l'enveloppe retirés avec lui. Ce qui est reposé est noté
  au registre comme un déplacement de l'exemplaire retiré (`known` : tout l'état d'avant la
  fusion, des deux côtés) : la frappe d'un troisième appareil le
  suit par le report ordinaire, deux appareils qui reposent le même exemplaire sont départagés
  comme tout doublon, et un exemplaire déjà reposé par un autre n'est pas reposé deux fois. Le
  doublon revient, rien n'est perdu. La règle vaut que le retrait arrive avec le déplacement ou
  après lui, dans une mise à jour à part (le journal du coffre s'applique mise à jour par mise à
  jour) : son témoin l'accompagne toujours. Une suppression voulue reste une suppression : rien
  n'est reposé dans un conteneur que l'utilisateur a supprimé.
- **Ce qu'un appareil écrit dans un conteneur que l'autre remplace ou retire au même moment suit
  le contenu.** Trois cas, trouvés en livrant chaque mise à jour à part, comme le journal du
  coffre, et rejoués ainsi par les deux moitiés (cas « en file » de `ymove_cases.json`) :
  - _conteneur recréé_ : pour y poser un élément, l'éditeur réécrit parfois une liste entière. Le
    registre apparie ses enfants, pas elle. À la réception, une liste supprimée dont les enfants
    sont partis dans une seule liste neuve du même type, écrite par le même déplacement, est lue
    comme déplacée vers elle : ce que cet appareil y avait posé (un bloc déposé, un élément) est
    reporté dans la neuve. Des enfants partis dans plusieurs conteneurs neufs désignent le premier
    que l'écriture a posé, le même pour tous les appareils. Quand aucun enfant ne relie l'ancien
    au neuf (le seul bloc d'un encadré en sort, et l'éditeur réécrit l'encadré à côté de l'ancien
    autour d'un paragraphe vide), le remplaçant est le conteneur du même type que la même écriture
    a posé tout contre l'ancien, sans rien d'autre entre eux. Un conteneur encore là, d'un autre
    type ou écrit par une autre écriture n'est jamais pris pour un remplaçant ;
  - _arrivé mort_ : un déplacement dont la destination est posée dans un conteneur déjà supprimé
    ici (la liste que cet appareil vient de recréer) ne laisse nulle part où reporter. La source
    est reposée à sa place avec ce que cet appareil y avait écrit ; l'exemplaire de l'autre
    appareil arrive par la règle précédente. Le bloc peut rester en double, la frappe n'est pas
    perdue. Si cette source est l'exemplaire gagnant d'un bloc dont cet appareil a retiré le sien
    (son témoin est au registre), elle est reposée en entier : un élément sorti de sa liste puis
    redéposé à sa fin, pendant que l'autre appareil recrée la liste, arrive là-bas en deux mises à
    jour ; la sortie fait retirer l'exemplaire de la liste neuve, le dépôt arrive dans l'ancienne.
    Sans cela, le bloc n'aurait plus d'exemplaire nulle part (#592, troisième relecture) ; il
    revient là où la sortie l'avait mis, hors de la liste. Seul un type réécrit est reposé ainsi
    (un bloc de premier niveau) : un élément de liste dont le texte a été réécrit sur place ne
    l'est pas (voir les limites). Un type supprimé ensuite par son auteur n'est pas « arrivé
    mort » : c'est une suppression voulue, et rien n'est reposé dans un conteneur qu'il a
    supprimé. Sauf quand ce type est arrivé dans un conteneur déjà supprimé ici : Yjs ne garde
    rien d'un type posé dans un conteneur effacé et ne dit pas qui supprime, cet appareil ne peut
    pas savoir que l'auteur l'a supprimé ensuite (voir les limites) ;
  - _enveloppe retirée_ : l'appareil qui retire un exemplaire perdant retire avec lui l'élément de
    liste et la liste qu'il laisserait vides. Si un autre appareil y avait posé autre chose
    entre-temps, celui-ci la repose avec ce contenu, sans l'exemplaire, à l'arrivée du témoin.

  Et un quatrième, du même ordre : une frappe qui a quitté un texte resté en place avec un autre
  déplacement de ce texte (elle est dans sa provenance) n'a jamais été reportée ; sa copie faite
  ailleurs n'est donc pas retirée comme le double d'un report.

- **Local, jamais synchronisé** : la table `doc_clients` retient les clients Yjs de cet appareil
  (ses éditeurs, les écritures du cœur dans un document). Elle seule dit qu'une frappe est d'ici :
  ce que le coffre n'a pas encore n'en est pas la preuve (une frappe reçue d'un autre appareil
  n'y est plus dès que cet appareil oublie ce que le coffre a reçu).
- **Format figé** : la forme des clés et des valeurs est celle-ci à partir de la fusion de #592
  (entrées, `@client:début`, témoins `!source/client:horloge`). Un champ de plus dans une valeur
  reste lisible par cette version ; une autre forme de clé est ignorée par elle.

**Compatibilité (ADR 0020 §7).** Une version d'avant ignore la carte `moves` et la garde en
réécrivant le document : rien n'est perdu de ce qu'elle lit ou écrit. Elle ne note pas ses
déplacements et ne reporte pas ses frappes : entre elle et un appareil à jour, la perte reste celle
d'avant, jusqu'à sa mise à jour.

**Limites.**

- Ne sont pas reportés : une suppression ou une mise en forme faite dans l'ancien élément (un
  texte retiré là-bas peut rester), un attribut changé (case cochée). Un bloc dont une écriture
  hors de l'éditeur change le contenu n'est pas suivi.
- Doublon gardé, sans perte, dans les cas de doute listés plus haut, et quand un exemplaire
  retiré par un appareil qui en savait moins, ou une source dont le contenu est arrivé mort, est
  reposé.
- Le bloc déplacé des deux côtés, puis **l'exemplaire gagnant supprimé par celui qui n'a vu que
  lui** pendant que l'autre appareil réglait le doublon : la suppression l'emporte, le bloc est
  supprimé partout (son texte reste dans les versions de la page). De même à trois appareils : le
  troisième règle le doublon, l'auteur de l'exemplaire gagnant le supprime sans avoir rien reçu,
  l'autre tape dans le sien ; au repos le bloc et cette frappe sont perdus, alors que sans le
  règlement l'exemplaire perdant serait resté avec elle. De même quand l'exemplaire gagnant est
  **vidé** au lieu d'être supprimé (mis en citation puis supprimé : la citation garde un
  paragraphe vide) : il compte comme gardé, l'exemplaire de l'autre est retiré, le bloc est
  perdu. Et à deux appareils, une frappe faite dans l'exemplaire perdant, reportée dans le
  gagnant que son auteur supprime au même moment, part avec lui (elle reste seule dans un
  paragraphe quand le gagnant était un élément de liste). Fixés par des essais.
- **Conteneur recréé ou retiré par l'autre appareil** (règle plus haut) : rien n'est perdu de ce
  que les essais et la recherche aléatoire éprouvent (hors l'exemplaire gagnant arrivé mort,
  plus bas), mais le bloc peut rester en double : quand
  sa source est reposée avec une frappe, et quand un élément écrit par un appareil, où un autre
  avait écrit, part avec un conteneur qu'un troisième recrée sans le connaître (les deux le
  reportent dans le conteneur neuf). Ce qui est reporté dans un conteneur neuf n'est pas noté au
  registre : ces deux exemplaires ne se règlent pas comme un doublon. Une liste changée de type (liste de tâches)
  pendant qu'un bloc y entre ailleurs n'est pas suivie : le bloc part avec l'ancienne liste, comme
  avant #592 (un élément de liste n'a pas sa place dans une liste de tâches).
- **Exemplaire gagnant arrivé mort après un doublon** (quatrième relecture, fixé par des essais et
  par des fusions partagées avec le cœur). Le même bloc déposé des deux côtés ; l'appareil perdant
  retire le sien et supprime un encadré ; le gagnant, sans rien recevoir, y dépose le bloc.
  - S'il le supprime ensuite (ou supprime l'encadré), le bloc **revient** chez le perdant, puis
    partout : la repose en entier ne voit pas la suppression (règle « arrivé mort »). Rien n'est
    perdu, mais une suppression voulue ne tient pas.
  - Si l'exemplaire gagnant est un **élément de liste**, le bloc est **perdu** : sorti de son
    élément, son paragraphe a été réécrit sur place, la source arrivée morte est un texte resté
    là, et rien n'en est reposé. Sans l'extension, l'exemplaire du perdant serait resté. C'est
    une perte que l'éditeur d'avant #592 n'a pas, à deux appareils ; à trois appareils, de même
    quand le gagnant est celui qui a déposé dans la liste. La couvrir demande de reposer aussi un
    texte réécrit sur place, ce qui étendrait le cas précédent aux éléments de liste : laissé à
    une décision.
- **Une frappe reportée, puis le bloc joint au précédent par l'auteur du déplacement** (Retour
  arrière en tête du bloc, sans avoir reçu le report) : Yjs réécrit le texte joint, la frappe
  arrivée dans l'ancien bloc part avec lui, et elle est perdue ; sans l'extension, elle restait
  seule dans l'ancien conteneur. C'est la limite de Yjs sur la réunion de deux paragraphes,
  rendue visible par le report (environ 1 % des suites tirées avec ce geste). Fixé par des essais,
  dans les deux ordres d'identifiants.
- **Deux voisins échangés sur place puis remis, une frappe entre les deux, un bloc déposé de chaque
  côté** (trouvée par la recherche aléatoire de la quatrième relecture, déjà là avant la troisième).
  Un appareil échange deux paragraphes voisins, tape dans l'un, les remet en place et dépose l'autre
  dans une liste ; le second, sans rien recevoir de la fin, a déposé le premier dans la même liste.
  Les échanges réécrivent les textes sur place, et la frappe part avec le texte que le report ne
  suit plus : elle est perdue, à deux appareils, quand le second gagne l'ordre des identifiants ;
  sans l'extension, elle reste. La couvrir demanderait de suivre une suite d'échanges sur place :
  laissé à une décision. Fixé par un essai et par une fusion partagée avec le cœur.
- **Un saut de ligne tapé dans un bloc que l'autre appareil échange sur place avec son voisin** :
  la frappe suit le texte, mais le saut de ligne et ce qui le suit sont d'autres enfants du
  paragraphe, que l'échange ne déplace pas ; ils restent dans l'autre bloc. Rien n'est perdu. Fixé
  par un essai.
- **Écriture hors de l'éditeur de plus de 256 blocs changés d'un coup** : la série de blocs
  gardés en place n'est plus la plus longue possible quand des blocs identiques se répètent
  (paragraphes vides) ; un bloc de plus peut être réécrit et noté déplacé. En dessous, elle est
  exacte.
- **Trois appareils, un déplacement reçu avant la mise à jour dont il dépend** (le bloc est déposé
  à côté d'un bloc qu'un troisième appareil vient de créer, et l'appareil qui a tapé ne connaît
  pas encore ce bloc) : Yjs applique la suppression tout de suite et garde la copie en attente ;
  quand elle arrive, l'ancien élément n'est plus lisible et la frappe est perdue. De même si
  l'entrée du registre arrivait dans une autre mise à jour que le déplacement. Fixé par un essai.
- **Annuler (Ctrl+Z) un déplacement après qu'un autre appareil y a reporté une frappe** : le bloc
  revient à sa place sans la frappe, qui reste où elle a été reportée, seule dans un paragraphe
  (`encadré(Encadré, « modifié ») Texte Fin`). Fixé par un essai.
- **Une base copiée sur une seconde machine** emporte `doc_clients` : les deux machines se croient
  l'auteur des frappes d'avant la copie et les reportent toutes les deux (frappe doublée, rien de
  perdu). Fixé par un essai.
- **Une frappe faite avant la mise à jour qui apporte `doc_clients`, et pas encore publiée** : son
  client Yjs n'a jamais été noté. Si un déplacement concurrent arrive ensuite, elle n'est pas
  reportée : la perte est celle d'avant #592, pour cette fenêtre seulement.
- Sur un appareil qui n'a pas tapé, une frappe arrivée dans un texte vidé sur place s'y lit
  jusqu'à ce que son auteur la reporte.
- Le registre grossit d'une ou deux entrées par bloc réellement déplacé (le bloc, son texte et la
  provenance de ses caractères), d'un témoin par appareil qui retire un doublon, et n'est pas
  compacté.

## Complément (8 décembre 2026, #638) : pages touchées par #635

**Constat.** Avant #637, la première écriture de chaque ouverture d'une page par l'éditeur (le paragraphe vide
ajouté en fin de document, horloge 0 d'un nouveau client Yjs) n'était jamais enregistrée ; les suivantes du même
client l'étaient. Yjs (l'éditeur) n'intègre les structures d'un client que dans l'ordre de ses horloges et laisse
toute la suite en attente ; yrs (le cœur) en intègre une partie par-dessus le trou ; le contenu JSON de la page porte
tout. La garde de #637 empêche de nouvelles pertes, elle ne répare pas les pages déjà touchées.

**Décision de l'auteur : réparation automatique, une fois, précédée d'une sauvegarde** (option D de l'analyse de
#637). Pour chaque client touché, l'horloge 0 est comblée par une structure effacée (GC) de longueur 1 :
`01 01 <client> 00 00 01 00` en encodage v1. Ses octets ne dépendent que du client : tout appareil qui comble le
même client écrit les mêmes, Yjs et yrs les fusionnent sans divergence, et le comblement se publie comme une mise à
jour ordinaire. Les appareils qui n'avaient reçu que les structures en attente sont réparés en le recevant.

**Règles retenues (`crates/inkoi-core/src/ygaps.rs`, `inkoi-sync`).**

- Seul le trou exact `[0, 1)` est la signature de #635 ; une page qui en a un autre est laissée telle quelle.
- Seuls les clients de cet appareil sont comblés : ceux de `doc_clients`, et ceux dont aucun journal d'un autre
  appareil ne porte de structure pour ce document (l'écriture qui attend n'est jamais arrivée par le coffre). Un trou
  d'un client étranger peut être une structure pas encore reçue ; un GC publié l'effacerait partout, et un appareil
  qui avait la vraie structure en garderait une autre sous le même identifiant. Limite : un appareil qui tient le
  même trou republie le client à chaque envoi ; une page touchée où un autre appareil a écrit depuis reste donc
  telle quelle partout (dit une fois). Un critère qui la répare quand même est laissé à une décision.
- Rien n'est effacé en silence : une page où le comblement effacerait quelque chose (ce que yrs garde en attente
  avant le comblement dépend du paragraphe perdu : texte tapé dedans, bloc posé contre lui) est laissée telle
  quelle. Son texte reste dans le contenu JSON de la page. Le reprendre par une écriture hors de l'éditeur
  (`replace_update`) est laissé à une décision : aucune page de la base de l'auteur n'est dans ce cas.
- Une fois, au premier passage de synchronisation après la mise à jour (le coffre est ouvert : il faut lire les
  journaux des autres appareils), après une sauvegarde de la base et en une transaction, avec une version
  « Avant une réparation » de chaque page. Le nombre de pages réparées et de pages laissées est dit une fois.

**Conséquences.** Les modifications qui attendaient reviennent dans l'éditeur, dans le cœur et dans le contenu de la
page. Le paragraphe vide perdu ne revient pas (l'éditeur en rajoute un s'il le faut). Un appareil sans coffre ne
juge rien : ses pages touchées restent telles quelles. Le format du coffre ne change pas.
