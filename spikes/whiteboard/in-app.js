// Mesures du tableau blanc dans l'application elle-même (ADR 0023, amendement du § 2, point 5 :
// « juger la latence et les 60 images par seconde dans l'application, dans WKWebView et
// WebView2 »). À coller dans la console de l'inspecteur web de la fenêtre d'Inkoi (`npm run app`,
// clic droit › Inspecter), une page Tableau blanc ouverte, après avoir activé dans les Réglages
// « Mesurer la latence du trait » (rubrique Développeur) et rouvert la page : la vue expose alors
// `window.__inkoiBoard`.
//
// Ce que le script fait, sans toucher au tableau (aucune écriture) : il déplace et zoome la vue
// image par image, comme `measure.mjs`, et relève l'intervalle entre deux images ; il chronomètre
// « tout afficher » (première fois : les régions sont lues ; seconde fois : elles le sont déjà),
// puis promène la vue jusqu'à ce que des tuiles soient oubliées et mesure le retour.
// La latence du trait ne se scripte pas : elle se lit en haut à gauche du canevas en écrivant au
// stylet ou au pavé (médiane, 95ᵉ centile, maximum), avec la mémoire des tuiles.
(async () => {
  const board = window.__inkoiBoard;
  if (!board) throw new Error('window.__inkoiBoard absent : activez la mesure de la latence.');
  const area = document.querySelector('.wb-canvas').getBoundingClientRect();
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const stats = (gaps) => {
    const sorted = [...gaps].sort((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
    return {
      images: gaps.length,
      'médiane (ms)': +at(0.5).toFixed(1),
      'p95 (ms)': +at(0.95).toFixed(1),
      'max (ms)': +sorted.at(-1).toFixed(1),
      '> 20 ms': gaps.filter((g) => g > 20).length,
      '> 50 ms': gaps.filter((g) => g > 50).length,
    };
  };
  /** Joue `steps` vues, une par image, et rend les intervalles entre images. */
  const play = async (steps, viewAt) => {
    const gaps = [];
    let last = await frame();
    for (let i = 1; i <= steps; i++) {
      board.setView(viewAt(i / steps));
      const now = await frame();
      gaps.push(now - last);
      last = now;
    }
    return gaps;
  };
  const timed = async (action) => {
    const start = performance.now();
    action();
    await board.painted();
    return +(performance.now() - start).toFixed(1);
  };

  const home = { tx: area.width / 2, ty: area.height / 2, zoom: 1 };
  board.setView(home);
  await board.painted();
  const results = {};

  // Déplacement : quatre glisser de 900 × 450 px, 60 images chacun (deux allers, deux retours).
  let from = home;
  const pan = [];
  for (const sign of [-1, -1, 1, 1]) {
    const start = from;
    pan.push(
      ...(await play(60, (t) => ({
        zoom: 1,
        tx: start.tx + sign * 900 * t,
        ty: start.ty + sign * 450 * t,
      }))),
    );
    from = board.view();
  }
  results['déplacement'] = stats(pan);

  // Zoom sous le milieu de l'écran : 100 % → 10 % → 200 % → 100 %, au pas de 2^0,1.
  const zoomTo = (zoom) => ({
    zoom,
    tx: area.width / 2 - ((area.width / 2 - home.tx) / home.zoom) * zoom,
    ty: area.height / 2 - ((area.height / 2 - home.ty) / home.zoom) * zoom,
  });
  const zoom = [];
  for (const [steps, a, b] of [
    [33, 0, -3.3],
    [43, -3.3, 1],
    [10, 1, 0],
  ])
    zoom.push(...(await play(steps, (t) => zoomTo(2 ** (a + (b - a) * t)))));
  results['zoom'] = stats(zoom);

  board.setView(home);
  await board.painted();
  const first = await timed(() => board.fit());
  board.setView(home);
  await board.painted();
  const again = await timed(() => board.fit());

  // Mémoire des tuiles au plafond, puis retour sur une zone oubliée.
  board.setView(home);
  await board.painted();
  let peak = board.stats().tileBytes;
  let steps = 0;
  for (; steps < 400 && board.stats().evicted === 0; steps++) {
    const row = Math.floor(steps / 12);
    const column = row % 2 ? 11 - (steps % 12) : steps % 12;
    board.setView({
      zoom: 1,
      tx: home.tx - (column + 1) * area.width,
      ty: home.ty - row * area.height,
    });
    await board.painted();
    peak = Math.max(peak, board.stats().tileBytes);
  }
  const back = await timed(() => board.setView(home));
  const { tileBudget, evicted, regions, count } = board.stats();
  const mb = (bytes) => Math.round(bytes / 1048576);

  console.table(results);
  console.table({
    'tout afficher, première fois (ms)': first,
    'tout afficher, déjà lu (ms)': again,
    'tuiles au plus (Mo)': mb(peak),
    'plafond (Mo)': mb(tileBudget),
    'tuiles oubliées': evicted,
    'pas avant le plafond': steps,
    'retour sur la zone oubliée (ms)': back,
    'régions lues': regions,
    'objets du tableau': count,
    'densité de l’écran': window.devicePixelRatio,
    'fenêtre du canevas': `${Math.round(area.width)} × ${Math.round(area.height)}`,
  });
})();
