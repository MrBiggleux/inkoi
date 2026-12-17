# Banc de mesure du tableau blanc (W1.0, #618 ; W1.2, #620)

Mesures de l'ADR 0023 § 2 et § 6 sur le tableau de référence fabriqué par le code : la **vue du tableau blanc**
(`WhiteboardView`, lot W1.2) contre le mode `board` des diagrammes (React Flow). Résultats :
[docs/PERFORMANCE.md](../../docs/PERFORMANCE.md) (« Tableau blanc : prototype W1.0 », « Tableau blanc : vue (lot
W1.2) ») et ADR 0023.

Né comme le prototype du lot W1.0, qui avait son propre canevas minimal. Depuis le lot W1.2, ce canevas est retiré :
la fenêtre de mesure ouvre le tableau de référence dans la **vraie vue**, rangé dans une page du moteur de
démonstration, lue par régions et écrite comme dans l'application. Elle ne s'ouvre que dans le moteur de
démonstration (`npm run dev`, `npm run preview`), jamais dans l'application Tauri ; pour mesurer dans
l'application, voir « Dans l'application », plus bas.

## Ouvrir le banc

```bash
npm run dev
```

Puis `http://localhost:1420/#whiteboard-prototype` : la fenêtre ouvre la vue du tableau blanc sur le tableau de
référence. Le sélecteur du haut passe au mode `board` ; `#whiteboard-prototype?engine=board` l'ouvre directement.
`?manual` attend qu'un script choisisse le moteur (c'est ce que fait `measure.mjs`).

Code : `src/features/whiteboard/` (géométrie `geometry.ts`, modèle `model.ts`, tableau ouvert `session.ts`, tuiles
`tiles.ts`, moteur `engine.ts`, vue `WhiteboardView.tsx`) et `src/features/whiteboard/prototype/` (générateur
`referenceBoard.ts`, passage au mode `board` `toDiagram.ts`, instruments `probe.ts`, fenêtre `PrototypeWindow.tsx`),
chargé par `React.lazy` depuis `src/main.tsx`.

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

Sur un Mac, pour la vue seule, à la densité d'un écran Retina :

```bash
node measure.mjs --browser chromium --runs 3 --dpr 2 --engines canvas --args "--use-angle=metal" --out mac-gpu.json
```

```bash
node measure.mjs --browser webkit --runs 3 --dpr 2 --engines canvas --out mac-webkit.json
```

Options : `--browser chromium|webkit|all`, `--runs 3`, `--dpr 1` (2 pour un écran Retina), `--headed` (fenêtre
visible : sur un Mac, Chromium utilise alors le GPU), `--url http://localhost:4173`,
`--args "<arguments du navigateur>"`, `--engines canvas,board,board-noink` (`canvas` : la vue du tableau blanc ;
`board-noink` : le mode `board` sans ses tracés). Une ligne de résumé s'affiche par passage ; le fichier `--out` garde
le détail (images, tâches longues, trace du compositeur de Chromium, mémoire).

Poids ajouté au lot, après `npm run build` :

```bash
node spikes/whiteboard/bundle.mjs
```

### Ce que mesure le script

Pour chaque navigateur, passage et moteur (ordre alterné d'un passage à l'autre), dans une page neuve de 1 280 × 800 :

1. **Ouverture** : du choix du moteur au premier rendu (`firstFrame`), lecture de la page légère comprise (`read`),
   puis jusqu'à ce que la vue soit peinte (`painted` : régions de l'écran lues et tuiles prêtes pour la vue ; tracés
   et nœuds présents pour le mode `board`).
2. **Déplacement** : quatre glisser de 900 × 450 px, un pas par image ; intervalles entre images, tâches longues.
3. **Zoom** : Ctrl + molette sous le pointeur, de 100 % à 10 %, à 200 %, puis vers 100 %, au même pas pour les deux
   moteurs (formule de d3-zoom).
4. **Tout afficher** : une première fois (les 300 régions sont lues), puis une seconde depuis la vue de départ
   (`fitAgain` : tout est déjà lu, les tuiles sont gardées). Mémoire (tas JavaScript, nombre de nœuds du DOM).
5. **Mémoire des tuiles et retour sur une zone oubliée** (vue seulement, `forgotten`) : la vue parcourt le tableau
   écran par écran jusqu'à ce que des tuiles soient oubliées au plafond, revient à son point de départ, et mesure le
   temps jusqu'à ce que tout y soit repeint.
6. **Trait** : quatre tracés de 60 points à 100 %, un point toutes les 8 ms ; latence du point jusqu'à l'image
   suivante (même définition que `inkLatency.ts`), temps de traitement d'un point, temps de fin d'un tracé (écriture
   par `whiteboards_write` comprise).

Dans Chromium, déplacement, zoom et tracés sont aussi enregistrés par la trace du compositeur (`PipelineReporter`,
`EventLatency`) : images réellement présentées ou perdues, et délai de l'entrée jusqu'à l'écran, ce que
`requestAnimationFrame` ne voit pas.

### Ce que ces mesures ne disent pas

- **Le moteur de démonstration n'est pas le cœur.** Il lit et écrit sur le fil de l'interface, en mémoire ; le
  cœur travaille à part, en SQLite, et répond par l'IPC de Tauri. Pour s'en approcher, le moteur de démonstration
  répond aux lectures de régions dans une tâche à part et rend du JSON relu, dont le texte est préparé avant la
  mesure (le cœur garde déjà ses régions en texte). Le temps de l'IPC, lui, n'est pas simulé : la première
  ouverture, la première lecture d'une région et le premier « tout afficher » se mesurent dans l'application.
- Un navigateur sans interface ne vaut pas une vraie WebView : pas de GPU (rastérisation logicielle), pas de stylet
  (les points viennent de la souris simulée), pas d'écran à 120 Hz. Le WebKit de Playwright n'est pas WKWebView ni
  WebKitGTK de Tauri, et il ne donne ni tâches longues ni trace.
- La mémoire est celle du tas JavaScript (`performance.memory`, Chromium seulement) et celle que la vue compte pour
  ses tuiles : la mémoire des canevas et de la WebView entière se lit dans le Moniteur d'activité (macOS) ou le
  Gestionnaire des tâches (Windows), à la main.

## Dans l'application

Ce que l'amendement du § 2 de l'ADR demande avant de déclarer les cibles tenues : juger dans WKWebView et WebView2.

1. Fabriquer la base de référence, qui porte le tableau de l'ADR (« Atelier de référence », 2 000 objets et 20 000
   tracés sur 320 régions) :

   ```bash
   cargo run --release -p inkoi-core --example perf -- --generate /tmp/inkoi-reference
   ```

2. Mettre de côté sa propre base, puis poser `/tmp/inkoi-reference/notylus.db` dans le dossier des données de
   l'application (macOS : `~/Library/Application Support/io.github.mrbiggleux.notylus/`), Inkoi fermé.
3. Lancer l'application (`npm run app`), activer dans les Réglages « Mesurer la latence du trait » (rubrique
   Développeur), ouvrir « Atelier de référence ».
4. **Latence du trait** : écrire au stylet ou au pavé ; la médiane, le 95ᵉ centile et le maximum s'affichent en haut
   à gauche du canevas, avec le nombre de tuiles, leur mémoire, leur plafond et le nombre de tuiles oubliées.
5. **Déplacement, zoom, « tout afficher », zone oubliée** : ouvrir l'inspecteur web (clic droit › Inspecter), coller
   le contenu de [`in-app.js`](in-app.js) dans la console. Le script ne fait que déplacer la vue (aucune écriture) et
   affiche deux tableaux : intervalles entre images au déplacement et au zoom, temps de « tout afficher » (première
   fois, puis déjà lu), mémoire des tuiles au plafond et temps de retour sur la zone oubliée.
6. Remettre sa base.

Ce que le script ne voit pas : les images que le compositeur perd après `requestAnimationFrame` (à juger à l'œil et
dans l'onglet Chronologie de l'inspecteur), et la mémoire de la WebView entière (Moniteur d'activité).
