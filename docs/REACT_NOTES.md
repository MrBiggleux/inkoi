# Notes React pour un développeur Angular

Repères pour lire (et faire évoluer) le code d'Inkoi quand on vient d'Angular / AngularJS.

| Angular                        | React (dans ce dépôt)                                    | Exemple                        |
| ------------------------------ | -------------------------------------------------------- | ------------------------------ |
| Composant + template           | Fonction qui retourne du JSX                             | `src/app/Sidebar.tsx`          |
| `@Input()`                     | Props (paramètre de la fonction)                         | `PageHeader({ page })`         |
| `@Output()` + `EventEmitter`   | Callback passée en prop                                  | `onChange` de `Segmented`      |
| Service injectable (singleton) | Store Zustand (`create(...)`) utilisé via un hook        | `src/store/workspace.ts`       |
| `ngOnInit` / `ngOnDestroy`     | `useEffect(() => { …; return () => cleanup }, [deps])`   | `PageView.tsx`                 |
| `ChangeDetection`              | Re-rendu quand l'état (`useState`) ou les props changent | —                              |
| `ViewChild`                    | `useRef`                                                 | canvas de `NotebookEditor.tsx` |
| Pipe pur                       | Calcul mémoïsé avec `useMemo`                            | filtre de `CommandPalette.tsx` |
| Lazy loading de module         | `React.lazy` + `<Suspense>`                              | éditeurs dans `PageView.tsx`   |
| `*ngIf` + animations           | `{cond && <X/>}` dans `<AnimatePresence>` (Motion)       | `SettingsDialog.tsx`           |
| `InjectionToken` + `useClass`  | Module `backend` choisi au chargement (`await import`)   | `src/lib/backend/index.ts`     |

- **Contexte et portails** : les fenêtres du kit (`Modal`, rendue dans `document.body` par un
  portail) lisent leurs textes par `useKitLabels()` (`src/bestiaire/kitLabels.ts`), fournis une
  fois par `<KitLabels.Provider>` dans `App.tsx`. Un contexte traverse les portails : c'est
  l'arbre React qui compte, pas l'arbre du DOM. Le kit reste ainsi sans dépendance vers l'i18n de
  l'application, comme un `InjectionToken` d'Angular fourni par le module racine.
- **Textes lus au rendu, pas au chargement** : une liste de module (`TEXT_COLORS`, options d'un
  menu) garde un identifiant stable et lit son libellé par `t()` à l'affichage (accesseur
  `get name()` ou fonction `assignedReminders()`). Une constante calculée au chargement du module
  resterait dans la langue du démarrage.
- **Focus mobile (« roving tabindex »)** : dans l'arbre des pages (`PagesPanel.tsx`), une seule
  ligne a `tabIndex={0}`, les autres `-1` ; Tab entre dans l'arbre et en sort d'un coup, les
  flèches déplacent le focus. L'identifiant focalisé est un état ; un `useEffect` appelle
  `.focus()` seulement après une action au clavier (ref `refocus`), pour ne jamais voler le focus
  au clic.
- **Glisser au pointeur** : `useTreeDrag.ts` écoute `pointermove` / `pointerup` sur `window`
  pendant le glisser et lit la cible par `document.elementFromPoint`. Un même code sert la
  souris, le stylet et le doigt (appui long), là où le glisser-déposer HTML5 ne marche qu'à la
  souris.
- **État dérivé plutôt que `setState` dans un effet** (#149, règle `set-state-in-effect` de
  React Compiler). Un effet qui remet un état à zéro quand une prop change provoque un second
  rendu, et il affiche un instant l'ancienne valeur. Quatre remèdes, du plus simple au plus fin :
  1. **Garder la clé avec la donnée** : l'image en échec retient l'adresse qui a échoué
     (`brokenSrc === src`, `LinkCard.tsx`), l'aperçu garde l'adresse qu'il concerne
     (`useLinkPreview.ts`). Une nouvelle adresse repart d'elle-même, sans rien remettre à zéro.
  2. **Calculer pendant le rendu** : « recherche en cours » n'est pas un état, c'est « les
     résultats ne sont pas ceux de la requête affichée » (`useSearch.ts`).
  3. **Ajuster pendant le rendu** quand il faut vraiment un état : comparer à la valeur
     précédente, gardée elle aussi en état, et corriger aussitôt (`ColorPicker.tsx`,
     `floatingMenu.tsx`). React refait le rendu avant d'afficher quoi que ce soit.
  4. **`useTransition` avec une fonction asynchrone** pour un indicateur de chargement :
     `isPending` reste vrai tant que la tâche dure, sans `setLoading(true)` au début
     (`JiraIssueBlock.tsx`, listes et tableaux Jira, blocs Confluence).

  **Piège** de l'état dérivé : une valeur calculée pendant le rendu doit garder son identité tant
  qu'elle ne change pas. `?? []` ou `basicPreview(url)` créent un nouvel objet à chaque rendu ;
  un composant qui le compare (`!==`) ou qui en dépend dans un effet se relance alors sans fin
  (« Too many re-renders », « Maximum update depth exceeded »). Une constante partagée (`NONE`)
  ou un `useMemo` règlent la question ; `hooks.identity.test.tsx` le vérifie.

  Et pour lire la dernière version d'une valeur dans un effet sans le relancer, `useEffectEvent`
  (`useHotkey`) ; pour « maintenant » pendant le rendu, une source extérieure lue par
  `useSyncExternalStore` (`useNow.ts`), jamais `Date.now()` directement.

## Pièges classiques

- **Les dépendances de `useEffect`** : tout ce qui est lu dans l'effet doit figurer dans le tableau, sinon
  l'effet travaille avec des valeurs périmées (« stale closure »). `useDebouncedCallback` (`src/lib/hooks.ts`)
  contourne le problème en gardant la dernière fonction dans une `ref`.
- **Ressource créée par un effet** (`DocumentEditor.tsx`, #101) : l'effet crée le `Y.Doc`, lance son chargement et
  le détruit dans sa fonction de nettoyage ; un drapeau `cancelled` ignore la réponse d'un chargement devenu inutile.
  En mode strict, React monte, démonte puis remonte le composant en développement : sans ce drapeau, le premier
  chargement remplirait un document déjà détruit. C'est l'équivalent d'un `ngOnInit` / `ngOnDestroy` réunis.
- **Sélecteurs Zustand** : `useWorkspace((s) => s.pages)` ne re-rend que si `pages` change ; `useWorkspace()`
  sans sélecteur re-rend à chaque modification du store.
- **`key`** : changer la `key` d'un composant le recrée entièrement — pratique pour réinitialiser un éditeur
  quand on change de page (`<motion.article key={page.id}>`).
- **React 19** : `ref` est une prop ordinaire, `forwardRef` n'est plus nécessaire (`slashCommands.tsx`).
- **`memo` + `useCallback`** : une ligne mémorisée (`TreeNode` de `NotionImportDialog.tsx`) ne se redessine pas tant
  que ses props sont les mêmes ; encore faut-il que les rappels passés le restent : `useCallback(fn, [])` garde la même
  fonction d'un rendu à l'autre (sinon, une nouvelle flèche à chaque rendu redessine tout l'arbre).
- **Fenêtre ouverte par un état** : pas de service de dialogue comme `MatDialog`. Le composant garde le résultat
  dans un `useState` et affiche `{report && <NotionReportDialog … onClose={() => setReport(null)} />}` : fermer,
  c'est remettre l'état à `null` (`DataSettings.tsx`).
- **Erreurs du moteur** : une commande Tauri rejette un objet `{ code, subject?, detail? }`, pas une `Error`.
  `String(e)` affiche alors `[object Object]` : passer par `describeError(e)` (`src/lib/backend`).
- **`await` au niveau du module** (`backend/index.ts`) : tout module qui importe `backend` attend que le moteur
  soit chargé. `tauri.ts` et `demo.ts` ne doivent donc rien importer qui importe `backend` à son tour, sinon les
  deux modules s'attendent mutuellement et l'application reste blanche ; charger ces modules par `await import`
  au moment de l'appel.
- **Source externe** (préférences du système, `matchMedia`) : `useSyncExternalStore` plutôt qu'un `useState`
  rempli dans un `useEffect` (`features/theme/useSystemContrast.ts`), comme un `fromEvent` RxJS.
- **Ref « dernière version »** : une fonction recréée à chaque rendu (`load` de `JiraIssueBlock.tsx`) est
  copiée dans une ref par un `useEffect` sans tableau de dépendances ; un abonnement durable appelle
  `ref.current()` et n'a pas à se réinscrire à chaque rendu. Écrire la ref pendant le rendu est refusé par
  `react-hooks/refs`.
- **Regrouper des appels** (`fetchJiraIssue`, `src/lib/jira.ts`) : chaque bloc demande son ticket comme s'il
  était seul ; un minuteur de quelques millisecondes réunit les demandes en une requête, puis chaque promesse
  reçoit sa part. C'est le « DataLoader » de GraphQL, ou un `bufferTime` RxJS suivi d'un `mergeMap`.
- **Liste virtualisée** (`JiraListView.tsx`, `useVirtualizer` de `@tanstack/react-virtual`) : seules les lignes
  visibles existent dans la page, placées par `transform`. Le focus reste sur le conteneur
  (`aria-activedescendant`), car une ligne focalisée disparaîtrait en sortant de l'écran. Proche du
  `cdk-virtual-scroll-viewport` d'Angular.
- **« Roving tabindex »** (`JiraBoardView.tsx`) : une seule carte du tableau est atteignable par Tab
  (`tabIndex={0}`), les flèches déplacent le focus. Un tableau de 300 cartes ne coûte donc pas 300 appuis sur Tab.
- **Vue d'un bloc chargée à la demande** (`jiraCollections.tsx`) : le nœud Tiptap est léger, sa vue passe par
  `lazy()` et `Suspense`. Le code n'est téléchargé qu'à la première page qui contient le bloc.
- **Composant contrôlé par un brouillon** (`ConfluenceSettings.tsx`) : le formulaire travaille sur une copie
  (`useState(initial)`), et seul « Enregistrer » la transforme en site. Un champ dérivé (« un site Jira a la même
  adresse ») est recalculé à chaque rendu plutôt que stocké : c'est un getter de composant Angular, pas un état à
  tenir à jour.
- **Historique d'annulation dans une ref** (`DiagramEditor.tsx`) : la pile des états passés ne s'affiche
  pas, elle vit donc dans un `useRef` et ne provoque aucun rendu. Un glisser envoie des dizaines de
  changements : seule la première (`gesture.current`) crée une entrée, comme un `debounce` qui ne garde que
  l'état de départ. Les états sont immuables : annuler, c'est remettre l'ancien objet, sans copie profonde.
- **Générique explicite sur un composant** (`StylePanel.tsx`) : `<Select<EdgePath | ''> …>` fixe le type
  quand TypeScript ne peut pas le déduire (valeur vide d'une sélection mixte). Même syntaxe qu'un
  `Select<T>` en C#.
- **Glisser-déposer natif** (`ShapePalette.tsx`, `DiagramEditor.tsx`) : la vignette porte `draggable` et range
  l'identifiant de la forme dans `dataTransfer` sous un type maison ; le canevas accepte le dépôt dans
  `onDragOver` (`preventDefault`) et lit la donnée dans `onDrop`. Pas de bibliothèque : c'est l'API HTML5,
  comme le `cdkDrag` d'Angular sans le CDK.
- **Champ non contrôlé avec `key`** (`portfolio/Viewer.tsx`) : `defaultValue` + `onBlur` enregistre le titre sans
  état React ; `key={item.id}` recrée le champ quand on passe à l'élément suivant, ce qui remet la valeur à jour.
  Plus simple qu'un `useState` resynchronisé par un `useEffect`, et sans rendu à chaque frappe.
- **Écrire en quittant, et au démontage** (`database/RowHead.tsx`) : le titre d'une fiche vit dans un `useState`
  pendant la frappe et n'est écrit dans la base qu'à la perte du focus (`onBlur`), car chaque écriture recalcule les
  lignes visibles. Un champ démonté ne reçoit pas toujours `blur` : le nettoyage d'un effet sans dépendance
  (`useLayoutEffect(() => { return () => écrire(); }, [])`) écrit ce qui reste. Il lit la dernière valeur dans une `ref`
  mise à jour après chaque rendu, sans quoi il verrait celle du premier. `useLayoutEffect` plutôt que `useEffect` :
  voir plus bas « Un composant est nettoyé avant ses enfants ». C'est le `ngOnDestroy` d'Angular, avec la contrainte
  des fermetures en plus.
- **Enfants reçus en `children`** (`app/AppShell.tsx`) : le conteneur de la coque s'abonne à la teinte de la page,
  mais la barre de titre, les panneaux et la page sont créés par `App` et lui arrivent en `children`. Quand la teinte
  change, seul `AppShell` est rendu de nouveau : React retrouve les mêmes éléments et saute leurs sous-arbres. C'est
  la projection de contenu (`<ng-content>`) d'Angular, et un moyen d'éviter un `memo` sur chaque enfant.
- **StrictMode** monte deux fois les composants en développement pour révéler les effets mal nettoyés : c'est
  voulu, pas un bug.

### Lire l'état d'un greffon ProseMirror dans un composant (`useEditorState`)

Le panneau « Relire et corriger » (`features/ai/ReviewPanel.tsx`) lit les propositions rangées dans l'état d'un
greffon de l'éditeur : `useEditorState({ editor, selector: ({ editor }) => reviewState(editor.state) })`. Le composant
ne se redessine que quand la valeur choisie change, comme un `select` + `distinctUntilChanged` sur un store NgRx.
Les décorations (soulignés, extraits barrés) restent dans ProseMirror : React ne dessine que le panneau, jamais le
texte de la page.

### Une décoration ProseMirror qui ouvre une fenêtre React (`editor/richTask.tsx`)

La ligne de détails sous une tâche est du DOM simple créé par une décoration (`Decoration.widget`) : React ne la
dessine pas, et ProseMirror la réutilise tant que sa `key` ne change pas (la clé contient donc les détails affichés).
Un clic dessus écrit dans un petit store Zustand (`useTaskDetailsUi`) ; le composant `TaskDetailsHost`, monté une fois
à côté de l'éditeur, lit ce store et affiche la fenêtre. C'est l'équivalent d'un service Angular partagé entre une
directive et un composant. Piège : une position de document change à chaque frappe, on retrouve donc la tâche par son
identifiant (`findTask`) au lieu de garder sa position.

### Un champ de saisie dans un bloc de l'éditeur (`editor/media.tsx`, légende d'une image)

Un bloc dessiné par React (`ReactNodeViewRenderer`) reçoit son nœud en propriété, mais avec un rendu de retard : la
frappe modifie le document, qui redessine le bloc ensuite. Un champ tenu par la seule valeur du nœud
(`value={node.attrs.caption}`) est donc d'abord remis à l'ancienne valeur, puis à la nouvelle, et le curseur saute en
fin de champ à chaque frappe. Le champ garde sa valeur dans un état local tant qu'il a le focus
(`value={caption ?? node.attrs.caption}`), rendu au nœud à la sortie. Côté Angular, c'est un `FormControl` local dont
on pousse les valeurs vers le magasin, au lieu de lier le champ au magasin lui-même.

Second piège : ProseMirror écoute la souris et le clavier sur tout le document, champs des blocs compris. Sans
`stopEvent` qui les lui retire, un clic dans le champ sélectionne le bloc et rend le focus à l'éditeur, et la touche
tapée remplace le bloc. Tiptap le fait par défaut ; un `stopEvent` écrit à la main (ici pour les fichiers déposés)
doit le refaire.

### Les évènements de `BubbleMenu` ne sont pas ceux de React (`editor/DocumentEditor.tsx`)

La barre de la sélection est un `BubbleMenu` de Tiptap 3. Ses props `onKeyDown`, `onPaste`, `onFocus`… ressemblent à
celles d'un élément React, mais Tiptap les pose lui-même sur l'élément (`addEventListener`) et leur passe un objet
fabriqué par `Object.create(évènementNatif)`. Lire `event.key` ou `event.clipboardData` dessus lève « Illegal
invocation » : l'accesseur natif est appelé sur un autre objet que l'évènement. Seuls `target`, `currentTarget`,
`preventDefault`, `stopPropagation` et `nativeEvent` y sont recopiés ; le reste se lit sur `event.nativeEvent`
(aide `nativeOf`). Le collage remis à l'éditeur (`pasteIntoEditor`, issue 285) était cassé ainsi sans que rien ne
le signale, l'erreur partant dans la console.

Second effet : ces écouteurs sont sur l'élément, donc **avant** ceux de React, qui écoute à la racine. Un
`stopPropagation` posé dans la barre empêche les composants qu'elle contient (menu de couleurs) de voir la touche.
Le gestionnaire de la barre laisse donc passer Échap quand un de ses menus est ouvert. Côté Angular, c'est la
différence entre un `@HostListener` et un `addEventListener` posé à la main dans `ngAfterViewInit`.

Troisième effet : `onFocus` et `onBlur` y deviennent `focusin` et `focusout` (ils remontent des boutons), et Tiptap
ne cache la barre qu'à la sortie de l'éditeur. Une sortie de la barre elle-même (Tab depuis son dernier bouton) se
traite à part (`leaveBar`), en cachant la barre à l'image suivante : la retirer du document pendant `focusout`
fait lever « The node to be removed is no longer a child of this node » à Chromium.

### Un choix qui se nettoie seul : le dériver, pas l'effacer dans un effet

La vue des pièces jointes (M2.3) garde les identifiants choisis dans un état (`chosen`). Après une relecture, certains
ne sont plus orphelins : plutôt qu'un `useEffect` qui retirerait du choix ce qui ne l'est plus (un rendu de plus, et un
instant où l'écran montre un choix faux), le rendu calcule `picked` avec `useMemo`, l'intersection du choix et de ce
qui peut encore être choisi. L'état garde l'intention de l'utilisateur ; ce qui compte est dérivé. Côté Angular, c'est
la différence entre un `subscribe` qui modifie un champ et un `computed()` des signaux.

### Un essai ne parie pas sur l'horloge : il fait avancer le temps lui-même (#569)

Le correctif #569 touche le cœur Rust, mais sa leçon vaut pour les essais de l'interface. Deux essais du compactage
(`crates/inkoi-core/src/storage.rs`) interrompaient SQLite depuis un autre fil, qui appelait `interrupt()` en boucle.
Lancés seuls, ils passaient. Dans la suite complète, sur une machine chargée, le fil n'avait parfois pas la main au
bon moment : 25 échecs sur 60. Attendre plus longtemps n'aurait fait que réduire la probabilité. Le correctif ne
cherche plus le bon moment : c'est SQLite qui déclenche l'interruption, par son gestionnaire de progression, au pas
voulu et à coup sûr.

Côté Vitest, le même pari prend la forme d'une attente fixe : `await sleep(40)`, `wait(30)`, qui supposent que la
machine aura fini dans ce délai. Avec de faux minuteurs, c'est l'essai qui fait avancer le temps :

- `vi.useFakeTimers()` puis `vi.advanceTimersByTime(SIZE_SAVE_DELAY)` dans `features/home/Home.test.tsx` : dix
  flèches au clavier, une écriture aussitôt, puis une seule après le délai, à la milliseconde près ;
- `vi.advanceTimersByTime(FIRST_PAINT_LIMIT - 1)` puis `(1)` dans `app/firstPaint.test.ts`, qui vérifie les deux
  côtés de la limite ;
- `await vi.runAllTimersAsync()` dans `store/ai.test.ts`, qui déroule les minuteurs et les promesses qu'ils
  libèrent (une lecture refaite après un échec).

Un minuteur qui met à jour un état React s'avance dans `act(() => vi.advanceTimersByTime(…))`, sans quoi React
signale une mise à jour hors de `act`. Et `vi.useRealTimers()` se remet dans `afterEach`, pour que l'essai suivant
ne parte pas avec une horloge arrêtée.

Côté Angular, c'est `fakeAsync` et `tick(500)` au lieu d'un `setTimeout` dans l'essai. Un essai qui passe seul et
échoue dans la suite complète trahit presque toujours une course de ce genre. Pour la reproduire, on relance l'essai
en boucle pendant que d'autres tâches occupent tous les processeurs.

### Une règle partagée vit dans un module pur, et le surlignage se rend en morceaux (#520)

La recherche « sans casse, accents ni caractères spéciaux » était recopiée dans une vingtaine de composants
(`text.normalize('NFD')…`), chacun avec ses oublis. Elle vit maintenant dans un module sans React ni état
(`src/lib/fold.ts`), que les composants appellent **pendant le rendu** :

- un sélecteur ne garde en état que ce qui est tapé (`query`) ; la liste filtrée se calcule au rendu
  (`options.filter((o) => foldedIncludes(o.name, foldQuery(query)))`). Ranger la liste filtrée dans un second état,
  mis à jour par un `useEffect`, coûterait un rendu de plus et un instant où les deux se contredisent ;
- `useMemo` ne vient que là où le calcul pèse : le catalogue des emojis replie ses 1 800 noms une fois, au chargement
  (`buildCatalog`), pas à chaque lettre tapée ;
- un passage trouvé ne se surligne pas avec `dangerouslySetInnerHTML` : `findFolded(text, repli)` rend des bornes dans
  le texte d'origine (« coeur » couvre les quatre lettres de « Cœur »), l'extrait arrive avec ces bornes, et
  `Snippet` (`app/CommandPalette.tsx`) rend le texte en morceaux, `avant`, `<mark>trouvé</mark>`, `après`, comme
  autant d'enfants. React échappe le texte ; aucune balise venue du contenu ne passe.

Un module pur se teste sans monter de composant : `fold.test.ts` lit la même suite de cas que le cœur Rust
(`fold_cases.json`), et c'est ce qui tient les deux écritures de la règle égales. Côté Angular, c'est un service sans
état ou un `pipe` pur, et `computed()` pour la liste filtrée ; côté C#, une méthode statique partagée plutôt qu'un
`string.Normalize` recopié.

### Un moteur de dessin vit hors de React, et React ne voit que ce qui change rarement (#618, #620)

Le tableau blanc (`features/whiteboard/`, d'abord son prototype, puis la vraie vue) dessine 20 000 tracés et déplace
la vue à chaque image. Passer la vue par un `useState` redessinerait tout le composant soixante fois par seconde. Le
partage :

- le moteur est une **classe ordinaire** (`engine.ts`) qui tient la vue, les tuiles et le tracé en cours, et
  peint ses canevas dans `requestAnimationFrame`. Le composant la crée dans un `useEffect` (et la détruit au
  nettoyage), la garde dans une ref et lui passe les évènements du pointeur. Le compilateur de React refuse qu'on
  crée un tel objet ou qu'on écrive une ref **pendant le rendu** : tout passe par l'effet ;
- la vue est dans un petit magasin (`ViewStore`, `get` et `subscribe`) ; seuls les boutons du zoom s'y abonnent, par
  `useSyncExternalStore`, pour afficher le pourcentage. Le reste du composant ne se redessine pas quand la vue bouge ;
- React ne reçoit que ce qui change rarement : la liste des post-its à l'écran (`onVisible`, appelée seulement quand
  l'ensemble des régions visibles change). Leur position suit la vue par une transformation CSS que le moteur écrit
  sur la couche, pas par des props ;
- le parent ne reçoit pas le moteur, mais une petite prise (`onProbe` : `painted`, `stats`, `setView`) pour le banc
  de mesure.

Ce que la vraie vue (`WhiteboardView.tsx`, #620) y a ajouté :

- **l'effet possède ce qu'il crée.** Le tableau ouvert (`BoardSession`) et le moteur naissent dans le même
  `useEffect` et y meurent ensemble, puis `setBoard({ session, engine })` les donne au rendu. Un `useState(() => new
BoardSession())` aurait l'air plus simple, mais en développement StrictMode rejoue l'effet : le nettoyage ferme
  le tableau, et le second passage retrouverait un objet déjà fermé ;
- **régler sans recréer.** Les réglages des outils (outil, encre, épaisseur) sont recopiés au moteur dans un
  `useLayoutEffect` sans dépendances, par une méthode (`engine.setTools(…)`). Écrire `board.engine.tools = …`
  serait refusé par le compilateur de React : on ne modifie pas ce qui vient d'un état ;
- **garder un composant monté quand ses données se rechargent.** `PageView` remonte chaque éditeur quand la page est
  relue (`key={id:révision}`), ce qui jetterait la position et le tracé en cours. Pour le tableau, la clé est le
  seul identifiant : le composant reste, reçoit la nouvelle `page` en prop, et un effet la passe au tableau ouvert
  (`session.refresh`). Une clé stable, c'est dire à React « c'est le même, mets-le à jour » ;
- **relier une vue chargée à la demande à la coque, sans charger la vue.** Les onglets Style et Infos lisent un
  petit magasin Zustand (`activeBoard.ts`) que la vue remplit et vide ; ils n'importent ni le moteur ni le modèle,
  qui restent dans leur morceau (`React.lazy`).

Côté Angular, c'est un service hors de la zone (`NgZone.runOutsideAngular`) qui peint, et un `signal` lu par le seul
composant qui affiche le zoom ; côté C#, un contrôle qui dessine dans `OnRender` sans passer chaque image par le
`DataContext`.

### Un état que seule la feuille de style lit n'a pas besoin de React (#704)

L'en-tête de la page posé sur le canevas du tableau blanc s'efface pendant un tracé, et revient ensuite. Le premier
réflexe est un `useState<boolean>` : il redessinerait toute la vue (1 900 lignes de JSX) au début et à la fin de
chaque trait. Or personne, dans React, ne lit cet état : seule la feuille de style s'en sert.

- **Un attribut sur l'élément, posé dans un effet.** `host.dataset.gesture = ''` puis `delete host.dataset.gesture`,
  et la règle `.wb-shell[data-gesture] .wb-head { opacity: 0 }`. React ne connaît pas cet attribut : il ne le
  remet donc pas à zéro au rendu suivant (il ne touche qu'aux attributs qu'il a posés lui-même). Côté Angular, c'est
  `Renderer2.setAttribute` hors de la zone (`NgZone.runOutsideAngular`) plutôt qu'un `[class.x]` lié à un champ.
- **N'écouter que le temps qu'il faut.** L'écouteur `pointermove` n'est posé qu'à l'appui, et retiré dès que le
  geste est reconnu (4 px) : pendant le tracé lui-même, rien d'autre que le moteur ne reçoit les points. Un essai
  le prouve en comptant les rendus d'un composant témoin pendant soixante points : zéro.
- **Un fragment passé en prop reste rendu par son parent.** `PageView` passe l'en-tête à la vue
  (`head={<PageHeader … />}`), qui le pose où elle veut. L'élément est créé par `PageView` : c'est lui qui le
  redessine quand la page change, pas la vue. C'est la projection de contenu d'Angular (`<ng-content>`), avec une
  prop au lieu d'un sélecteur.
- **La mesure reste dans un effet.** La hauteur de l'en-tête se lit par un `ResizeObserver` dans un `useEffect`,
  jamais pendant le rendu ; elle va au moteur (`engine.top`, une classe hors de React) et, pour la seule barre
  flottante, dans un `useState` qui ne change que si la hauteur change.

### Le nettoyage d'un effet ne relit pas la mise en page (#704)

En quittant un tableau blanc, la vue enregistrait « le point du plan au milieu de l'écran ». Elle le calculait dans
le nettoyage de son effet, en relisant la taille du canevas et la hauteur de l'en-tête. Or ce nettoyage tourne quand
React a déjà rendu la page suivante : le canevas a changé de taille, ou n'en a plus. Le point gardé bougeait un peu
à chaque ouverture, sans que personne ait touché à rien.

```tsx
useEffect(() => {
  let kept: SavedView | null = null;
  // Le point est pris quand la mise en page est celle que l'on voit : vue posée, vue qui bouge.
  const take = () => (kept = pointAtCentre(store.get(), engine.size));
  take();
  const unsubscribe = store.subscribe(take);
  return () => {
    unsubscribe();
    if (kept) saveView(pageId, kept); // Écrit ce qui est déjà calculé, ne mesure rien.
  };
}, [pageId]);
```

Astuce React : le nettoyage d'un effet est le pendant de `ngOnDestroy`, mais le DOM qu'il voit n'est plus celui de
son composant « vivant ». Il range, il n'observe pas : ce qu'il doit écrire se calcule avant, au moment où la valeur
change. Même idée pour ce qui arrive après le montage (ici le navigateur d'un livre, lu de façon asynchrone) : une
valeur calculée une fois au montage avec une mesure du DOM est à recalculer quand cette mesure change, tant que
l'utilisateur n'a pas pris la main.

### Un enfant agit avant les effets de son parent : écouter une ressource dès sa création (#635)

Ordre de React au montage : le rendu descend du parent vers les enfants, puis les effets remontent, **ceux des
enfants d'abord** ; `useLayoutEffect` passe avant `useEffect`, mais suit le même ordre. Tout ce qu'un enfant fait en
se montant (son rendu, ses propres effets, une bibliothèque qu'il initialise) arrive donc avant le premier effet du
parent.

`CollaborativeEditor` (`features/editor/DocumentEditor.tsx`) s'abonnait aux mises à jour du `Y.Doc` dans un
`useEffect`. Or l'éditeur écrit déjà dans le `Y.Doc` en se montant : sur une page qui ne finit pas par un paragraphe,
l'extension `trailingNode` en ajoute un, et `y-tiptap` l'écrit pendant la création de la vue ProseMirror. Yjs
n'émet `update` que s'il a un écouteur : cette écriture ne partait jamais. Yjs n'intègre les structures d'un client
que dans l'ordre de ses horloges : à la réouverture, toutes celles qui suivaient, du même client, restaient en
attente faute d'elle, et l'éditeur ne montrait aucune des modifications de la page.

La règle : un écouteur se pose **là où la ressource naît**, pas dans le composant qui l'utilise. Le `Y.Doc` est créé
dans l'effet de `DocumentEditor` ; l'écouteur y est posé tout de suite, et range ce qu'il reçoit dans un tampon
(`Unsaved`). L'effet de l'éditeur ne fait plus que brancher l'enregistrement différé (`notify`) : ce qui a été écrit
avant lui attend la première vraie modification, ce qui fait qu'ouvrir une page sans la toucher n'enregistre rien.
Un essai qui monte le vrai composant (`openWrites.test.tsx`) tient cet ordre, qu'aucun essai de fonction isolée ne
voit.

Côté Angular, c'est la même chose qu'un `subscribe` fait dans le `ngAfterViewInit` du parent alors que l'enfant a
déjà émis dans son `ngOnInit` : un `Subject` simple perd la valeur, il fallait s'abonner à la création ou prendre
un `ReplaySubject`. Côté C#, s'abonner à un évènement après avoir passé l'objet à un constructeur qui le déclenche.

### Une réponse asynchrone porte l'identifiant de ce qu'elle concerne (#646)

`useAwaitsJournal` (`store/workspace.ts`) demande au cœur si une page attend son journal, à l'ouverture et à
chaque révision de la page. La réponse est rangée avec l'identifiant de sa page (`{ id, awaiting }`), et le hook
rend `null` tant que celle de la page affichée n'est pas venue : passer d'une page à une autre ne montre jamais la
réponse de la précédente, sans remise à zéro dans l'effet (qui ferait un rendu de trop). Un `cancelled` posé par
le nettoyage de l'effet écarte une réponse arrivée après coup.

Le `null` compte : l'éditeur de carnet reste éteint (`inert`) sans avis tant que la réponse n'est pas là, et le
diagramme attend pour ne pas monter sa palette puis la retirer. `inert` (React 19, attribut booléen) retire une
zone des clics et du clavier sans la démonter : le carnet garde son défilement et ses pages dessinées, la barre se
grise par une règle `[inert]`. Un dépôt de fichier ou un collage écoutés plus haut (sur la racine ou le document)
ne passent pas par la zone éteinte : ils se gardent à part, par une ref lue à l'évènement.

Côté Angular : un `switchMap` sur l'identifiant de la page annule la requête précédente ; ici, c'est le
nettoyage de l'effet qui joue ce rôle.

### Un attribut absent se rend avec `undefined`, pas avec `false` (#659)

L'indicateur de synchronisation (`SyncIndicator.tsx`) porte un point d'avertissement quand des fichiers du coffre ne
sont pas encore téléchargés. La feuille de style le sélectionne par la présence d'un attribut (`[data-waiting]`), et le
composant l'écrit `data-waiting={waiting > 0 || undefined}`.

- **Pourquoi pas `data-waiting={waiting > 0}`** : React écrit un attribut `data-*` tel quel, valeur `false` comprise
  (`data-waiting="false"`). L'attribut serait alors toujours présent, et `[data-waiting]` toujours vrai. `undefined`
  (ou `null`) est la seule valeur qui retire l'attribut du DOM. Les attributs HTML booléens connus de React
  (`disabled`, `hidden`…) ne sont pas concernés : React les retire lui-même pour `false`.
- **Côté Angular** : `[attr.data-waiting]="waiting > 0 ? '' : null"` ; là aussi, c'est `null` qui retire l'attribut.
- **Dans un essai** : `element.dataset.waiting` vaut `'true'` quand l'attribut est là, et `undefined` sinon.

### Dans un essai, simuler aussi ce que le composant appelle après l'échec (#662)

`RelocateVault.tsx` relit la destination quand le déplacement échoue (`syncApi.inspectDestination(…).then(…)`, dans le
`catch`). L'essai du refus « coffre pas entièrement téléchargé » ne simulait que l'appel rejeté
(`relocate.mockRejectedValue(new BackendError('syncNotDownloaded', '5'))`) : il passait, mais Vitest signalait une
« Unhandled Rejection ».

- **Pourquoi** : un `vi.fn()` remis à zéro (`mockReset`) rend `undefined`. Le composant appelle alors `.then` sur
  `undefined`, dans une promesse lancée par `void` : l'erreur ne remonte à aucun `expect`, seulement au processus.
- **À faire** : donner une valeur à chaque appel du chemin d'erreur (`inspect.mockResolvedValue(destination('free'))`),
  pas seulement à celui que l'essai regarde. Une « Unhandled Rejection » en fin de suite se lit comme un échec.
- **Côté Angular** : un `jasmine.createSpyObj` dont une méthode n'a pas de `returnValue` rend `undefined` de la même
  façon ; le `subscribe` qui suit lève dans la zone, et l'essai le voit plus tôt (`fakeAsync` relance l'erreur).

### Réutiliser un composant hors de l'écran : le rendre en texte (#664)

Les exports dessinent les autocollants, washi tapes et tampons en SVG. Le dessin existe déjà, en composants React
(`decor/library.tsx`, `BuiltinArt`). Le recopier en chaînes pour l'export ferait deux dessins à tenir égaux ;
`export/decorations.ts` rend donc le composant lui-même en texte :

```ts
const markup = renderToStaticMarkup(createElement(BuiltinArt, { type: 'washi', motif: 'dots' }));
```

- **`renderToStaticMarkup`** (`react-dom/server`) rend un arbre React en HTML, sans navigateur ni montage, sans
  attributs propres à React. Il marche aussi dans le navigateur, et même pendant le rendu d'un autre composant (il a
  son propre moteur). Les crochets d'état rendent leur valeur de départ ; les effets ne s'exécutent pas.
- **`useId`** donne les mêmes identifiants à chaque rendu en texte (`_R_0_`) : deux washi tapes rendues à part
  auraient les mêmes `id`. L'export les remplace par un nom tiré du contenu (motif, teinte) : deux dessins du même
  nom sont alors identiques, et leur rencontre dans une page est sans effet.
- **Les valeurs d'écran restent dans le texte** (`currentColor`, `var(--bg-elev)`) : c'est à l'export de les
  remplacer, et à un essai de vérifier qu'il n'en reste aucune.
- **Côté Angular** : il n'y a pas d'équivalent léger ; on passerait par `renderApplication` (rendu serveur) ou par un
  gabarit séparé. Côté C#, c'est l'idée d'un `RazorLight` : la même vue, rendue en chaîne.
- **Poids** : `react-dom/server` ajoute son moteur au morceau qui l'importe. Ici, c'est celui des exports, chargé à
  la demande.

### `memo` ne protège que ce dont les props ne bougent pas : isoler la partie qui coûte (#666)

`PageStrip` rend une miniature par page, et `Thumb` était déjà en `memo`. Il ne protégeait pourtant rien : il
reçoit le carnet (un nouvel objet à chaque modification) et une fonction écrite dans le JSX du parent (une nouvelle
à chaque rendu). Chaque miniature était donc rendue de nouveau à chaque geste, et avec elle le contour de tous ses
tracés (`strokeOutline`, jusqu'à 600 par page). Dans un carnet de 200 pages, dupliquer une page de 250 tracés
prenait 4,4 s, presque toutes passées là (docs/PERFORMANCE.md).

Rendre stables toutes les props de `Thumb` n'aurait pas suffi : une page ajoutée change vraiment le rang des
miniatures suivantes et le total affiché par toutes (« Page 12 sur 201 »). Ce qui coûte, en revanche, ne dépend que
de deux valeurs : la liste des tracés et la taille de la page. D'où un composant à part, `ThumbInk`, en `memo`, qui
ne reçoit qu'elles :

- l'état du carnet est immuable : tant que la page n'est pas modifiée, `page.strokes` est le même tableau ;
- `pageSize(page)` rend le même objet pour le même champ `size` (cache par identité, voir plus bas) ;
- la coque de la miniature (bouton, libellé, numéro) est rendue de nouveau, ce qui ne coûte presque rien.

La règle à retenir : avant de stabiliser dix props, chercher la partie chère et lui donner les seules entrées
dont elle dépend. Côté Angular, c'est un composant enfant en `ChangeDetectionStrategy.OnPush` dont les `@Input()`
sont des références immuables : le parent peut être vérifié autant qu'on veut, l'enfant ne l'est que si une
référence change. L'essai (`PageStrip.test.tsx`) compte les appels de `strokeOutline` d'un rendu à l'autre, plutôt
que de mesurer un temps.

### Montrer une attente sans perdre le focus : `aria-disabled`, `role="status"` et annulation (#669)

Imprimer un carnet de 200 pages à fond PDF prend une vingtaine de secondes : les pages sont rendues une à une avant
la fenêtre d'impression. Le bouton « Imprimer… » de la fenêtre d'export montre l'avancement (« Préparation de
l'impression… 12/200 »). Deux pièges :

- **`disabled` sur le bouton qui a le focus** : le navigateur le lui retire, et il retombe sur `<body>` (ce que
  docs/UI.md §4 interdit). Le bouton reste donc actif, marqué `aria-disabled` et `aria-busy`, et son gestionnaire
  ne fait rien tant que l'impression n'est pas finie. Les autres boutons, eux, sont vraiment désactivés : ils n'ont
  pas le focus.
- **Annoncer l'avancement, sans vider le nom du bouton** : le texte reste directement dans le bouton, c'est son nom.
  Un `<span role="status">` placé dedans le vidait : Chromium ne compte pas le texte d'une région « status » dans
  le nom de son ancêtre, et l'arbre d'accessibilité donnait au bouton un nom vide, même au repos. L'annonce passe
  par une zone `role="status"` **à côté** du bouton, masquée à l'œil (`.sr-only`) et rendue dès le premier rendu
  (une région ajoutée au moment de l'annonce n'est pas lue). Elle reçoit le début de la préparation, puis chaque
  quart franchi : une annonce par page couvrirait tout le reste. React n'a qu'à changer ce texte (état `announce`,
  mis à jour par le rappel `onProgress`).
- **Annuler à la fermeture, et `StrictMode`** : fermer la fenêtre la démonte ; l'effet qui crée l'`AbortController`
  l'annule dans son nettoyage, et `printPage` s'arrête. Le contrôleur naît **dans l'effet**, pas dans un
  `useState` : en développement, `StrictMode` monte, démonte puis remonte chaque effet, et un contrôleur créé une
  seule fois serait annulé par ce faux démontage, pour toujours. Le signal du contrôleur vivant est gardé dans un
  `useRef`. Côté Angular, c'est un `Subject` émis dans `ngOnDestroy` et un `takeUntil` ; côté C#, un
  `CancellationTokenSource` annulé dans `Dispose`.
- **Côté Angular** : même chose avec `[attr.aria-disabled]` et un `LiveAnnouncer` du CDK, ou le même `role` dans le
  gabarit. Côté C# (WPF), l'équivalent est `AutomationProperties.LiveSetting`.

### Un magasin qui envoie des opérations, pas son état entier (#665)

Avant #665, `store/decorLibrary.ts` réécrivait toute la liste « Mes images » à chaque changement
(`setSetting(KEY, get().images)`). Tant qu'un seul écrivain touche la liste, c'est simple et juste. Dès que la
synchronisation peut la changer entre deux écritures (une image reçue d'un autre appareil), la liste envoyée par
l'interface, lue avant ce passage, efface ce qu'il a apporté.

Le magasin envoie donc une **opération** (`{ op: 'remove', ids }`, `renameCollection`…) que le cœur applique à la
liste du moment, et il reçoit la liste à jour en retour :

- **affichage tout de suite** : le magasin applique l'opération à son état (`set`) avant de l'envoyer, comme avant ;
- **réponses dans l'ordre** : les opérations passent l'une après l'autre (une promesse en file) ;
- **pas de retour en arrière** : tant qu'une opération attend, la réponse d'une opération plus ancienne ne remplace
  pas l'état affiché (compteur `pending`) ; seule la dernière réponse fait foi ;
- **refus** : le magasin relit la liste enregistrée, l'écran ne garde pas un changement qui n'a pas eu lieu.

Côté Angular, c'est la différence entre un `PUT` de toute la ressource et un `PATCH` (ou une commande) que le serveur
applique à son état ; le `pending` joue le rôle d'un `switchMap` qui ignore les réponses dépassées, sans annuler les
requêtes, qui doivent toutes aboutir.

### Un champ que l'on tape n'est pas contrôlé, et un geste ne s'écrit qu'à sa fin (#621)

Les objets du tableau blanc (`features/whiteboard/`, lot W1.3) ont posé trois questions qu'Angular règle autrement.

- **Le champ d'un post-it n'est pas contrôlé** (`ObjectEditor.tsx`). Un `<textarea value={…} onChange={…}>`
  redessinerait l'objet à chaque frappe et replacerait le curseur dès que la valeur vient d'ailleurs. Ici le champ
  porte `defaultValue`, ce qui est tapé vit dans une ref (`draft`), et React ne touche à `element.value` que pour y
  fusionner un texte reçu d'un autre appareil, en replaçant lui-même le curseur (`setSelectionRange`). L'écriture
  part 400 ms après la dernière frappe ; `usePendingEdit` la fait partir avant un changement de page. Côté Angular,
  c'est un `FormControl` avec `{ emitEvent: false }` et un `debounceTime` ; côté C#, un `Timer` relancé à chaque
  touche.
- **Un geste se montre par un état, et s'écrit une fois.** Tirer un post-it ne passe pas par le magasin du
  tableau : la vue tient une table `moving` (identifiant → objet déplacé), que la couche des objets lit à la place
  de l'objet enregistré. Seuls les objets tirés changent de prop, donc seuls eux se redessinent (`memo` sur les
  autres). Au relâchement, un seul `session.commit`. Pour qu'il n'y ait pas une image où l'objet revient à son
  ancienne place, la liste des objets montés suit le magasin **dans le même rendu** que la fin de l'aperçu : le
  moteur s'abonne au tableau et rappelle `onVisible` tout de suite, au lieu d'attendre son image suivante. Deux
  `setState` faits dans le même évènement sont rendus ensemble.
- **Le focus ne survit pas à l'élément qui le porte.** Quand l'objet choisi est supprimé, annulé ou retiré par un
  autre appareil, son cadre est démonté : le navigateur rend le focus à `<body>`, sans évènement fiable. La vue
  retient donc si le focus était chez elle (`focusin`, et `pointerdown` ailleurs pour l'oublier) et, après chaque
  rendu (`useLayoutEffect` sans dépendances), le rend au canevas s'il est retombé sur `<body>`. Ce garde-fou vaut
  mieux qu'un `focus()` ajouté à chaque endroit qui retire une sélection : il couvre ceux que l'on n'a pas prévus.
- **Une référence « à rappel » rangée dans un état** (`const [el, setEl] = useState(null)` puis `ref={setEl}`)
  relance un effet quand l'élément apparaît ou disparaît, ce qu'un `useRef` ne fait pas : la barre flottante s'en
  sert pour poser un `ResizeObserver` sur elle-même et rester dans le canevas.

### Un survol n'est pas toujours un geste (sous-menu qui recouvre son entrée)

`onMouseEnter` ne dit pas que la souris a bougé. Quand un élément disparaît sous un pointeur immobile, le
navigateur recalcule ce qui est survolé et annonce l'entrée dans l'élément d'en dessous. Dans une fenêtre étroite,
le sous-menu « Déplacer vers… » recouvre son entrée faute de place à droite : refermé par Échap, il rendait
l'entrée au pointeur, ce survol-là le rouvrait 180 ms plus tard, et le menu ne se fermait plus (docs/UI.md § 4).

- `SubMenu` (`components/SubMenu.tsx`) retient donc, dans une ref, qu'il vient d'être refermé sans passer par son
  entrée, puis la position où le survol retrouve le pointeur ; seul un `mousemove` à une autre position (ou un
  clic, ou →) le rouvre. Une ref et non un état : rien ne doit se redessiner. Côté Angular, ce serait un champ
  privé de la directive, lu dans ses `@HostListener`.
- Pour l'essai (`SubMenu.test.tsx`) : React n'écoute pas `mouseenter`. Il déduit `onMouseEnter` et `onMouseLeave`
  de `mouseover` (entrée depuis nulle part) et de `mouseout` avec son `relatedTarget` (passage d'un élément à un
  autre), y compris entre un composant et son portail. Ce sont ces évènements-là qu'un essai envoie.

## Notions qui arriveront avec la refonte (phase 1 et suivantes)

- **`useSyncExternalStore`** : la bonne façon de s'abonner à une source extérieure à React
  (media queries `prefers-contrast`, `forced-colors`, ancre de l'adresse). C'est l'équivalent d'un
  `Observable` auquel on s'abonne dans un service Angular, sans effet manuel. Gitsune l'utilise
  dans `useTheme.ts`.
- **Transitions d'élément partagé** (`layoutId` de Motion) : deux composants qui portent le même
  `layoutId` s'animent l'un vers l'autre, par exemple la couverture d'un carnet qui devient la
  page ouverte. C'est l'équivalent des animations `:enter` / `:leave` d'Angular entre deux routes,
  sans écrire les états.
- **`key` pour remonter un arbre** : changer la `key` d'un composant racine jette tout son état.
  Le journal verrouillé l'utilisera pour qu'aucune donnée déchiffrée ne survive au verrouillage
  (patron repris de Kagiryu).
- **Types déduits d'un objet littéral** (`Paths<typeof fr>`) : l'i18n de la suite déduit l'union
  des clés de traduction depuis le fichier français. Une clé inconnue ne compile pas, comme un
  `nameof()` C# vérifié par le compilateur. Même un gabarit passe le contrôle :
  ``t(`settings.sections.${id}`)`` compile si chaque valeur possible de `id` a sa clé.
- **Hook ou fonction ?** (`src/i18n`) : `useT()` abonne le composant à la langue, qui se redessine
  au changement ; `t()` lit la langue sans s'abonner, pour les stores et les fonctions appelées
  hors rendu. C'est la différence entre un pipe Angular dans le gabarit et un service injecté
  appelé une fois.
- **Hooks dans un registre** (`features/connectors/registry.ts`) : un hook ne s'appelle jamais dans
  une boucle ni une condition, React les reconnaît à leur ordre d'appel. Pour demander à chaque
  connecteur s'il est configuré, `useConfiguredConnectors` les appelle un par un, une ligne par
  connecteur, au lieu d'un `map` sur le registre.
- **`inert`** (React 19) : un panneau replié reste monté (la saisie en cours est gardée) mais sort
  du clavier et des lecteurs d'écran, sans `tabIndex={-1}` sur chaque champ
  (`ConnectorsSettings.tsx`).
- **`key` pour réinitialiser un formulaire** : `<AccountsSection key={clientId} />`
  (`GoogleCalendarSettings.tsx`) remonte le formulaire quand l'identifiant client enregistré
  change, ce qui remet ses `useState` à la valeur relue. Plus simple qu'un `useEffect` qui recopie
  la valeur dans l'état local, l'équivalent d'un `ngOnChanges` qu'on n'a pas à écrire.
- **Rattraper le focus quand son bouton disparaît** : dans la même section, « Annuler » disparaît
  à la fin d'une connexion et la ligne d'un compte quand on le déconnecte ; le navigateur rend
  alors le focus à `<body>`. Un `useEffect` qui dépend de ce qui fait disparaître ces boutons
  (`connecting`, nombre de comptes) regarde `document.activeElement` après le rendu et, s'il est
  retombé sur `<body>`, le pose sur « Ajouter un compte » (un `useRef`). Un autre `useRef`
  (`mounted`) saute le premier passage, pour ne pas prendre le focus à l'ouverture. En Angular,
  ce serait un `ngAfterViewChecked` avec un `@ViewChild`.
- **`children` comme emplacement** : `<PageCover>{titleOn && <PageHeader … onCover />}</PageCover>`
  (`PageView.tsx`) pose l'en-tête de la page dans la couverture sans que celle-ci le connaisse :
  c'est la projection de contenu d'Angular (`<ng-content>`), en plus simple.
- **Glisser sans redessiner la liste** : dans la chronologie (`TimelineView.tsx`), chaque barre est
  un composant `memo` qui garde son propre état de glisser (`draft`). Pendant le mouvement, seule
  la barre tirée se redessine ; la base n'est modifiée qu'au relâcher. Le clic qui termine un
  glisser est ignoré grâce à une `ref` (`dragged`), qui ne provoque pas de rendu, contrairement à
  un `useState`.
- **Fenêtre chargée à la demande, puis gardée** : l'aide (`features/help/HelpDialog.tsx`) est
  importée par `React.lazy` (`export default` : `lazy` attend un module dont l'export par défaut
  est le composant). `App.tsx` ne la monte qu'après la première ouverture (`mounted` du store
  `useHelp`), puis la laisse montée : son animation de fermeture (`AnimatePresence`) peut se jouer,
  et la rouvrir ne recharge rien. C'est le chargement paresseux d'un module Angular
  (`loadComponent`), sans routeur.
- **Contenu en données plutôt qu'en JSX** : les textes de l'aide (`src/help/fr.ts`, `en.ts`,
  `sr.ts`) sont des objets typés (`HelpContent`) avec des blocs (`p`, `list`, `tip`…) qu'un seul
  composant `Block` dessine. TypeScript refuse un sujet manquant, et un test vérifie que les trois
  langues ont les mêmes blocs et citent les mêmes raccourcis.
- **Contexte plutôt qu'injection** : le dock du kit (`src/bestiaire/Dock.tsx`) reçoit le registre des
  panneaux, leurs textes et le store de disposition par `DockProvider` (`dockContext.ts`), posé une fois dans
  `App.tsx` ; chaque composant du dock le lit par `useDock()`. C'est l'équivalent d'un service fourni par un module
  Angular, sans dépendance du kit vers l'application (ADR 0001). La valeur est préparée par `useMemo`
  (`app/panels.tsx`) : un nouvel objet à chaque rendu redessinerait tous les panneaux.
- **Abonnement à un store hors d'un composant** : `useLayout.subscribe((state, previous) => …)`
  (`keepOneDrawer`, `store/layout.ts`) réagit à un changement de disposition sans rendu React, comme un
  `subscribe` RxJS sur un `BehaviorSubject` ; la fonction renvoyée arrête l'abonnement (dans le nettoyage de
  l'effet).
- **Mise à jour optimiste** : `useLibrary.setFolder` (`store/library.ts`, #86) écrit tout de suite le nouveau
  réglage dans le store, puis l'envoie au moteur ; en cas d'erreur, l'ancienne valeur revient et une notification
  l'explique. L'interface ne guette pas la réponse, comme un `patchState` avant l'appel HTTP dans un store NgRx.
- **Sélecteur qui renvoie `undefined` pour la plupart des lignes** : chaque ligne de l'arbre lit
  `useLibrary((s) => page.kind === 'folder' ? s.metas.get(page.id)?.appearance : undefined)`. Zustand compare le
  résultat par `Object.is` : quand un dossier change de couleur, seule sa ligne se redessine, pas les 5 000 autres.
- **Lire le DOM dans l'évènement plutôt que dans une `ref`** : `useGridKeys` part de `e.currentTarget` (le conteneur)
  et de `e.target` (le livre qui a le focus). Pas de `ref` à brancher, et l'index reste juste quand la grille a été
  retriée (épinglé remonté) entre deux touches.
- **Animation en séquence** : `useAnimate` (Motion) renvoie une `scope` (la `ref` de l'élément) et une fonction
  `animate` dont chaque appel est une promesse ; `await` les enchaîne (vol, ouverture, fondu) dans `BookFlight.tsx`.
  C'est le `group`/`sequence` d'`@angular/animations`, en code ordinaire. La `key` du vol (`<BookFlight key=…>`)
  recrée le composant à chaque nouveau vol : l'animation repart de zéro sans état à remettre à la main.
- **Mesurer avant que React ne retire un élément** : `useUiStore.subscribe` s'exécute dès le `setState`, avant le
  rendu. La couverture de la bibliothèque est donc encore dans le DOM quand on mesure sa position (`store/flight.ts`).
- **Glisser-déposer accessible** : l'accueil (`features/home/Home.tsx`) réorganise ses widgets avec dnd-kit. La poignée
  reçoit `setActivatorNodeRef`, `attributes` et `listeners` de `useSortable` ; le `KeyboardSensor` permet Espace puis
  les flèches, et `accessibility.announcements` donne aux lecteurs d'écran des phrases traduites. C'est le `cdkDrag` du
  CDK d'Angular, en plus explicite.
- **Deux sélecteurs plutôt qu'un `&&`** : `useWorkspace((s) => s.loaded) && useHome((s) => s.loaded)` appelle le second
  hook seulement si le premier est vrai ; React exige le même ordre d'appels à chaque rendu (règle des hooks). On lit
  donc les deux, puis on les combine (`App.tsx`).
- **Variables CSS locales plutôt qu'un contexte React** : l'apparence d'une page (#89) n'est pas transmise par props ni
  par contexte aux éditeurs. `PageView` pose `style={{ '--font-content': … }}` sur son conteneur, et tout ce qui est
  dessous (texte, liens, boutons) suit par la cascade CSS, sans un seul rendu React de plus. C'est la portée locale des
  variables, comme un `:host` d'Angular qui redéfinit des propriétés personnalisées.
- **Ordre des `ref` et des effets** : les effets de mise en page d'un enfant s'exécutent avant que la `ref` posée par son
  parent ne soit attachée. Un calque qui mesurait `ref` de son parent lisait donc `null` et ne s'affichait jamais ; il
  mesure maintenant son propre élément (`features/decor/DocumentDecorations.tsx`). En Angular, c'est la différence entre
  `ngAfterViewInit` du parent et celui de l'enfant.
- **Un seul gestionnaire, le geste dans `data-*`** : `DecorLayer` donne le même `onPointerDown` au corps et aux poignées,
  qui lit `e.currentTarget.dataset.gesture`. Pas de fonction fabriquée pendant le rendu (`begin('move')`), que le
  compilateur React refuse quand elle touche une `ref`.
- **Garde de type plutôt que `as`** : `isKnownKind(kind): kind is PageKind` (`src/lib/pageKinds.ts`) dit au
  compilateur qu'après le test, `kind` est un type connu ; une page d'une version plus récente (#94) passe donc par
  `kindInfo(kind)` au lieu d'un `KIND_INFO[kind]` qui renverrait `undefined` et ferait planter l'écran. C'est le
  `if (x is Foo foo)` de C#. `Object.hasOwn` évite qu'un type nommé `toString` trouve une méthode d'objet.
- **Types générés depuis le serveur** : `src/lib/generated/core.ts` vient du modèle Rust (ts-rs), comme un client
  généré par NSwag depuis un contrat C#. On ne l'édite jamais ; `types.ts` le reprend par `Omit<…> & {…}` pour préciser
  un champ opaque (`cover`).
- **Trier sur des clés calculées d'avance** : `visibleRows` (`features/database/ops.ts`, #97) calcule la clé de tri de
  chaque ligne une seule fois (`rows.map(...)`), puis trie ces clés. Un comparateur qui formate une date ou appelle
  `localeCompare` est appelé n log n fois : 20 000 lignes passaient de 21 s à 30 ms. C'est le `OrderBy(x => clé)` de
  LINQ, qui calcule aussi la clé une fois par élément, contrairement à un `Comparison<T>` écrit à la main.
- **S'abonner à un objet extérieur sans tout redessiner** : le panneau Format (#317) lit l'éditeur par
  `useEditorState({ selector, equalityFn })`. Le sélecteur calcule un petit objet d'état (style, alignement…) à chaque
  transaction, et `equalityFn` le compare champ par champ : taper du texte ne redessine pas le panneau. C'est un
  `store.select(...)` de NgRx suivi d'un `distinctUntilChanged`.
- **Réponse tardive ignorée** : l'aperçu d'une carte de page (`pagePreview.ts`) lit la page dans un `useEffect` ; la
  fonction de nettoyage passe `live` à faux, et une réponse arrivée après un changement de page est jetée. C'est le
  `takeUntil(destroy$)` d'un composant Angular, ou un `CancellationToken` en C#.
- **Virtualiser une liste qui a le focus** : l'arbre des pages (`app/PagesPanel.tsx`) et les colonnes du kanban
  (`features/database/BoardView.tsx`) ne montent que les lignes visibles (`useVirtualizer` de TanStack, l'équivalent
  du `cdk-virtual-scroll-viewport` d'Angular). Deux règles en plus : garder montée la ligne qui a le focus ou une
  saisie en cours (`rangeExtractor`), sinon Tab ne retrouve plus la liste et le champ disparaît en défilant ; et faire
  défiler (`scrollToIndex`) avant de chercher l'élément dans le DOM pour lui donner le focus.
- **Comparer avec le rendu précédent sans effet** : pour savoir quelles lignes viennent d'apparaître, `PagesPanel`
  garde la liste précédente dans un état et la compare pendant le rendu (`if (prev !== rows) setPrev(rows)`). React
  relance aussitôt le rendu, avant d'afficher quoi que ce soit ; un `useEffect` aurait affiché une image de trop.
- **Une ref pour une intention, pas un état** : quand le calendrier du journal (`features/journal/JournalPanel.tsx`,
  #110) bouge au clavier, il doit donner le focus au nouveau jour une fois le mois redessiné. L'intention (« focus sur
  tel jour ») va dans une ref, consommée par un `useEffect` sans dépendances : aucun rendu de plus, et la règle
  `react-hooks/set-state-in-effect` reste satisfaite. Un `setState` dans l'effet aurait relancé un rendu pour rien.
  C'est un champ privé de composant Angular lu dans `ngAfterViewChecked`.
- **Mesurer avant que l'écran ne soit repeint** : le menu IA de la barre de mise en forme
  (`features/ai/AiSelectionMenu.tsx`) se recale dans la zone visible par un `useLayoutEffect`, qui s'exécute après la
  mise à jour du DOM mais avant l'affichage : on mesure (`getBoundingClientRect`) et on corrige (`style.translate`)
  sans qu'une image mal placée apparaisse. Un `useEffect` aurait laissé voir le menu coupé une fraction de seconde. Le
  décalage passe par la propriété CSS `translate`, distincte du `transform` que l'animation (motion) réécrit à chaque
  image. C'est l'équivalent d'un calcul dans `ngAfterViewInit`, ou du positionnement de l'Overlay CDK d'Angular.
- **Une animation de sortie qui connaît le sens du passage** : le mode « en cuisine »
  (`features/recipes/CookingMode.tsx`, D7.6) fait glisser l'étape vers la gauche quand on avance, vers la droite quand
  on recule. L'étape qui sort est déjà démontée côté React : ses props ne changent plus. `AnimatePresence` reçoit donc
  la direction par `custom`, et les `variants` sont des fonctions de cette valeur : l'élément sortant lit la direction
  du passage en cours, pas celle de son propre rendu. C'est le paramètre d'une transition `:leave` d'Angular Animations
  (`params`), fourni au moment où l'élément quitte la vue.
- **Garder les objets dérivés d'un rendu à l'autre** : la carte mentale (`features/diagram/DiagramEditor.tsx`, #120)
  transforme chaque forme et chaque connecteur du modèle en objet React Flow. Recréés à chaque frappe, les 500 nœuds
  et leurs liens seraient tous redessinés, `memo` ou pas : leurs props auraient changé d'identité. Une `WeakMap` indexée
  par l'objet du modèle garde l'objet dérivé tant que la forme (même référence, grâce aux mises à jour immuables) et
  son état d'affichage n'ont pas bougé ; la mise en page automatique, de son côté, renvoie le même objet pour un nœud
  resté en place. Seuls les nœuds déplacés changent. Pour aller plus loin, `onlyRenderVisibleElements` ne monte que ce
  qui est à l'écran, comme `cdk-virtual-scroll-viewport` d'Angular. C'est le pendant de `trackBy` d'un `*ngFor`, mais
  pour l'identité des props plutôt que des éléments du DOM.
- **Un rappel stable pour des lignes en `memo`** : la page Projet (`features/project/ProjectView.tsx`, C2.1) passe à
  chaque jalon une fonction `commit(update)` qui lit la dernière version du projet dans une ref et ne change jamais
  d'identité (`useCallback` sans dépendance changeante). Les lignes en `memo` ne se redessinent donc que si leur
  propre jalon change. Le modèle reste immuable : `update` reçoit le projet et en rend un nouveau, comme un reducer.
  C'est l'équivalent d'un `ChangeDetectionStrategy.OnPush` d'Angular avec des `@Input` immuables, la fonction de
  mise à jour jouant le rôle d'un `@Output` dont l'émetteur ne change pas.
- **Un registre hors de React, et un numéro de version pour le suivre** (`features/database/relations.ts`, #128) : les
  bases liées sont rangées dans une `Map` de module, lue par des fonctions pures (`cellValue`, `cellText`) appelées
  partout, y compris hors des composants (exports, tris). Pour que l'affichage suive, un store Zustand minuscule ne
  garde qu'un compteur incrémenté à chaque arrivée d'une base ; les cellules de relation s'y abonnent par un sélecteur
  étroit, et la liste des lignes visibles le met dans les dépendances de son `useMemo`. C'est le principe d'un `Signal`
  d'Angular qui ne porte qu'une version : les données restent ailleurs, seul le « quelque chose a changé » circule.
- **Glisser sans bibliothèque, avec la capture du pointeur** (`features/dashboard/DashboardView.tsx`, C6.1) : la
  poignée d'un widget appelle `setPointerCapture` au `pointerdown` ; tous les `pointermove` suivants arrivent alors à
  la grille même si le pointeur sort du widget, à la souris, au doigt ou au stylet. Pendant le glisser, seul un
  « fantôme » (état local `drag`) suit la case visée ; le contenu n'est réécrit qu'au `pointerup`, par la même
  fonction pure que le clavier (`placeWidget`, `resizeWidget`). C'est l'équivalent du `cdkDrag` d'Angular CDK, sans
  dépendance : la logique de grille reste testable sans DOM.
- **Mesurer un conteneur avec `ResizeObserver` dans `useLayoutEffect`** (`features/dashboard/widgets.tsx`, C6.2) :
  le graphique d'un widget prend la hauteur de sa case, qui change quand on redimensionne le widget. Un petit hook
  (`useHeight`) observe l'élément par une `ref` et range sa hauteur dans un état ; `useLayoutEffect` (et non
  `useEffect`) lit la taille avant que le navigateur ne peigne, sans image intermédiaire à la mauvaise taille, et la
  fonction de nettoyage déconnecte l'observateur. Le graphique du tableur, lui, reçoit simplement `height` en prop :
  le composant réutilisé reste « bête », c'est son parent qui sait où il est posé. Côté Angular, c'est l'équivalent
  d'une directive qui écoute la taille de son hôte et pousse la valeur dans un `@Input`.
- **Un `iframe` en `srcDoc` pour un aperçu vraiment en lecture seule** (`features/versions/VersionPreview.tsx`, V1.3) :
  plutôt que d'ouvrir l'éditeur avec `editable: false` (dont les extensions pourraient encore écrire), l'aperçu d'une
  version rend le HTML de l'export dans `<iframe sandbox="" srcDoc={html}>`. `sandbox` vide coupe scripts, formulaires
  et accès au parent : l'équivalent d'un composant Angular sans aucune liaison vers l'application. Le cadre est
  chargé par `React.lazy` avec l'export, qui ne pèse donc rien tant qu'on n'ouvre pas de version.
- **Un écouteur global qui appelle toujours la dernière fonction** (`features/database/RowDrawer.tsx`) : la fiche
  d'une ligne écoute Échap sur le document, pour se fermer même quand le focus est ailleurs. L'écouteur est posé une
  fois par ouverture (`useEffect` qui dépend de `open`), mais `close` est recréée à chaque rendu : on la range dans
  une `ref`, mise à jour par un effet sans dépendances, et l'écouteur appelle `closeRef.current()`. Sans cela, il
  faudrait soit se réabonner à chaque rendu, soit accepter une fonction périmée. C'est l'équivalent d'un
  `@HostListener('document:keydown')` d'Angular, dont la méthode lit toujours l'état courant du composant.
- **`AnimatePresence mode="wait"` retarde ce qui arrive** (`app/PageView.tsx`) : dans ce mode, Motion ne monte le
  nouvel élément qu'après la fin de l'animation `exit` de l'ancien. Avec une sortie de 200 ms, chaque ouverture de
  page affichait donc 200 ms de vide avant même de monter la suite (mesuré : contenu monté à 250 ms et opaque à
  390 ms). La sortie est maintenant immédiate (`exit={{ opacity: 0, transition: { duration: 0 } }}`) et seule l'entrée
  s'anime : contenu monté à 35 ms, opaque à 175 ms. Côté Angular, c'est comme un `:leave` qui bloquerait le `:enter`
  du `router-outlet`.
- **`lazy` ne charge qu'au premier rendu** (`features/panels/InfoPanel.tsx`) : l'onglet Infos réunit quatre panneaux
  en sections repliables. Chaque panneau lourd est déclaré par `lazy(() => import(…))` au niveau du module, mais son
  morceau n'est téléchargé que le jour où le composant est rendu : une section repliée ne monte pas son contenu
  (`{open && <Suspense>…</Suspense>}`), donc ne charge rien. Créer l'élément (`<VersionsPanel />` passé en `children`)
  ne suffit pas à le charger : il faut qu'il soit rendu. Côté Angular, c'est un `@defer (when open)` autour du contenu.
- **Lire l'horloge une fois, hors du rendu** (`features/appearance/StyleGallery.tsx`) : la galerie de styles range
  ses familles selon la date du jour. Un rendu doit rester pur (même entrée, même sortie) : appeler `new Date()` dans
  le corps du composant donnerait un résultat différent d'un rendu à l'autre, ce que les règles de React interdisent.
  La date est donc lue par l'initialiseur de `useState(() => new Date())`, exécuté une seule fois au montage, puis
  passée à une fonction pure (`galleryFor(date)`), testée sans simuler l'horloge. Côté Angular, c'est la valeur lue
  dans le constructeur ou `ngOnInit`, puis passée à un `pipe` pur.
- **Un cache partagé se lit par `useSyncExternalStore`, pas par un état** (`lib/useAttachmentUrl.ts`) : les adresses
  des pièces jointes sont gardées dans une table du module, pour toute la séance. Avec `useState` + `useEffect`, un
  composant remonté commence toujours vide, puis se redessine quand l'effet a répondu : une image déjà connue
  clignoterait à chaque fois que ProseMirror recrée son bloc. `useSyncExternalStore(subscribe, lire)` lit la table
  pendant le rendu et redessine quand elle change : l'adresse connue est là dès le premier rendu. Côté Angular, c'est
  un service qui expose un `signal`, lu directement par le gabarit.
- **Ce qui doit être juste à la première image se fait avant `createRoot().render()`** (`app/firstPaint.ts`,
  appelé par `main.tsx`) : `useEffect` s'exécute après que le navigateur a peint. Le thème était posé sur `<html>`
  par un effet de `App` : la première image partait donc sans lui, puis changeait. Il est maintenant posé de façon
  synchrone avant le premier rendu, d'après une copie gardée dans le stockage local, et l'effet de `App` ne fait que
  le reposer à l'identique. Côté Angular, c'est un `APP_INITIALIZER` synchrone plutôt qu'un `ngOnInit` du composant
  racine. Un magasin Zustand peut aussi démarrer sur une valeur lue de façon synchrone : son état initial est une
  expression ordinaire, calculée au chargement du module.
- **Lire le focus avant qu'un champ `autoFocus` ne le prenne** (`app/CommandPalette.tsx`) : pour rendre le focus à
  la fermeture de la palette, il faut savoir qui l'avait avant son ouverture. Un effet (`useEffect`,
  `useLayoutEffect`) arrive trop tard : React pose le focus d'un champ `autoFocus` au moment où il l'insère dans la
  page, avant les effets du composant. L'élément est donc lu par l'initialiseur de `useState(() =>
document.activeElement)`, exécuté pendant le premier rendu, quand la page n'a pas encore changé. Côté Angular, c'est
  la différence entre le constructeur et `ngAfterViewInit`. Le focus est ensuite rendu dans le geste même qui ferme
  (`holdFocus`, `app/focus.ts`), pas au démontage : `AnimatePresence` garde le composant monté le temps de sa sortie.
- **Des options lues une fois, à la création d'un objet** (`features/database/useRowImageMove.ts`) : l'éditeur
  Tiptap garde les options de ses extensions telles qu'à sa création. Une fonction passée là qui lirait la base du
  rendu courant (`useDatabase()`) la lirait donc figée. Le crochet rend des fonctions stables (`useMemo` sur les seuls
  identifiants) qui lisent l'état du dernier rendu dans une ref, mise à jour après chaque rendu. Et pour savoir, dans
  un autre composant, quel éditeur est ouvert sur une ligne, un petit registre hors de React suffit, lu par
  `useSyncExternalStore` : le composant se redessine quand le registre change, sans contexte ni prop à faire
  descendre. Côté Angular, c'est un service avec un `BehaviorSubject`, lu par `async`.
- **Une ref de rappel sur un composant de Motion n'est appelée qu'au montage** (`app/pageViewMemory.ts`) : sur un
  élément ordinaire, React rappelle `ref={fn}` dès que `fn` change (l'ancienne avec `null`, la nouvelle avec
  l'élément). `motion.article` compose sa propre ref et ne transmet la nôtre qu'au montage et au démontage. Tant que
  chaque page remontait son article, cela ne se voyait pas ; d'une base à l'une de ses lignes, l'article reste, et la
  ref n'était plus rappelée. Ce qui doit suivre un changement sans remontage passe donc par un effet
  (`useLayoutEffect` sur la clé de la vue), pas par la ref. Côté Angular, c'est la différence entre `ngAfterViewInit`,
  une fois, et `ngOnChanges`, à chaque changement d'entrée.
- **`useEditorState` garde l'instantané de l'éditeur précédent** (`features/editor/activeEditor.ts`) : le crochet de
  Tiptap ne recalcule son état qu'à une transaction. Si la prop `editor` passe d'un éditeur à un autre sans que le
  nouveau n'émette rien, le composant continue d'afficher l'état de l'ancien. Le cas arrive quand une fiche se ferme
  au-dessus d'un document : l'éditeur actif redevient celui du document, qui n'a pas bougé. Le composant prend donc
  une clé par éditeur (`key={editorKey(editor)}`) et se remonte : c'est le moyen ordinaire de dire à React « ce
  n'est plus le même objet, repars de zéro ». Côté Angular, un `@for` avec `track`, ou un `*ngIf` qui détruit et
  recrée la vue.
- **`AnimatePresence` rend le composant qui sort tel qu'il était** (`features/database/RowDrawer.tsx`) : pendant
  l'animation de sortie, Motion garde l'élément du dernier rendu, avec ses props d'alors. Un menu ouvert dans ce
  sous-arbre au moment de la fermeture reste donc affiché le temps de la sortie, même si son état a été remis à
  zéro dans le parent. Ce qui doit disparaître à l'instant (un menu, un popover) se rend hors de `AnimatePresence`,
  à côté. Côté Angular, c'est un `:leave` qui garde la vue détachée mais vivante.
- **Un contexte pour dire à des enfants où ils sont** (`components/ui.tsx`, `MenuList`) : les entrées d'un menu
  (`MenuItem`) prennent le rôle `menuitem` quand elles sont dans une `MenuList`, sans que chaque appel le précise.
  La liste fournit un contexte (`<InMenuList.Provider value>`), l'entrée le lit (`useContext`). C'est l'injection
  d'un service fourni par un composant parent (`providers` d'un composant Angular, lu par `inject()` chez l'enfant).
- **Un champ démonté ne reçoit pas de `blur`** (`features/database/Cell.tsx`, `RowHead.tsx`) : valider une saisie
  dans `onBlur` suppose que le champ perde le focus avant de disparaître. Un raccourci qui change de page ou ferme
  l'onglet, ou un clic dont le `mousedown` est annulé, le démontent alors qu'il a encore le focus : rien n'est écrit.
  Le champ écrit donc aussi dans le nettoyage d'un effet (au démontage), et se déclare en attente (`usePendingEdit`)
  pour être écrit avant de changer de page. Côté Angular, c'est `ngOnDestroy` en plus de `(blur)`.
- **Au démontage, la ref d'un élément est déjà détachée dans le nettoyage d'un `useEffect`**
  (`features/database/Cell.tsx`) : React nettoie d'abord les `useLayoutEffect` et détache les refs, puis, plus tard,
  les `useEffect`. Un nettoyage qui lit `input.current` pour écrire ce qui reste dans le champ y trouve `null`, et
  n'écrit rien, sans erreur. Deux parades : garder l'élément dans l'effet à son montage
  (`const field = input.current; return () => écrire(field);`), ou nettoyer dans un `useLayoutEffect`, où la ref est
  encore posée. Côté Angular, c'est lire un `@ViewChild` dans `ngOnDestroy` : la vue est encore là, pas ici.
- **Un composant est nettoyé avant ses enfants** (`lib/hooks.ts`, `useDebouncedCallback`) : au démontage d'un
  sous-arbre, le nettoyage du parent passe avant celui de l'enfant, dans chaque famille d'effets ; et tous les
  `useLayoutEffect` du sous-arbre sont nettoyés avant le premier `useEffect`. Un enfant qui confie à son parent, en
  quittant l'écran, ce qu'il tenait encore (le titre d'une ligne, une cellule) le fait donc dans un
  `useLayoutEffect` : le parent, qui envoie ce qui attend dans un `useEffect`, n'est pas encore passé. Dans un
  `useEffect`, l'enfant arriverait après, et réarmerait un minuteur sur un composant démonté. Par sécurité, l'appel
  retardé s'exécute tout de suite une fois son composant démonté. Un code qui dépend de l'ordre des nettoyages
  le dit donc en commentaire, et un test le tient (`lib/hooks.debounce.test.tsx`).
- **Un brouillon ne s'efface que lorsque la source l'a rejoint** (`features/database/RowHead.tsx`) : le titre saisi
  vit dans un état, et le champ montre `brouillon ?? valeur de la base`. Vider le brouillon dès l'écriture suppose
  que la prop suivante porte déjà la nouvelle valeur ; ce n'est pas vrai d'un composant qui sort sous
  `AnimatePresence`, rendu avec ses props d'avant : l'ancien titre reparaissait le temps de la sortie. Le brouillon
  est donc marqué « terminé », et retiré pendant le rendu où la prop lui devient égale.
- **Un élément créé une fois garde son identité, et React ne le redessine pas** (`features/home/Home.tsx`) : les
  contenus des widgets de l'accueil sont des éléments posés dans une constante du module (`today: <TodayWidget />`),
  pas des fonctions appelées à chaque rendu. Quand un widget change de taille, l'accueil se redessine, mais React
  voit le même élément pour chaque contenu et s'arrête là ; seul celui dont la taille a changé se redessine, parce
  qu'il lit sa place dans un contexte (`WidgetBoxContext`, mesuré par un `ResizeObserver`). Pendant un geste, le
  rendu n'a lieu que quand la case visée change, pas à chaque mouvement du pointeur : la position courante vit dans
  une ref, l'aperçu dans un état. Côté Angular, c'est un composant `OnPush` dont les entrées ne changent pas.
- **Une requête pour tous les composants qui montent ensemble** (`store/rowLabels.ts`, `useRowLabel`) : chaque
  mention d'une ligne a besoin de son titre, lu dans le moteur. Un `useEffect` par mention ferait une requête par
  mention. Ici l'effet ne fait que **demander** : la demande rejoint une file, vidée une seule fois à la fin du tour
  (`queueMicrotask`), et la réponse va dans un magasin Zustand que chaque mention lit par un sélecteur étroit. Vingt
  mentions qui montent dans le même rendu font un appel. Côté Angular, c'est un service qui regroupe les demandes
  (un `Subject` suivi de `bufferTime`) et un `signal` par clé.
- **La dernière valeur valable d'une prop se garde par un état ajusté pendant le rendu** (`app/PageView.tsx`) : la
  page affichée est celle qui a été lue, alors que `currentId` désigne déjà la suivante. Ce qui va avec la page lue
  (la ligne affichée, la révision de son article) ne se dérive donc pas de l'état courant : on le range avec elle
  (`if (page && onPage && …) setShownRow(…)`), et React relance aussitôt le rendu. Une ref lue pendant le rendu
  ferait la même chose, mais les règles de React l'interdisent. Côté Angular, c'est un champ mis à jour dans
  `ngOnChanges` seulement quand l'entrée est valable.
- **Une modification d'état se décrit par une fonction quand elle dépend de l'état courant** (`store/theme.ts`).
  `setTheme((t) => ({ ...t, layout: { ...t.layout, uiScale } }))` plutôt que `setTheme({ ...theme, … })` : comme
  `setState((prev) => …)` de React, la fonction s'applique à l'état du moment où elle s'exécute, pas à celui du
  moment où on l'a écrite. Ici, cela permet de **rejouer** le changement plus tard : fait avant que les réglages ne
  soient lus, il est appliqué au thème du profil une fois lu, au lieu d'enregistrer le thème par défaut retouché.
  Côté Angular, c'est `signal.update((v) => …)` face à `signal.set(…)` ; côté NgRx, un réducteur.
- **Une liste virtualisée au clavier : une seule ligne dans l'ordre de tabulation** (`features/attachments/
AttachmentsDialog.tsx`, M2.2). Des milliers de boutons tabulables rendraient la sortie de la liste interminable,
  et la plupart ne sont pas dessinés. Seule la ligne « active » a `tabIndex={0}`, les autres `-1` ; les flèches,
  Début et Fin déplacent l'index actif, demandent au virtualiseur de faire défiler jusqu'à lui (`scrollToIndex`),
  puis posent le focus à l'image suivante (`requestAnimationFrame`), quand la ligne existe. Au retour d'un détail
  qui remplaçait la liste, la ligne ouverte reprend le focus de la même façon. Côté Angular, c'est le
  `FocusKeyManager` du CDK avec un `cdk-virtual-scroll-viewport`.
- **Un portail déplace le DOM, pas les évènements React** (`features/editor/media.tsx`, aperçu « Ouvrir en grand »).
  `createPortal` rend la fenêtre dans `<body>`, mais ses évènements remontent toujours dans l'arbre **React**, donc
  vers le composant qui l'a rendue : un clic droit dans l'aperçu aurait déclenché le `onContextMenu` de l'image et
  ouvert son menu par-dessus. Le portail est donc posé à côté de la `<figure>` qui écoute, pas dedans. Côté Angular,
  un `cdk-overlay` ne remonte rien à son déclencheur : c'est l'inverse, et le piège vient de là.
- **Ce qui dépend d'un état que React ne voit pas se lit au moment du geste** (`features/editor/imageMenu.tsx`).
  Le bloc image est rendu par TipTap (`ReactNodeViewRenderer`), qui ne le redessine pas quand l'éditeur passe en
  lecture seule. Des entrées de menu calculées au rendu seraient restées celles d'un éditeur modifiable ; elles
  sont calculées dans le gestionnaire du clic (`menuItems()`), qui lit `editor.isEditable` à cet instant. De même,
  `event.detail === 0` dit qu'un clic vient du clavier (Entrée, Espace, `button.click()`), sans état de plus.
  Côté Angular, c'est lire le service dans le gestionnaire plutôt que de lier le gabarit à une valeur copiée.
- **Un bouton qui change de libellé reste le même élément, et garde le focus** (`features/sync/RelocateVault.tsx`,
  M2.5). « Choisir le dossier… » devient « Changer » une fois le dossier choisi : écrit comme un seul `<button>` à la
  même place dans l'arbre, React le met à jour au lieu de le remplacer, et le focus y reste au retour du dialogue
  natif. Deux boutons rendus l'un ou l'autre (`a ? <button/> : <button/>` à des places différentes) feraient
  retomber le focus sur `<body>`. Quand l'élément doit vraiment disparaître (début de la copie), un effet sur l'étape
  pose le focus sur le bouton du pied de la fenêtre. Dans le même fichier, ce qui doit se faire **à la disparition**
  de la fenêtre (annuler la copie en cours, annoncer le changement de dossier) vit dans des refs lues par le
  nettoyage d'un effet sans dépendance : il ne tourne qu'au démontage, et lit la valeur du moment. Côté Angular,
  c'est `ngOnDestroy`.
- **Un état partagé ne se modifie pas pendant un rendu** (`features/editor/taskProgress.ts`). TipTap crée
  l'éditeur pendant le rendu de son composant (`useEditor`) ; un greffon qui écrivait alors dans un store Zustand
  mettait à jour l'en-tête, abonné à ce store, au milieu du rendu de l'éditeur, et React le signale (« Cannot
  update a component while rendering a different component »). Le premier compte part donc juste après
  (`queueMicrotask`) ; les suivants viennent de transactions, hors de tout rendu. Autre piège du même endroit :
  une page rouverte crée son nouvel éditeur **avant** que l'ancien ne soit détruit, donc le nettoyage de l'ancien
  ne doit retirer que ce qui lui appartient. Côté Angular, c'est l'erreur `ExpressionChangedAfterItHasBeenChecked`.
- **Un fichier de composant n'exporte que des composants** (`features/editor/blockTransforms.ts`, #592). La liste
  des transformations d'un bloc vivait dans `BlockHandle.tsx` ; un essai qui en avait besoin aurait demandé de
  l'exporter à côté du composant. Fast Refresh (le rechargement à chaud de Vite) ne sait garder l'état d'un
  composant que si son module n'exporte que des composants : avec une constante exportée en plus, toute
  modification du fichier recharge la page entière, et ESLint le signale (`react-refresh/only-export-components`).
  Les données et les fonctions partagées vont donc dans un module voisin sans JSX, que le composant et les essais
  importent. Côté Angular, c'est sortir une constante du fichier du composant vers un fichier `*.model.ts`, sauf
  qu'ici l'outil de développement en dépend.
- **Une couche qui n'existe que dans un mode ne coûte rien hors de ce mode** (`features/ink/PdfLinksLayer.tsx`,
  #562). Les liens d'un PDF ne sont lus que par la couche de l'outil « Liens », montée par
  `{tool === 'links' && <PdfLinksLayer … />}` : avec un autre outil le composant n'est pas dans l'arbre, donc ni son
  effet (la lecture des liens), ni ses écouteurs, ni ses boutons n'existent, et il n'y a aucune garde à écrire dans
  le chemin du tracé. C'est plus sûr qu'une couche toujours montée que l'on rendrait inerte par un `if` ou par
  `pointer-events`. L'effet lit après un court délai et son nettoyage annule : une page qui ne fait que défiler
  est démontée avant l'échéance, et rien n'est demandé à pdf.js. Dans la couche, un seul lien a `tabIndex={0}`
  (« roving tabindex », comme la liste virtualisée plus haut) : Tab s'arrête une fois par page, pas deux cents fois.
  Côté Angular, c'est un `*ngIf` autour du composant plutôt qu'un `[hidden]`, et `ngOnDestroy` pour l'annulation.
- **Poser le focus sur un élément qui n'est pas encore monté** (`features/ink/NotebookEditor.tsx`, `jumpTo`, #562).
  Suivre un lien fait défiler le carnet jusqu'à une page que la virtualisation n'a pas encore rendue : `focus()`
  n'a rien à viser au moment du saut. L'identifiant attendu est gardé dans une ref (`focusAfter`), et un effet qui
  dépend de la plage affichée pose le focus dès que la page existe, puis vide la ref. Une ref et pas un état : la
  changer ne doit pas redessiner. Côté Angular, c'est attendre `ngAfterViewInit` ou un `ViewChildren.changes`.
- **Mesurer un élément que son contenu ne tient pas ouvert** (`features/ink/NotebookEditor.tsx`, `pageFit.ts`,
  #628). La page d'un carnet s'ajuste à la largeur de sa zone. La mesure se faisait sur la colonne des pages, qui a
  `min-width: min-content` : la page, dessinée d'après cette mesure, tenait la colonne à sa propre largeur, et la
  mesure ne pouvait plus rétrécir (elle s'emballait même au zoom). Un `ResizeObserver` se pose sur le conteneur qui
  reçoit sa taille du dehors (`.paper-viewport`, `min-width: 0`), jamais sur un élément dont la taille dépend de ce
  que l'on dessine avec la mesure. Trois détails vont avec. La première mesure se fait dans `useLayoutEffect` :
  l'état posé là est rendu avant l'affichage, la page n'apparaît pas une image à la mauvaise taille. Le calcul
  (largeur ajustée, barre de défilement qui apparaît et disparaît, point gardé à l'écran) est dans un module sans
  React ni DOM : jsdom ne fait pas de mise en page, des fonctions pures s'essaient sans elle. Enfin deux échelles :
  celle de l'affichage suit la zone à chaque image (un rendu React, des styles), celle des canevas attend que la
  zone soit stable (un `setTimeout` relancé par un effet), parce que redessiner l'encre à chaque image d'un
  redimensionnement coûterait bien plus. Côté Angular, ce serait un `ResizeObserver` dans une directive, la
  première mesure dans `ngAfterViewInit` suivie d'un `detectChanges()`, et un `debounceTime` sur le flux des
  largeurs pour le redessin.
- **Retenir ce que l'on regarde dans une ref, pas le relire à chaque rendu** (`features/ink/NotebookEditor.tsx`,
  #628). Quand l'échelle change, la page en cours doit rester au milieu. Relire le point au milieu de l'écran
  avant chaque mise à l'échelle faisait glisser la vue : le défilement est arrondi au pixel, et l'erreur d'un pas
  devenait le point de départ du suivant (16 unités de page sur un redimensionnement aller et retour). Le point
  est donc retenu dans une ref (`middle`), en unités de page, et seuls les événements de défilement le changent.
  Une ref et pas un état : il change à chaque défilement sans rien redessiner, et l'effet qui replace la vue
  (`useLayoutEffect` sur l'échelle) le lit au moment où il en a besoin. Les fonctions qui le lisent (`keepMiddle`,
  `pointOn`) sont publiées dans des refs à chaque rendu, pour que l'écouteur posé une seule fois appelle toujours
  la dernière version. Côté Angular, c'est un champ de la classe que modifie un `@HostListener('scroll')`, hors
  du cycle de détection des changements.
- **Un garde de type pour filtrer une liste** (`src/lib/pageKinds.ts`, `hasView`, lot W1.1 de l'ADR 0023). Le
  tableau blanc est connu du cœur avant d'avoir une vue : l'interface doit le traiter comme un type qu'elle ne
  sait pas afficher, sans lui inventer un cas à chaque écran. `hasView(kind: string): kind is PageKind` répond à
  la question et, parce que c'est un garde de type, `PAGE_KINDS.filter(hasView)` rend un `PageKind[]` et un
  `if (hasView(page.kind))` donne au bloc un type précis, sans conversion. La règle vit dans un module sans React
  (une table, `DRAWN_SCHEMAS`, et deux fonctions) : les composants la lisent pendant le rendu, sans état ni effet,
  et le lot suivant n'a qu'une ligne à retirer. Côté Angular, ce serait un service sans état ou un `pipe` pur ;
  le garde de type, lui, est du TypeScript ordinaire et s'emploie pareil dans un `*ngIf`.
- **Une valeur dérivée qui garde son identité sans `useMemo`** (`features/ink/pageSize.ts`, `pageTable.ts`,
  ADR 0022, lot 2). La taille d'une page de carnet se calcule depuis son champ `size`, et sert de dépendance
  partout : au `memo` de `PdfLayer`, à l'effet qui lit les liens, au `useCallback` qui règle les canevas. Calculée
  à chaque rendu, elle serait un nouvel objet à chaque fois, et tout se referait à chaque tracé posé. Deux moyens
  ici, selon que la valeur dépend d'un objet ou d'une liste :
  1. **Un cache par identité, hors de React** : `pageSize(page)` range son résultat dans une `WeakMap` dont la
     clé est l'objet `size` lui-même. Une page réécrite autour de sa taille (`{ ...page, strokes }`) garde le même
     champ, donc la même valeur rendue ; la `WeakMap` oublie l'entrée quand la page disparaît. La fonction
     s'appelle n'importe où (une boucle, un essai, un module sans React), ce qu'un `useMemo` ne permet pas.
  2. **Un état repris pendant le rendu** : la table des positions dépend de toutes les pages. `nextPageTable`
     rend la table d'avant (le même objet) tant que les tailles n'ont pas changé, et l'éditeur la garde dans un
     état qu'il ajuste pendant le rendu (`if (table !== keptTable) keepTable(table)`, le troisième cas de « Vous
     n'avez peut-être pas besoin d'un effet », plus haut). Un `useMemo` sur `notebook.pages` l'aurait refaite à
     chaque tracé, puisque la liste des pages change alors d'identité, et avec elle l'écoute du défilement.
     Côté Angular : un `pipe` pur ne recalcule que si sa référence d'entrée change, ce qui revient au premier
     moyen ; le second est un `distinctUntilChanged` avec un comparateur, posé sur le flux des pages.
- **Une frappe qui passe devant un filtre lourd : `useDeferredValue`** (`features/decor/ImageLibrary.tsx`, #663).
  La recherche de « Mes images » filtre jusqu'à 5 000 images. Le champ est lié à `query`, mis à jour à chaque
  touche ; le filtre, lui, lit `useDeferredValue(query)`, une copie que React laisse en retard d'un rendu quand
  il a mieux à faire. La lettre tapée s'affiche tout de suite, la grille suit dès que le navigateur a un instant,
  et une frappe rapide saute les filtres intermédiaires. Pas de minuterie à régler ni à nettoyer, contrairement à
  un `debounce`. Côté Angular, c'est ce que l'on écrit avec `valueChanges.pipe(debounceTime(…))` ou un `signal`
  lu dans un `computed`, sans avoir à choisir de délai.
- **Une grille virtualisée se virtualise par rangées** (même fichier). `useVirtualizer` compte des lignes, pas
  des cases : la grille lui donne `Math.ceil(images.length / colonnes)` rangées de hauteur fixe, et chaque rangée
  rend ses `colonnes` vignettes. Le nombre de colonnes vient de la largeur mesurée (`ResizeObserver`, lu dans un
  `useLayoutEffect` pour que le premier dessin soit déjà juste). Les vignettes sont en `memo` avec des fonctions
  stables (`useCallback`) : défiler ne redessine que les rangées qui entrent. Le focus au clavier est un « roving
  tabindex » (`useGridKeys`) : la vignette visée peut ne pas être montée, on fait défiler d'abord
  (`scrollToIndex`), on pose le focus à l'image suivante. Côté Angular : `cdk-virtual-scroll-viewport` avec un
  `*cdkVirtualFor` sur des rangées, et `trackBy`.
- **Un travail long hors des composants** (`features/decor/importJob.ts`). L'import d'une collection dure plus
  longtemps que la fenêtre qui l'a lancé : il vit dans un magasin Zustand (`useDecorImport`), pas dans un
  `useState`. Le composant ne fait que lire `phase`, `progress` et appeler `cancel()` ; fermé puis rouvert, il
  retrouve l'import où il en est. Ce qui n'a pas à redessiner l'écran (les fichiers à relire, la demande
  d'arrêt) reste dans des variables de la fermeture du magasin, hors de l'état. Côté Angular, c'est un service
  `providedIn: 'root'` qui expose un `BehaviorSubject` : le composant s'y abonne, le service survit à sa
  destruction.
- **Un texte composé hors du composant** (`features/settings/importSummary.ts`, #656). Le message de fin d'import
  d'une archive dépend de six compteurs. Plutôt que de l'assembler dans le gestionnaire de clic, `importSummary`
  le compose dans une fonction pure qui reçoit le bilan et `t` : le composant n'a plus qu'à l'afficher, et
  l'essai la passe sans rien rendre (ni `render`, ni moteur simulé). `t` est passé en argument, pas lu par un
  hook : une fonction qui appelle `useT()` ne peut s'exécuter que pendant un rendu. Côté Angular : une fonction
  ou un service sans dépendance au `TestBed`, à qui l'on donne le `TranslateService`.
- **Un bouton éteint qui s'explique : `aria-disabled`, pas `disabled`** (`features/ink/NotebookEditor.tsx`, choix
  du papier d'une page que son PDF remplit, ADR 0022 §6). `disabled` sort le bouton du parcours de Tab, lui fait
  perdre le focus s'il l'avait, et la plupart des navigateurs n'affichent plus son `title` : on ne peut ni
  l'atteindre ni savoir pourquoi il est éteint. Avec `aria-disabled`, React laisse le bouton tel quel dans le
  DOM : c'est au gestionnaire de ne rien ouvrir (`onClick={locked ? dire : ouvrir}`) et à la feuille de style
  de lui donner l'allure d'un bouton éteint. Le motif est donné trois fois, à trois publics : `title` (souris),
  `aria-describedby` vers un `<span className="sr-only">` (lecteur d'écran ; l'identifiant vient de `useId`,
  unique même si deux carnets sont ouverts côte à côte), et un message à l'appui (doigt et stylet, où aucune
  info-bulle ne s'affiche). Le sélecteur resté ouvert quand la page en cours devient une page remplie est fermé
  pendant le rendu (`if (paperLocked && paperMenu.anchor) paperMenu.close()`), encore le troisième cas de « Vous
  n'avez peut-être pas besoin d'un effet ». Côté Angular : `[attr.aria-disabled]` plutôt que `[disabled]`, et
  le même garde dans le `(click)`.
- **Un élément qui tient un geste ne se démonte pas pendant ce geste** (`features/whiteboard/ConnectorTools.tsx`,
  lot W1.4). La poignée d'un bout de connecteur prend le pointeur (`setPointerCapture`) : tant que le bouton est
  enfoncé, c'est elle qui reçoit `pointermove` et `pointerup`. Le premier jet retirait tout le cadre de la
  sélection dès que le lien en cours apparaissait (`{!linking && <SelectionLayer …/>}`) : l'élément qui tenait le
  geste disparaissait au premier mouvement, `pointerup` n'arrivait plus nulle part, et le lien restait affiché à
  l'écran. React ne sait rien de la capture du pointeur ; démonter un élément la libère sans rien dire. Le cadre
  reste donc monté pendant un bout tiré, seulement invisible (`opacity: 0` : il garde le pointeur, ce que
  `display: none` ou `visibility: hidden` ne garantissent pas). Même famille : une touche tapée dans un champ
  posé à l'intérieur d'un cadre qui écoute `onKeyDown` remonte jusqu'à lui ; le cadre ignore ce qui vient d'un
  champ (`target.closest('input, textarea')`), sinon Retour arrière dans l'étiquette supprimerait le
  connecteur. Côté Angular : la même chose avec un `*ngIf` sur l'élément qui a la capture, et un
  `(keydown)` d'un parent qui ne filtre pas `event.target`.
- **Rendre un composant hors de la page, pour en lire le résultat** (`features/export/whiteboard.ts`, `iconPaths`,
  lot W1.5). Les pictogrammes des formes sont des composants lucide ; l'export d'un tableau en a besoin en tracés
  SVG, pour le PNG, le SVG et le PDF. Plutôt qu'un second jeu d'icônes, le composant est rendu dans un `div`
  détaché du document, par une racine à lui (`createRoot(div)`), à l'intérieur de `flushSync` : React rend tout
  de suite au lieu de le planifier, et le `div` contient le `<svg>` dès la ligne suivante. On lit ses éléments,
  puis `root.unmount()` rend tout. Aucun `react-dom/server` n'est chargé. Côté Angular, l'équivalent serait un
  `ViewContainerRef.createComponent` suivi de `detectChanges()` et de la lecture de `location.nativeElement`.
- **Donner un morceau de page à une bibliothèque qui tient son DOM** (`features/whiteboard/RichEditor.tsx`, #703).
  ProseMirror crée et modifie lui-même ses éléments ; React ne doit donc jamais redessiner dedans. Le composant ne
  rend qu'un `div` vide avec une `ref`, un effet sans dépendance y crée la vue et la détruit au démontage, et les
  props changeantes (`onText`, `bold`) passent par une seconde `ref` mise à jour après chaque rendu : la vue lit
  toujours les dernières sans être recréée. Côté Angular : `@ViewChild` lu dans `ngAfterViewInit`, et
  `ngOnDestroy` pour détruire.
- **`React.lazy` suspend toujours une fois, même si le module est déjà là** (`WhiteboardView.tsx`, `loadEditor`,
  #703). Précharger l'éditeur ne suffit pas pour qu'il s'ouvre à la première touche : `lazy` attend sa promesse, donc
  un rendu de plus, et le champ n'existe pas encore quand le focus le cherche. Le composant chargé est gardé dans une
  variable du module et utilisé directement ; `lazy` ne sert que s'il n'est pas encore arrivé.
- **Une valeur dérivée se calcule, elle ne se range pas dans un état** (`features/ink/NotebookEditor.tsx`,
  `inkChosen`, #702). « Redresser » n'apparaît au lasso d'un carnet que si la sélection contient de l'encre. Le
  réflexe venu d'Angular serait un champ `hasInk` mis à jour à chaque changement de sélection ; en React, un
  second `useState` tenu à la main finit par diverger du premier (la sélection change, la page change, on oublie
  un cas). `useMemo(() => …, [selection, notebook.pages])` recalcule la réponse quand l'une de ses deux sources
  change, et seulement là. Côté Angular : un `computed()` de signaux, ou un `pipe` pur.
- **Une action qui écrit ne se lance pas dans un effet** (`store/boardConversion.ts`, `BoardConvertDialog.tsx`,
  lot W1.6). « Convertir en tableau blanc » ouvre une fenêtre qui dit « Conversion en cours… », puis rend compte.
  Le premier réflexe serait de lancer la conversion au montage de la fenêtre (`useEffect(() => convertir(), [])`).
  En développement, le mode strict monte, démonte et remonte chaque composant : l'effet partirait deux fois, et
  deux tableaux seraient créés. Un `useRef` « déjà lancé » le masquerait sans régler le fond : un effet sert à
  synchroniser le composant avec quelque chose d'extérieur, pas à déclencher une action de l'utilisateur
  (« Vous n'avez peut-être pas besoin d'un effet », cas des évènements). L'action vit donc dans un magasin
  Zustand (`convert`), appelée par le gestionnaire du menu ; la fenêtre ne fait que lire son état (`status`,
  `report`). Le seul effet qui reste déplace le focus vers « Ouvrir le tableau blanc » quand le compte rendu
  arrive : là, c'est bien le DOM que l'on synchronise. Côté Angular : la conversion serait une méthode d'un
  service, appelée par le `(click)`, et la fenêtre s'abonnerait à son état ; personne ne la lancerait dans
  `ngOnInit`.
- **Charger du code à l'ouverture d'un menu** (`app/useConvertibleBoard.ts`, lot W1.6). Le menu de la page fait
  partie de la coque ; savoir si un diagramme est en mode tableau demande de lire son contenu avec
  `readDiagram`, qui tire la bibliothèque de formes. Un `import` en tête de fichier la mettrait dans le premier
  morceau chargé. `import('…')` dans l'effet du hook la charge seulement quand le menu d'un diagramme s'ouvre,
  en même temps que la page est lue (`Promise.all`). La réponse est gardée hors de React, dans une `Map` du
  module, par page et par date : un état de composant serait perdu à chaque fermeture du menu. Côté Angular :
  un `import()` dans un service, ou une route `loadComponent`.
- **Deux effets, un par question** (`features/editor/whiteboardBlock.tsx`, `usePreview`, lot W1.7). L'aperçu d'un
  tableau dépend de deux choses : « le tableau a-t-il changé ? » et « que faut-il peindre ? ». Dans un seul effet,
  chaque retour à l'écran repeindrait tout. Le premier effet relit la page légère et range la réponse avec
  `setOutline((connu) => (connu?.stamp === lu.stamp ? connu : lu))` : rendre **le même objet** à `setState` ne
  redéclenche rien. Le second dépend de `outline` et ne repart donc que si le tableau a vraiment changé. Côté
  Angular : un `distinctUntilChanged` entre deux `switchMap`.
- **Un effet asynchrone rend ce qu'il a pris, même s'il est parti avant la réponse** (même fichier). React appelle le
  nettoyage tout de suite, sans attendre la promesse. L'effet crée un `AbortController`, le nettoyage l'arrête, et
  chaque `await` est suivi d'une lecture de `signal.aborted`. Le nettoyage lâche aussi l'image partagée
  (`release`), ce qui annule sa préparation si aucun autre bloc ne la tient. C'est le `takeUntilDestroyed`
  d'Angular, ou un `CancellationToken` en C#, écrit à la main.
- **Un rendu conditionnel démonte ce qu'il remplace** (même fichier). « Changer de tableau » rend un autre arbre à la
  place de l'aperçu : au retour, le `<canvas>` est neuf, donc vide, et la `ref` pointe sur lui. Un effet ne le voit
  pas, car une `ref` n'est pas une dépendance. Il faut lui donner la **raison** du démontage (ici `visible &&
!choosing`) : l'effet s'arrête quand le canevas part et repart quand il revient. Côté Angular : un `@ViewChild`
  sous un `@if`, à relire quand la condition change.
- **Partager un travail en cours : garder la promesse, pas son résultat** (`features/book/useBookFigures.ts`, #700).
  L'aperçu et l'export d'un livre ont besoin des mêmes images, longues à rendre. Rangées dans un `useState`, elles
  ne seraient connues qu'au rendu suivant : un export lancé pendant l'aperçu les redessinerait. La promesse rangée
  dans un `useRef` existe dès le premier appel, et le second attend la même. Un échec l'efface, pour qu'un nouvel
  essai soit possible. Chaque appelant peut cesser d'attendre (`unlessAborted`) sans arrêter le travail des autres.
  Côté Angular : un `shareReplay(1)` ; en C#, un `Lazy<Task<T>>`.
- **Une couleur calculée en CSS : la variable locale par `style`** (`features/book/BookReader.tsx`, #709). La
  liseuse pose le papier d'impression sous les dessins, dans du HTML que React n'a pas rendu (`dangerouslySetInnerHTML`) :
  aucun composant à qui passer une prop. `style={{ ['--book-paper' as string]: PRINT.paper }}` sur le conteneur la
  donne à toute la feuille de style en dessous. Côté Angular : `[style.--book-paper]="paper"`.
- **Dépendre d'une valeur, pas de l'objet qui la porte** (`features/book/BookExportDialog.tsx`, #718). La demande
  d'export a besoin de la langue du livre. `useCallback(…, [page])` la recréerait à chaque nouvel objet `page`, et
  l'effet qui compose l'aperçu avec elle. La langue est donc lue avant (`const bookLanguage = page.content?.language`)
  et c'est cette chaîne qui est une dépendance : React compare avec `Object.is`, deux chaînes égales ne relancent
  rien. En C#, c'est la différence entre comparer deux `string` et deux références d'objet.
- **Le gestionnaire clavier d'une carte qui contient un bouton** (`features/templates/TemplateBrowser.tsx`, lot W1.8).
  Une carte de « Mes modèles » s'ouvre avec Entrée ou Espace, et contient un bouton « Supprimer ». `onKeyDown` posé
  sur la carte reçoit aussi les touches frappées sur ce bouton, puisque l'évènement remonte : Entrée sur
  « Supprimer » aurait créé une page. La carte ne répond donc que si `e.target === e.currentTarget`, c'est-à-dire
  si le focus est sur elle et non sur un de ses enfants. `currentTarget` est l'élément qui porte le gestionnaire,
  `target` celui d'où vient l'évènement. Côté Angular : la même garde dans `(keydown.enter)`, avec `$event` ; en
  WPF, `sender` et `e.OriginalSource`.
