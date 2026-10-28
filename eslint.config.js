import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// Configuration reprise de Gitsune (ADR 0011) : mêmes règles dans toute la suite du Bestiaire.

export default tseslint.config(
  { ignores: ['dist', 'src-tauri', 'target', 'node_modules', 'docs'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // Un effet ne renvoie qu'une fonction de nettoyage : `useEffect(() => el.scrollTo())`
      // renvoie une promesse dans les Chromium récents, que React appelle ensuite (plantage
      // « l is not a function »). Corps entre accolades, ou `() => void appel()`.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.name=/^use(Layout|Insertion)?Effect$/] > ArrowFunctionExpression.arguments:first-child[expression=true][body.type!='UnaryExpression']",
          message:
            'Un effet ne doit renvoyer qu’une fonction de nettoyage : mettez le corps entre accolades.',
        },
        // Listes déroulantes natives : leur liste ouverte est dessinée par le système (WebView),
        // hors du thème de l'application.
        {
          selector: "JSXOpeningElement[name.name='select']",
          message:
            'Pas de <select> natif (liste dessinée par le système, hors thème) : utilisez <Select> de la suite (#69).',
        },
        {
          selector: "JSXOpeningElement[name.name='datalist']",
          message:
            'Pas de <datalist> natif (suggestions dessinées par le système, hors thème) : utilisez <Combobox> de la suite (#69).',
        },
        {
          selector: 'ImportExpression[source.value=/^@tauri-apps/]',
          message: 'Passez par `backend` (src/lib/backend) : seul backend/tauri.ts appelle Tauri.',
        },
        {
          selector: "JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='list']",
          message:
            'Pas d’attribut `list` (suggestions natives d’un <datalist>, hors thème) : utilisez <Combobox> de la suite (#69).',
        },
      ],
      // Notylus : une déstructuration dont une seule variable est réaffectée reste en `let`.
      'prefer-const': ['error', { destructuring: 'all' }],
      // Notylus : règles « React Compiler » de react-hooks 7, en avertissement le temps de
      // remanier le code existant (#149). Gitsune les applique en erreur : à rétablir ensuite.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      // Contrat interface ↔ moteur (ADR 0004) : `invoke` et les greffons Tauri ne s'appellent
      // que depuis `src/lib/backend/tauri.ts`, derrière l'interface `Backend`.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@tauri-apps/*'],
              message:
                'Passez par `backend` (src/lib/backend) : seul backend/tauri.ts appelle Tauri.',
            },
          ],
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['src/lib/backend/tauri.ts'],
    rules: { 'no-restricted-imports': 'off', 'no-restricted-syntax': 'off' },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
);
