# Prototype du tableau blanc (W1.0, #618)

Prototype mesuré de l'ADR 0023 § 2 : un canevas maison minimal comparé au mode `board` des diagrammes (React Flow),
sur le même tableau de référence fabriqué par le code. Résultats et conclusion : ADR 0023 § 2 et
[docs/PERFORMANCE.md](../../docs/PERFORMANCE.md) (« Tableau blanc : prototype W1.0 »).

Rien n'est enregistré, aucun type de page n'est ajouté. Le prototype ne s'ouvre que dans le moteur de démonstration
(`npm run dev`, `npm run preview`), jamais dans l'application Tauri.

## Ouvrir le prototype

```bash
npm run dev
```

Puis `http://localhost:1420/#whiteboard-prototype` : la fenêtre ouvre le canevas maison. Le sélecteur du haut passe au
mode `board` ; `#whiteboard-prototype?engine=board` l'ouvre directement. `?manual` attend qu'un script choisisse le
moteur (c'est ce que fait `measure.mjs`).

Commandes du canevas maison : glisser ou molette pour déplacer, Ctrl ou ⌘ + molette pour zoomer sous le pointeur,
`p` pour le stylo, `v` ou `h` pour la main, barre d'espace + glisser, `+`, `-`, `0` (100 %), Maj + 1 (tout afficher),
flèches (Maj : grand pas). Le libellé en bas à gauche donne la latence du trait (`inkLatency.ts`).

Code : `src/features/whiteboard/prototype/` (générateur `referenceBoard.ts`, régions et tuiles `spatial.ts`, moteur
`canvasEngine.ts`, composant `CanvasBoard.tsx`, passage au mode `board` `toDiagram.ts`, instruments `probe.ts`,
fenêtre `PrototypeWindow.tsx`), chargé par `React.lazy` depuis `src/main.tsx`.

## Rejouer les mesures

Depuis la racine du dépôt :

```bash
npm run build
```

```bash
npm run preview
```

Dans un autre terminal :

```bash
cd spikes/whiteboard && npm install && npx playwright install chromium webkit
```

```bash
node measure.mjs --browser all --runs 3 --out mesures.json
```

Sans téléchargement, avec un Playwright et un navigateur déjà installés (ni `npm install` ni `playwright install`
ici) :

```bash
node measure.mjs --playwright "$(npm root -g)/playwright" --browser webkit --runs 3 --out webkit.json
```

`--playwright` désigne le dossier du paquet ; ses navigateurs déjà téléchargés servent tels quels. `--executable
<binaire>` lance un autre navigateur présent sur le poste (Chrome ou le « headless shell » pour Chromium), avec un seul
`--browser`.

**Sur un Mac, le « headless shell » de Chromium rend en logiciel par défaut** (WebGL annonce « SwiftShader ») : pour
mesurer avec le GPU, ajouter `--args "--use-angle=metal"` (WebGL annonce alors « ANGLE Metal Renderer »). Chaque
passage écrit le rendu annoncé par WebGL dans son résumé (`rendu …`) et dans le fichier `--out` (`renderer`) : une
mesure dit elle-même si elle a eu le GPU. Le WebKit de Playwright masque ce nom (« Apple GPU », même sans GPU) :
l'usage du GPU n'y est pas vérifiable ainsi.

Options : `--browser chromium|webkit|all`, `--runs 3`, `--dpr 1` (2 pour un écran Retina), `--headed` (fenêtre
visible : sur un Mac, Chromium utilise alors le GPU), `--url http://localhost:4173`,
`--args "<arguments du navigateur>"`, `--engines canvas,board,board-noink` (`board-noink` : le mode `board` sans ses tracés, soit ce qui resterait de
React Flow une fois l'encre passée en tuiles). Une ligne de résumé s'affiche par
passage ; le fichier `--out` garde le détail (images, tâches longues, trace du compositeur de Chromium, mémoire).

Poids ajouté au lot, après `npm run build` :

```bash
node spikes/whiteboard/bundle.mjs
```

### Ce que mesure le script

Pour chaque navigateur, passage et moteur (ordre alterné d'un passage à l'autre), dans une page neuve de 1 280 × 800 :

1. **Ouverture** : du choix du moteur au premier rendu (`firstFrame`), puis jusqu'à ce que la vue soit peinte
   (`painted` : tuiles visibles prêtes pour le canevas, tracés et nœuds présents pour le mode `board`).
2. **Déplacement** : quatre glisser de 900 × 450 px, un pas par image ; intervalles entre images, tâches longues.
3. **Zoom** : Ctrl + molette sous le pointeur, de 100 % à 10 %, à 200 %, puis vers 100 %, au même pas pour les deux
   moteurs (formule de d3-zoom).
4. **Tout afficher**, puis mémoire (tas JavaScript, nombre de nœuds du DOM).
5. **Trait** : quatre tracés de 60 points à 100 %, un point toutes les 8 ms ; latence du point jusqu'à l'image
   suivante (même définition que `inkLatency.ts`), temps de traitement d'un point, temps de fin d'un tracé.

Dans Chromium, déplacement, zoom et tracés sont aussi enregistrés par la trace du compositeur (`PipelineReporter`,
`EventLatency`) : images réellement présentées ou perdues, et délai de l'entrée jusqu'à l'écran, ce que
`requestAnimationFrame` ne voit pas.

### Ce que ces mesures ne disent pas

- Un navigateur sans interface ne vaut pas une vraie WebView : pas de GPU (rastérisation logicielle), pas de stylet
  (les points viennent de la souris simulée), pas d'écran à 120 Hz. Le WebKit de Playwright n'est pas WKWebView ni
  WebKitGTK de Tauri, et il ne donne ni tâches longues ni trace.
- La mémoire est celle du tas JavaScript (`performance.memory`, Chromium seulement) : la mémoire des canevas et de la
  WebView entière se lit dans le Moniteur d'activité (macOS) ou le Gestionnaire des tâches (Windows), à la main.
- Sur un Mac : relancer avec `--headed` et `--dpr 2`, puis essayer le prototype au stylet ou au pavé tactile (latence
  affichée en bas à gauche). La trace de Chromium y voit le GPU.
