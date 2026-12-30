// Mesures du tableau blanc (ADR 0023 § 2 et § 6) sur le tableau de référence : la vue du lot W1.2
// (#620, `WhiteboardView`, moteur « canvas ») contre le mode `board` des diagrammes (React Flow).
// Né avec le prototype du lot W1.0 (#618), dont le canevas a été remplacé par la vraie vue : la
// page du tableau est lue par régions et écrite comme dans l'application, par le moteur de
// démonstration (sur le fil de l'interface, là où le cœur travaille à part).
//
// Prérequis (voir README.md) : `npm run build` puis `npm run preview` à la racine du dépôt, et
// Playwright installé ici (`npm install && npx playwright install chromium webkit`).
//
//   node measure.mjs [--url http://localhost:4173] [--browser chromium|webkit|all]
//                    [--runs 3] [--dpr 1] [--headed] [--out mesures.json]
//                    [--engines canvas,board[,board-noink]]
//                    [--decorations 200] [--rich]
//                    [--playwright <dossier du paquet>] [--executable <navigateur>]
//                    [--args "--use-angle=metal"]
//
// `--playwright` : un Playwright déjà installé (par exemple `$(npm root -g)/playwright`), au lieu
// de celui de ce dossier. `--executable` : le binaire d'un navigateur déjà présent, avec un seul
// `--browser` (Chromium : Chrome ou le « headless shell » ; WebKit : celui de Playwright).
// Ensemble, ils évitent tout téléchargement de navigateur. `--args` : arguments passés au
// navigateur, séparés par des espaces (sur un Mac, le « headless shell » de Chromium rend en
// logiciel, SwiftShader, sauf avec `--use-angle=metal`).
//
// `--decorations` : autant de décorations posées en plus du tableau de référence (#701).
// `--rich` : tout le texte du tableau mis en forme (#703).
//
// Chaque passage note le rendu annoncé par WebGL (`UNMASKED_RENDERER_WEBGL`) : une mesure dit
// elle-même si elle a eu le GPU (« SwiftShader » ou « llvmpipe » : rendu logiciel).
//
// Pour chaque navigateur, chaque passage et chaque moteur : ouverture, déplacement et zoom
// scriptés, « tout afficher », mémoire des tuiles au plafond et retour sur une zone oubliée (vue
// du tableau seulement), quatre tracés au stylo (latence), mémoire. Les instruments sont dans la
// page (`src/features/whiteboard/prototype/probe.ts`, `window.__inkoiWhiteboard`).
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const require = createRequire(import.meta.url);
const PLAYWRIGHT = option('playwright', null);
const { chromium, webkit } = require(PLAYWRIGHT ? resolve(PLAYWRIGHT) : 'playwright');
const EXECUTABLE = option('executable', null);
const BROWSER_ARGS = (option('args', '') ?? '').split(' ').filter(Boolean);
const URL = option('url', 'http://localhost:4173');
const RUNS = Number(option('runs', '3'));
const DPR = Number(option('dpr', '1'));
const DECORATIONS = Number(option('decorations', '0'));
const RICH = args.includes('--rich');
const HEADED = args.includes('--headed');
const OUT = option('out', null);
const BROWSERS = { chromium, webkit };
const chosen = option('browser', 'all');
const browsers = chosen === 'all' ? ['chromium', 'webkit'] : [chosen];
if (EXECUTABLE && browsers.length > 1) {
  console.error('--executable demande un seul --browser (chromium ou webkit).');
  process.exit(1);
}
// `board-noink` : le mode `board` sans ses tracés, ce qui resterait de React Flow une fois
// l'encre passée en tuiles (option A de l'ADR).
const ENGINES = option('engines', 'canvas,board').split(',');

const round = (n) => (n === null || n === undefined ? n : Math.round(n * 10) / 10);
const probe = (page, fn, arg) => page.evaluate(fn, arg);
/** Attend l'image suivante dans la page : un geste par image, comme une main. */
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
const settle = (page, ms = 400) => page.waitForTimeout(ms);
const percentile = (sorted, q) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null;

/**
 * Chromium seulement : trace du compositeur pendant un geste. `PipelineReporter` dit pour
 * chaque image si elle a été présentée ou perdue (rastérisation et dessin compris, ce que
 * `requestAnimationFrame` ne voit pas) ; `EventLatency` donne, pour chaque évènement d'entrée,
 * le temps jusqu'à sa présentation à l'écran.
 */
async function traced(browser, page, name, gesture) {
  if (name !== 'chromium') return { result: await gesture(), frames: null };
  await browser.startTracing(page, { categories: ['benchmark'] });
  const started = Date.now();
  const result = await gesture();
  const seconds = (Date.now() - started) / 1000;
  const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
  const states = {};
  for (const e of events)
    if (e.name === 'PipelineReporter' && e.ph === 'b') {
      const state = e.args?.frame_reporter?.state ?? 'unknown';
      states[state] = (states[state] ?? 0) + 1;
    }
  const open = new Map();
  const latency = [];
  for (const e of events) {
    if (e.name !== 'EventLatency') continue;
    const id = e.id2?.local ?? e.id;
    if (e.ph === 'b') open.set(id, e);
    else if (e.ph === 'e' && open.has(id)) {
      const begin = open.get(id);
      const type = begin.args?.event_latency?.event_type ?? '';
      if (/MOUSE_(MOVED|DRAGGED)|POINTER|WHEEL/.test(type)) latency.push((e.ts - begin.ts) / 1000);
      open.delete(id);
    }
  }
  latency.sort((a, b) => a - b);
  const presented = (states.STATE_PRESENTED_ALL ?? 0) + (states.STATE_PRESENTED_PARTIAL ?? 0);
  const dropped = states.STATE_DROPPED ?? 0;
  return {
    result,
    frames: {
      presented,
      partial: states.STATE_PRESENTED_PARTIAL ?? 0,
      dropped,
      presentedPerSecond: presented / seconds,
      droppedShare: presented + dropped ? dropped / (presented + dropped) : 0,
      toScreen: latency.length
        ? {
            count: latency.length,
            median: percentile(latency, 0.5),
            p95: percentile(latency, 0.95),
            max: latency.at(-1),
          }
        : null,
    },
  };
}

/** Le rendu annoncé par WebGL : dit si la page a eu le GPU ou un rendu logiciel. */
function rendererOf() {
  const gl = document.createElement('canvas').getContext('webgl');
  if (!gl) return 'WebGL indisponible';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

async function openPage(browser) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: DPR,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(
    `${URL}/#whiteboard-prototype?manual&decorations=${DECORATIONS}${RICH ? '&rich=1' : ''}`,
    {
      waitUntil: 'load',
    },
  );
  await page.waitForFunction(() => window.__inkoiWhiteboard, null, { timeout: 60_000 });
  const ready = await probe(page, () => window.__inkoiWhiteboard.ready);
  const renderer = await probe(page, rendererOf);
  return { context, page, errors, ready, renderer };
}

/** Un glisser de (dx, dy) px en `steps` pas, un pas par image, depuis un point libre. */
async function drag(page, dx, dy, steps) {
  const from = await probe(page, (end) => window.__inkoiWhiteboard.emptyPoint(end), dx < 0);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + (dx * i) / steps, from.y + (dy * i) / steps);
    await frame(page);
  }
  await page.mouse.up();
}

/**
 * Déplacement : deux glisser de 900 × 450 px vers le haut à gauche (la vue découvre 1 800 ×
 * 900 px de tableau neuf), puis deux pour revenir ; 60 images par glisser.
 */
async function pan(page) {
  await probe(page, () => window.__inkoiWhiteboard.frames.start());
  for (const sign of [-1, -1, 1, 1]) await drag(page, sign * 900, sign * 450, 60);
  return probe(page, () => window.__inkoiWhiteboard.frames.stop());
}

/**
 * Zoom à la molette avec Ctrl, sous le pointeur, au pas de 2^0,1 : de 100 % à 10 % (33 pas),
 * à 200 % (43 pas), puis retour vers 100 % (10 pas). Même pas dans les deux moteurs (formule de
 * d3-zoom, pincement ×10 quand le navigateur se dit macOS).
 */
async function zoom(page) {
  const mac = await probe(page, () => navigator.userAgent.includes('Mac'));
  const delta = mac ? 5 : 50;
  const area = await page.evaluate(() => {
    const r = document.querySelector('.react-flow__pane, .wb-live').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(area.x, area.y);
  await probe(page, () => window.__inkoiWhiteboard.frames.start());
  await page.keyboard.down('Control');
  for (const [steps, sign] of [
    [33, 1],
    [43, -1],
    [10, 1],
  ])
    for (let i = 0; i < steps; i++) {
      await page.mouse.wheel(0, sign * delta);
      await frame(page);
    }
  await page.keyboard.up('Control');
  return probe(page, () => window.__inkoiWhiteboard.frames.stop());
}

/**
 * Quatre tracés de 60 points au stylo, un point toutes les 8 ms environ (un stylet envoie ses
 * points à 120 Hz et plus, sans se caler sur les images de l'écran).
 */
async function strokes(page, engine) {
  await page.focus(engine === 'canvas' ? '.wb-canvas' : '.dg-canvas');
  await page.keyboard.press('p');
  const area = await page.evaluate(() => {
    const r = document.querySelector('.dg-ink-live, .wb-live').getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  const before = (await probe(page, () => window.__inkoiWhiteboard.stats())).strokes;
  await probe(page, () => window.__inkoiWhiteboard.latency.start());
  await probe(page, () => window.__inkoiWhiteboard.frames.start());
  const after = [];
  for (let s = 0; s < 4; s++) {
    const x0 = area.x + area.width * 0.25;
    const y0 = area.y + area.height * (0.3 + s * 0.12);
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let k = 1; k <= 60; k++) {
      await page.mouse.move(x0 + k * 6, y0 + Math.sin(k / 4) * 18);
      await page.waitForTimeout(8);
    }
    await page.mouse.up();
    after.push(await probe(page, () => window.__inkoiWhiteboard.afterStroke()));
    await settle(page, 250);
  }
  const frames = await probe(page, () => window.__inkoiWhiteboard.frames.stop());
  const outer = await probe(page, () => window.__inkoiWhiteboard.latency.stop());
  await settle(page, 600);
  const written = (await probe(page, () => window.__inkoiWhiteboard.stats())).strokes - before;
  return { written, outer, after, frames };
}

async function measure(name) {
  const browser = await BROWSERS[name].launch({
    headless: !HEADED,
    args: BROWSER_ARGS,
    ...(EXECUTABLE ? { executablePath: EXECUTABLE } : {}),
  });
  const version = browser.version();
  const runs = [];
  for (let run = 0; run < RUNS; run++) {
    // Ordre alterné d'un passage à l'autre : la machine se fatigue au fil des passages.
    const order = run % 2 ? [...ENGINES].reverse() : ENGINES;
    for (const engine of order) {
      const { context, page, errors, ready, renderer } = await openPage(browser);
      const open = await probe(page, (e) => window.__inkoiWhiteboard.open(e), engine);
      await settle(page);
      const afterOpen = await probe(page, () => window.__inkoiWhiteboard.stats());
      const panned = await traced(browser, page, name, () => pan(page));
      const panReport = { ...panned.result, compositor: panned.frames };
      await settle(page);
      const zoomed = await traced(browser, page, name, () => zoom(page));
      const zoomReport = { ...zoomed.result, compositor: zoomed.frames };
      await settle(page);
      const fit = await probe(page, () => window.__inkoiWhiteboard.fit());
      await settle(page);
      const afterFit = await probe(page, () => window.__inkoiWhiteboard.stats());
      // Une seconde fois : tout est déjà lu, les tuiles sont gardées (vue du tableau seulement).
      const fitAgain =
        engine === 'canvas' ? await probe(page, () => window.__inkoiWhiteboard.fitAgain()) : null;
      // Mémoire des tuiles au plafond, puis retour sur une zone oubliée (vue du tableau), à 100 %
      // sur une vue rouverte.
      let forgotten = null;
      if (engine === 'canvas') {
        await probe(page, (e) => window.__inkoiWhiteboard.open(e), engine);
        await settle(page);
        forgotten = await probe(page, () => window.__inkoiWhiteboard.forgottenReturn());
      }
      // Tracés à 100 %, sur une vue rouverte.
      await probe(page, (e) => window.__inkoiWhiteboard.open(e), engine);
      await settle(page);
      const inked = await traced(browser, page, name, () => strokes(page, engine));
      const ink = { ...inked.result, compositor: inked.frames };
      const final = await probe(page, () => window.__inkoiWhiteboard.stats());
      runs.push({
        run,
        engine,
        renderer,
        ready,
        open,
        afterOpen,
        pan: panReport,
        zoom: zoomReport,
        fit,
        fitAgain,
        afterFit,
        forgotten,
        ink,
        final,
        errors,
      });
      console.log(
        `${name} #${run} ${engine.padEnd(11)} ouverture ${round(open.firstFrame)} ms` +
          ` (lecture ${round(open.read)}, peinte ${round(open.painted)}) · déplacement p95 ${round(panReport.p95)} ms,` +
          ` > 50 ms ${panReport.over50}, tâches ${JSON.stringify(panReport.longTasks)}` +
          ` · zoom p95 ${round(zoomReport.p95)} ms, > 50 ms ${zoomReport.over50},` +
          ` tâches ${JSON.stringify(zoomReport.longTasks)} · tout afficher ${round(fit.painted)} ms` +
          (fitAgain ? ` (déjà lu ${round(fitAgain.painted)} ms)` : '') +
          ` · trait p95 ${round(ink.outer.latency?.p95)} ms (traitement p95` +
          ` ${round(ink.outer.work?.p95)} ms, ${ink.written} tracés écrits) · DOM ${afterOpen.dom}` +
          (forgotten
            ? ` · tuiles ${round(forgotten.peak / 1048576)} / ${round(forgotten.budget / 1048576)} Mo,` +
              ` ${forgotten.evicted} oubliées en ${forgotten.steps} pas, retour ${round(forgotten.back)} ms` +
              ` (tâches ${JSON.stringify(forgotten.longTasks)})`
            : '') +
          ` · rendu ${renderer}` +
          (errors.length ? ` · erreurs ${errors.length}` : ''),
      );
      await context.close();
    }
  }
  await browser.close();
  return { browser: name, version, dpr: DPR, args: BROWSER_ARGS, runs };
}

const results = [];
for (const name of browsers) results.push(await measure(name));
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2));
