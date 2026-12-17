import { intersects, TILE, tileKey, tileRect, type Rect } from './geometry';

/*
 * Mémoire des tuiles de l'encre (ADR 0023 § 6 et amendement du § 2, point 3) : gardées tant
 * qu'elles servent, dans une limite qui suit la plateforme et la densité de l'écran. Au plafond,
 * les tuiles les moins récemment vues sont oubliées, celles de la vue en cours exceptées,
 * toujours gardées. Sans dépendance vers le DOM : le canevas d'une tuile est opaque ici, ce qui
 * laisse essayer la règle sans navigateur (`tiles.test.ts`).
 */

/** Densité à laquelle les tuiles sont peintes : celle de l'écran, plafonnée à 2. */
export const tileRatio = (devicePixelRatio: number) =>
  Math.min(2, Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1));

/** Poids d'une tuile en mémoire (RGBA), à cette densité. */
export const tileBytes = (ratio: number) => Math.round(TILE * ratio) ** 2 * 4;

export interface TilePlatform {
  /** Densité des tuiles (`tileRatio`). */
  ratio: number;
  /** Pointeur principal grossier : téléphone ou tablette. */
  coarse: boolean;
  /** Mémoire de l'appareil en Go, quand le navigateur la donne (Chromium). */
  deviceMemory?: number;
}

const MB = 1024 * 1024;

/**
 * Plafond de la mémoire des tuiles, en octets.
 *
 * - Ordinateur : 96 Mo à densité 1 (384 tuiles, le plafond du prototype), 192 Mo à densité 2
 *   (192 tuiles). Le prototype gardait 96 Mo quelle que soit la densité : à densité 2, la seule
 *   vue en cours en prenait jusqu'à 88.
 * - Téléphone, tablette ou appareil de 4 Go au plus : la moitié.
 * - Jamais moins d'une fois et demie ce que demande la vue en cours (`viewTiles`), pour qu'un
 *   retour d'un pas en arrière retrouve ses tuiles même sur un grand écran.
 */
export function tileBudget(platform: TilePlatform, viewTiles = 0): number {
  const small = platform.coarse || (platform.deviceMemory ?? 8) <= 4;
  const base = (small ? 48 : 96) * MB * platform.ratio;
  return Math.max(base, Math.ceil(viewTiles * 1.5) * tileBytes(platform.ratio));
}

/** Tuiles qu'une vue de cette taille peut demander au pire (une tuile fait 128 px au moins). */
export const worstViewTiles = (width: number, height: number) =>
  (Math.ceil(width / (TILE / 2)) + 1) * (Math.ceil(height / (TILE / 2)) + 1);

export interface Tile<C> {
  canvas: C;
  level: number;
  tx: number;
  ty: number;
  bytes: number;
  /** Image où la tuile a servi pour la dernière fois. */
  used: number;
  /** Son contenu a changé : elle reste affichée, et se repeint dès que possible. */
  stale: boolean;
}

export class TileCache<C> {
  private tiles = new Map<string, Tile<C>>();
  private total = 0;
  /** Tuiles oubliées au plafond depuis l'ouverture (mesures). */
  evicted = 0;

  constructor(public budget: number) {}

  get size() {
    return this.tiles.size;
  }
  get bytes() {
    return this.total;
  }

  get(level: number, tx: number, ty: number): Tile<C> | undefined {
    return this.tiles.get(tileKey(level, tx, ty));
  }

  set(level: number, tx: number, ty: number, canvas: C, bytes: number, used: number) {
    const key = tileKey(level, tx, ty);
    const old = this.tiles.get(key);
    if (old) this.total -= old.bytes;
    this.tiles.set(key, { canvas, level, tx, ty, bytes, used, stale: false });
    this.total += bytes;
  }

  /** Marque à repeindre les tuiles qui touchent le rectangle (toutes sans rectangle). */
  invalidate(rect?: Rect) {
    for (const tile of this.tiles.values())
      if (!rect || intersects(rect, tileRect(tile.level, tile.tx, tile.ty))) tile.stale = true;
  }

  /** Oublie tout (densité de l'écran changée : les tuiles n'ont plus la bonne taille). */
  clear() {
    this.tiles.clear();
    this.total = 0;
  }

  /**
   * Au-delà du plafond, oublie les tuiles les moins récemment vues, sauf celles de `keep` (la vue
   * en cours). Rend le nombre de tuiles oubliées.
   */
  evict(keep: ReadonlySet<string>): number {
    if (this.total <= this.budget) return 0;
    const old = [...this.tiles]
      .filter(([key]) => !keep.has(key))
      .sort((a, b) => a[1].used - b[1].used);
    let dropped = 0;
    for (const [key, tile] of old) {
      if (this.total <= this.budget) break;
      this.tiles.delete(key);
      this.total -= tile.bytes;
      dropped++;
    }
    this.evicted += dropped;
    return dropped;
  }
}
