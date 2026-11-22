// Spike L1.4 : mesure de pdfmake et de Paged.js dans Chromium (Playwright), au plus près d'une
// WebView. Usage : node measure-web.mjs [pdfmake|paged|all] [répétitions]
// (Playwright est préinstallé : NODE_PATH=$(npm root -g) node measure-web.mjs)
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bookCss, bookHtml } from './paged/build-html.mjs';

// Playwright préinstallé, trouvé par NODE_PATH (CommonJS).
const { chromium } = createRequire(import.meta.url)('playwright');

const which = process.argv[2] ?? 'all';
const runs = Number(process.argv[3] ?? 3);
const book = JSON.parse(readFileSync('out/book.json', 'utf8'));
const fontFiles = readdirSync('out/fonts').filter((f) => /^(Literata|Fraunces)/.test(f));

/** Pic du tas JS (taille réservée) et du nombre de nœuds DOM, relevés toutes les 100 ms pendant une mesure. */
async function sampler(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  let peak = 0;
  let nodes = 0;
  let stop = false;
  const loop = (async () => {
    while (!stop) {
      const { metrics } = await cdp.send('Performance.getMetrics');
      const heap = metrics.find((m) => m.name === 'JSHeapTotalSize')?.value ?? 0;
      peak = Math.max(peak, heap);
      nodes = Math.max(nodes, metrics.find((m) => m.name === 'Nodes')?.value ?? 0);
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
  return async () => {
    stop = true;
    await loop;
    return { heapMb: Math.round(peak / 1e6), domNodes: nodes };
  };
}

async function measurePdfmake(browser) {
  const fonts = Object.fromEntries(
    fontFiles.map((f) => [f, readFileSync(join('out/fonts', f)).toString('base64')]),
  );
  const results = [];
  for (let i = 0; i < runs; i++) {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>pdfmake</title>');
    await page.addScriptTag({ content: readFileSync('out/pdfmake.bundle.js', 'utf8') });
    const stop = await sampler(page);
    const r = await page.evaluate(
      ([b, f, h]) => globalThis.renderBook(b, f, { hyphenate: h }),
      [book, fonts, !process.env.SANS_CESURE],
    );
    Object.assign(r, await stop());
    if (i === 0) writeFileSync('out/pdfmake.pdf', Buffer.from(r.pdfBase64, 'base64'));
    delete r.pdfBase64;
    results.push(r);
    console.log('pdfmake', JSON.stringify(r));
    await page.close();
  }
  return results;
}

async function measurePaged(browser) {
  const html = bookHtml(book);
  const css = bookCss(book);
  const results = [];
  for (let i = 0; i < runs; i++) {
    const page = await browser.newPage();
    // Les polices sont servies comme des fichiers locaux (aucune ressource réseau).
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/fonts/'))
        return route.fulfill({
          body: readFileSync(join('out', url.pathname)),
          contentType: 'font/ttf',
        });
      if (url.pathname === '/paged.js')
        return route.fulfill({
          body: readFileSync('node_modules/pagedjs/dist/paged.js'),
          contentType: 'text/javascript',
        });
      if (url.pathname === '/book.css')
        return route.fulfill({ body: css, contentType: 'text/css' });
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="${book.lang}"><head><meta charset="utf-8"><title>${book.title}</title>
<script>window.PagedConfig = { auto: false };</script><script src="/paged.js"></script></head>
<body><template id="book">${html}</template></body></html>`,
      });
    });
    await page.goto('http://livre.local/');
    const stop = await sampler(page);
    const paged = await page.evaluate(async () => {
      await document.fonts.ready;
      const t0 = performance.now();
      const content = document.getElementById('book').content.cloneNode(true);
      const previewer = new Paged.Previewer();
      const flow = await previewer.preview(content, ['/book.css'], document.body);
      return { pages: flow.total, paginateMs: Math.round(performance.now() - t0) };
    });
    const memory = await stop();
    const t1 = Date.now();
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const r = {
      ...paged,
      printMs: Date.now() - t1,
      totalMs: paged.paginateMs + (Date.now() - t1),
      bytes: pdf.length,
      ...memory,
    };
    if (i === 0) writeFileSync('out/paged.pdf', pdf);
    results.push(r);
    console.log('paged', JSON.stringify(r));
    await page.close();
  }
  return results;
}

const browser = await chromium.launch();
if (which === 'pdfmake' || which === 'all') await measurePdfmake(browser);
if (which === 'paged' || which === 'all') await measurePaged(browser);
await browser.close();
