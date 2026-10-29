# Notes React pour un développeur Angular

Repères pour lire (et faire évoluer) le code de Notylus quand on vient d'Angular / AngularJS.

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

## Pièges classiques

- **Les dépendances de `useEffect`** : tout ce qui est lu dans l'effet doit figurer dans le tableau, sinon
  l'effet travaille avec des valeurs périmées (« stale closure »). `useDebouncedCallback` (`src/lib/hooks.ts`)
  contourne le problème en gardant la dernière fonction dans une `ref`.
- **Sélecteurs Zustand** : `useWorkspace((s) => s.pages)` ne re-rend que si `pages` change ; `useWorkspace()`
  sans sélecteur re-rend à chaque modification du store.
- **`key`** : changer la `key` d'un composant le recrée entièrement — pratique pour réinitialiser un éditeur
  quand on change de page (`<motion.article key={page.id}>`).
- **React 19** : `ref` est une prop ordinaire, `forwardRef` n'est plus nécessaire (`slashCommands.tsx`).
- **Erreurs du moteur** : une commande Tauri rejette un objet `{ code, subject?, detail? }`, pas une `Error`.
  `String(e)` affiche alors `[object Object]` : passer par `describeError(e)` (`src/lib/backend`).
- **`await` au niveau du module** (`backend/index.ts`) : tout module qui importe `backend` attend que le moteur
  soit chargé. `tauri.ts` et `web.ts` ne doivent donc rien importer qui importe `backend` à son tour, sinon les
  deux modules s'attendent mutuellement et l'application reste blanche ; charger ces modules par `await import`
  au moment de l'appel (`web.ts` → `webLinks.ts`).
- **Source externe** (préférences du système, `matchMedia`) : `useSyncExternalStore` plutôt qu'un `useState`
  rempli dans un `useEffect` (`features/theme/useSystemContrast.ts`), comme un `fromEvent` RxJS.
- **StrictMode** monte deux fois les composants en développement pour révéler les effets mal nettoyés : c'est
  voulu, pas un bug.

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
  `nameof()` C# vérifié par le compilateur.
