# Notes React pour un développeur Angular

Repères pour lire (et faire évoluer) le code de Notylus quand on vient d'Angular / AngularJS.

| Angular                         | React (dans ce dépôt)                                             | Exemple                                  |
| ------------------------------- | ----------------------------------------------------------------- | ---------------------------------------- |
| Composant + template            | Fonction qui retourne du JSX                                      | `src/app/Sidebar.tsx`                    |
| `@Input()`                      | Props (paramètre de la fonction)                                  | `PageHeader({ page })`                   |
| `@Output()` + `EventEmitter`    | Callback passée en prop                                           | `onChange` de `Segmented`                |
| Service injectable (singleton)  | Store Zustand (`create(...)`) utilisé via un hook                 | `src/store/workspace.ts`                 |
| `ngOnInit` / `ngOnDestroy`      | `useEffect(() => { …; return () => cleanup }, [deps])`            | `PageView.tsx`                           |
| `ChangeDetection`               | Re-rendu quand l'état (`useState`) ou les props changent          | —                                        |
| `ViewChild`                     | `useRef`                                                          | canvas de `NotebookEditor.tsx`           |
| Pipe pur                        | Calcul mémoïsé avec `useMemo`                                     | filtre de `CommandPalette.tsx`           |
| Lazy loading de module          | `React.lazy` + `<Suspense>`                                       | éditeurs dans `PageView.tsx`             |
| `*ngIf` + animations            | `{cond && <X/>}` dans `<AnimatePresence>` (Motion)               | `SettingsDialog.tsx`                     |

## Pièges classiques

- **Les dépendances de `useEffect`** : tout ce qui est lu dans l'effet doit figurer dans le tableau, sinon
  l'effet travaille avec des valeurs périmées (« stale closure »). `useDebouncedCallback` (`src/lib/hooks.ts`)
  contourne le problème en gardant la dernière fonction dans une `ref`.
- **Sélecteurs Zustand** : `useWorkspace((s) => s.pages)` ne re-rend que si `pages` change ; `useWorkspace()`
  sans sélecteur re-rend à chaque modification du store.
- **`key`** : changer la `key` d'un composant le recrée entièrement — pratique pour réinitialiser un éditeur
  quand on change de page (`<motion.article key={page.id}>`).
- **React 19** : `ref` est une prop ordinaire, `forwardRef` n'est plus nécessaire (`slashCommands.tsx`).
- **StrictMode** monte deux fois les composants en développement pour révéler les effets mal nettoyés : c'est
  voulu, pas un bug.
