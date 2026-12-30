import { pace } from './pace';
import {
  spanRules,
  type FontSpec,
  type Scene,
  type SceneArt,
  type SceneOp,
  type TextSpan,
} from './scene';
import { inkPath, patternStep, patternTile } from './sceneSvg';

/*
 * Une scène de tableau blanc (`scene.ts`) peinte sur un canevas (lot W1.5) : l'export PNG. Les
 * mêmes opérations que le SVG (`sceneSvg.ts`), les mêmes tracés (`Path2D` lit le `d` d'un SVG),
 * les mêmes textes aux mêmes lignes de base. Peint sur le fil de l'interface, par tranches
 * (`pace.ts`) : le canevas voit ainsi les polices chargées par la page, celles de l'écran ; un
 * SVG passé en image ne les verrait pas, et ses lignes ne tomberaient plus aux mêmes endroits.
 */

/** Images décodées d'une scène, par pièce jointe. */
export type PaintImages = ReadonlyMap<
  string,
  CanvasImageSource & { width: number; height: number }
>;

export interface PaintOptions {
  /** Pixels par unité du plan. */
  scale: number;
  images?: PaintImages;
  signal?: AbortSignal;
}

export const cssFont = (font: FontSpec) =>
  `${font.italic ? 'italic ' : ''}${font.weight} ${font.size}px ${font.family}`;

/** Pose une image comme `object-fit: cover` : remplie, centrée, coupée. */
function cover(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource & { width: number; height: number },
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const iw = image.width;
  const ih = image.height;
  if (!iw || !ih || !width || !height) return;
  const k = Math.max(width / iw, height / ih);
  const sw = width / k;
  const sh = height / k;
  ctx.drawImage(image, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, width, height);
}

/** Marge d'un dessin posé sur le canevas : un contour qui touche le bord n'est pas rogné. */
const ART_MARGIN = 4;

/** Un dessin de décoration en image SVG, à la taille où il sera peint (en pixels). */
function artSource(art: SceneArt, width: number, height: number): string {
  const box = `${-ART_MARGIN} ${-ART_MARGIN} ${art.width + 2 * ART_MARGIN} ${art.height + 2 * ART_MARGIN}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${width}" height="${height}" ` +
    `preserveAspectRatio="none"><defs>${art.defs}</defs>${art.body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export class ScenePainter {
  private readonly arts = new Map<string, HTMLImageElement | null>();
  private readonly paths = new Map<string, Path2D>();

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly options: PaintOptions,
  ) {}

  private path(d: string): Path2D {
    let path = this.paths.get(d);
    if (!path) {
      path = new Path2D(d);
      // Les contours des formes reviennent souvent (mêmes tailles) ; l'encre, jamais.
      if (d.length < 2000) this.paths.set(d, path);
    }
    return path;
  }

  private text(op: Extract<SceneOp, { type: 'text' }>) {
    const ctx = this.ctx;
    ctx.font = cssFont(op.font);
    ctx.textAlign = op.anchor === 'middle' ? 'center' : 'left';
    ctx.textBaseline = 'alphabetic';
    for (const line of op.lines) {
      if (!line.text.trim()) continue;
      if (op.halo) {
        ctx.strokeStyle = op.halo;
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);
        ctx.strokeText(line.text, line.x, line.y);
      }
      ctx.fillStyle = op.fill;
      const start = op.anchor === 'middle' ? line.x - line.width / 2 : line.x;
      if (line.spans) this.spans(line.spans, start, line.y);
      else ctx.fillText(line.text, line.x, line.y);
      if (op.underline) {
        ctx.fillRect(
          start,
          line.y + op.font.size * 0.1,
          line.width,
          Math.max(1, op.font.size / 16),
        );
      }
    }
  }

  /** Morceaux d'une ligne de texte riche, bout à bout, chacun dans sa police. */
  private spans(spans: readonly TextSpan[], x: number, y: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = 'left';
    for (const span of spans) {
      ctx.font = cssFont(span.font);
      ctx.fillText(span.text, x, y);
      for (const rule of spanRules(span, x, y))
        ctx.fillRect(rule.x, rule.y, span.width, rule.height);
      x += span.width;
    }
    ctx.restore();
  }

  /**
   * Motif intégré : son SVG, décodé une fois par taille. Le canevas n'a pas de motif de découpe à
   * lui pour une washi tape ; l'image, elle, est le dessin même de l'écran.
   */
  private async art(op: Extract<SceneOp, { type: 'art' }>) {
    const kx = op.width / op.art.width;
    const ky = op.height / op.art.height;
    const width = op.width + 2 * ART_MARGIN * kx;
    const height = op.height + 2 * ART_MARGIN * ky;
    const { scale } = this.options;
    const source = artSource(
      op.art,
      Math.max(1, Math.ceil(width * scale)),
      Math.max(1, Math.ceil(height * scale)),
    );
    let image = this.arts.get(source);
    if (image === undefined) {
      image = new Image();
      image.src = source;
      try {
        await image.decode();
      } catch {
        // Un dessin à nous se décode toujours ; sinon l'export continue sans lui.
        image = null;
      }
      this.arts.set(source, image);
    }
    if (image)
      this.ctx.drawImage(image, op.x - ART_MARGIN * kx, op.y - ART_MARGIN * ky, width, height);
  }

  private pattern(op: Extract<SceneOp, { type: 'pattern' }>) {
    const ctx = this.ctx;
    const scale = this.options.scale;
    // Comme à l'écran, à l'échelle de l'image : un pas qui ne descend pas sous 16 px, des points
    // et des traits d'un pixel (au moins un demi-pixel de l'image).
    const step = patternStep(scale);
    const tile = new Path2D(patternTile(op.kind, step, 1 / scale));
    const { x0, y0, x1, y1 } = op.rect;
    // Une case peinte une fois sur un petit canevas, répétée par le motif du canevas : un tableau
    // entier compte des centaines de milliers de cases.
    const pixels = Math.max(1, Math.round(step * scale));
    const cell = document.createElement('canvas');
    cell.width = cell.height = pixels;
    const tileCtx = cell.getContext('2d');
    if (!tileCtx || typeof DOMMatrix === 'undefined') return;
    tileCtx.scale(pixels / step, pixels / step);
    tileCtx.fillStyle = op.color;
    tileCtx.fill(tile);
    // Le motif copie la case : elle est peinte avant.
    const pattern = ctx.createPattern(cell, 'repeat');
    if (!pattern) return;
    // La case du motif couvre `step` unités, depuis l'origine du plan.
    pattern.setTransform(new DOMMatrix().scale(step / pixels));
    ctx.fillStyle = pattern;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    cell.width = cell.height = 0;
  }

  async op(op: SceneOp, step: () => Promise<void>): Promise<void> {
    const ctx = this.ctx;
    switch (op.type) {
      case 'path': {
        if (!op.d) return;
        const path = this.path(op.d);
        if (op.fill) {
          ctx.globalAlpha = op.fillOpacity ?? 1;
          ctx.fillStyle = op.fill;
          ctx.fill(path);
          ctx.globalAlpha = 1;
        }
        if (op.stroke) {
          ctx.strokeStyle = op.stroke;
          ctx.lineWidth = op.width ?? 1;
          ctx.setLineDash(op.dash ? [...op.dash] : []);
          ctx.lineCap = op.round ? 'round' : 'butt';
          ctx.lineJoin = op.round ? 'round' : 'miter';
          ctx.stroke(path);
          ctx.setLineDash([]);
        }
        return;
      }
      case 'text':
        return this.text(op);
      case 'ink': {
        const d = inkPath(op.stroke);
        if (!d) return;
        ctx.globalAlpha = op.opacity;
        ctx.fillStyle = op.color;
        ctx.fill(new Path2D(d));
        ctx.globalAlpha = 1;
        return step();
      }
      case 'art':
        return this.art(op);
      case 'image': {
        const image = this.options.images?.get(op.ref);
        if (image) cover(ctx, image, op.x, op.y, op.width, op.height);
        return;
      }
      case 'icon': {
        const k = op.size / 24;
        ctx.save();
        ctx.transform(k, 0, 0, k, op.x, op.y);
        ctx.strokeStyle = op.color;
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);
        for (const d of op.paths) ctx.stroke(this.path(d));
        ctx.restore();
        return;
      }
      case 'pattern':
        return this.pattern(op);
      case 'group': {
        ctx.save();
        if (op.matrix) ctx.transform(...op.matrix);
        if (op.clip) {
          const { x, y, width, height, radius } = op.clip;
          const clip = new Path2D();
          const r = Math.max(0, Math.min(radius, width / 2, height / 2));
          if (r && typeof clip.roundRect === 'function') clip.roundRect(x, y, width, height, r);
          else clip.rect(x, y, width, height);
          ctx.clip(clip);
        }
        try {
          for (const child of op.ops) await this.op(child, step);
        } finally {
          ctx.restore();
        }
        return;
      }
    }
  }

  /** Peint la scène entière, papier compris, en rendant la main entre deux tranches. */
  async paint(scene: Scene): Promise<void> {
    const { ctx } = this;
    const { scale } = this.options;
    const timer = pace(this.options.signal);
    const step = async () => {
      if (!timer.due()) return;
      await timer.pause();
    };
    ctx.setTransform(scale, 0, 0, scale, -scene.rect.x0 * scale, -scene.rect.y0 * scale);
    ctx.fillStyle = scene.paper;
    ctx.fillRect(
      scene.rect.x0,
      scene.rect.y0,
      scene.rect.x1 - scene.rect.x0,
      scene.rect.y1 - scene.rect.y0,
    );
    for (const op of scene.ops) {
      await this.op(op, step);
      await step();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}
