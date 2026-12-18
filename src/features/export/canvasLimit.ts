import { CANVAS_PROBE } from '@/features/theme/contentColors';

/*
 * Taille d'une image d'export (ADR 0023, lot W1.5) : le PNG d'un tableau entier peut dépasser ce
 * qu'un moteur sait peindre. Un canevas trop grand ne lève souvent aucune erreur : il reste vide,
 * ou n'a pas de contexte. La limite se **mesure** donc à l'exécution, par un essai, plutôt que par
 * un nombre écrit pour un seul moteur :
 *
 * - le **côté** : un canevas d'un pixel de haut, de plus en plus large, dont on peint puis relit le
 *   dernier pixel (recherche par moitiés, une fois par session, quelques millisecondes) ;
 * - la **surface** : le canevas de l'export lui-même, dont on peint puis relit le coin opposé
 *   avant de s'en servir. S'il ne tient pas, l'échelle baisse et l'essai recommence ; la plus
 *   petite surface refusée est retenue pour la session.
 *
 * Mesuré sur un Mac (M4 Pro, 18 décembre 2026) : 65 535 px de côté et 268 Mpx (16 384²) dans
 * Chromium, 262 143 px de côté et 268 Mpx dans WebKit. Ni WebView2, ni WebKitGTK, ni la WKWebView
 * de l'application ne sont mesurées ; l'essai est là pour elles.
 *
 * S'y ajoute un **budget** qui ne dépend d'aucun moteur : 64 Mpx (256 Mo de pixels). Au-delà, le
 * rendu et l'encodage dépassent la cible de 5 s (ADR 0023 § 6) et la mémoire d'une WebView sur un
 * poste modeste ; un tableau entier vu de si loin ne se lit plus de toute façon.
 */

/** Pixels par unité du plan voulus : nets à l'écran comme à l'impression (comme un diagramme). */
export const WANTED_SCALE = 2;
/** Budget de pixels d'une image d'export, quel que soit le moteur. */
export const PIXEL_BUDGET = 64_000_000;

/** Peint puis relit le dernier pixel d'un canevas : vrai s'il est vraiment utilisable. */
export function canvasWorks(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) return false;
    const x = canvas.width - 1;
    const y = canvas.height - 1;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = CANVAS_PROBE.color;
    ctx.fillRect(x, y, 1, 1);
    const pixel = ctx.getImageData(x, y, 1, 1).data;
    ctx.clearRect(x, y, 1, 1);
    ctx.restore();
    const [r, g, b] = CANVAS_PROBE.rgb;
    return pixel[3] === 255 && pixel[0] === r && pixel[1] === g && pixel[2] === b;
  } catch {
    return false;
  }
}

function probe(width: number, height: number): boolean {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    return canvas.width === width && canvas.height === height && canvasWorks(canvas);
  } catch {
    return false;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface CanvasLimits {
  /** Plus grand côté utilisable, en pixels ; 0 : aucun canevas ne peint (rien à mesurer). */
  side: number;
  /** Plus petite surface refusée cette session ; `Infinity` : aucune encore. */
  refused: number;
}

let measured: CanvasLimits | null = null;

/** Côté maximal d'un canevas, mesuré une fois (de 1 024 à 262 144 px). */
export function canvasLimits(): CanvasLimits {
  if (measured) return measured;
  let lo = 1024;
  let hi = 1 << 18;
  // Pas même un canevas de 1 024 pixels : pas de rendu (moteur sans canevas), rien à mesurer.
  if (!probe(lo, 1)) {
    measured = { side: 0, refused: Infinity };
    return measured;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (probe(mid, 1)) lo = mid;
    else hi = mid;
  }
  measured = { side: lo, refused: Infinity };
  return measured;
}

/** Pour les essais : oublie ce qui a été mesuré. */
export function forgetCanvasLimits() {
  measured = null;
}

/** Une surface refusée : les images suivantes resteront en dessous. */
export function noteRefused(area: number) {
  const limits = canvasLimits();
  limits.refused = Math.min(limits.refused, area);
}

export type Reduction = 'side' | 'area' | 'budget';

export interface PngPlan {
  /** Pixels par unité du plan. */
  scale: number;
  width: number;
  height: number;
  /** Pourquoi l'échelle est sous `WANTED_SCALE` ; `null` : elle ne l'est pas. */
  reduced: Reduction | null;
}

/**
 * Taille du PNG d'un morceau de `width × height` unités : `WANTED_SCALE` si elle tient, sinon
 * l'échelle la plus grande qui tienne dans le côté, la surface refusée et le budget.
 */
export function planPng(
  width: number,
  height: number,
  limits: CanvasLimits = canvasLimits(),
  wanted = WANTED_SCALE,
): PngPlan {
  const w = Math.max(width, 1e-6);
  const h = Math.max(height, 1e-6);
  let scale = wanted;
  let reduced: Reduction | null = null;
  const bySide = limits.side ? limits.side / Math.max(w, h) : Infinity;
  if (bySide < scale) {
    scale = bySide;
    reduced = 'side';
  }
  // Un peu sous la surface refusée : l'arrondi des côtés ne doit pas la rattraper.
  const byArea = Number.isFinite(limits.refused)
    ? Math.sqrt((limits.refused * 0.98) / (w * h))
    : Infinity;
  if (byArea < scale) {
    scale = byArea;
    reduced = 'area';
  }
  const byBudget = Math.sqrt(PIXEL_BUDGET / (w * h));
  if (byBudget < scale) {
    scale = byBudget;
    reduced = 'budget';
  }
  return {
    scale,
    width: Math.max(1, Math.min(limits.side || Infinity, Math.floor(w * scale))),
    height: Math.max(1, Math.min(limits.side || Infinity, Math.floor(h * scale))),
    reduced,
  };
}

/**
 * Le canevas d'une image d'export, essayé avant usage : s'il ne se peint pas, sa surface est
 * retenue comme refusée et l'échelle baisse, jusqu'à ce qu'il tienne. `null` : aucun canevas
 * (moteur sans rendu).
 */
export function exportCanvas(
  width: number,
  height: number,
  wanted = WANTED_SCALE,
): { canvas: HTMLCanvasElement; plan: PngPlan } | null {
  // Après un refus, l'essai suivant prend la moitié de la surface refusée : quelques essais au
  // plus, même loin de la limite.
  let ceiling = Infinity;
  if (!canvasLimits().side) return null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const limits = canvasLimits();
    const plan = planPng(
      width,
      height,
      { side: limits.side, refused: Math.min(limits.refused, ceiling) },
      wanted,
    );
    const canvas = document.createElement('canvas');
    canvas.width = plan.width;
    canvas.height = plan.height;
    if (canvas.width === plan.width && canvas.height === plan.height && canvasWorks(canvas))
      return { canvas, plan: ceiling < Infinity ? { ...plan, reduced: 'area' } : plan };
    canvas.width = 0;
    canvas.height = 0;
    const area = plan.width * plan.height;
    if (area <= 1) return null;
    noteRefused(area);
    ceiling = area / 2;
  }
  return null;
}
