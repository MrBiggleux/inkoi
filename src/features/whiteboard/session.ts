import type {
  RegionKey,
  WhiteboardRegion,
  WhiteboardRegionSummary,
  WhiteboardWrite,
  WhiteboardWritten,
} from '@/lib/types';
import { boardBounds, fromBounds, intersects, regionLabel, union, type Rect } from './geometry';
import {
  byStack,
  objectBox,
  readBackground,
  readItems,
  strokeItem,
  type Background,
  type BoardConnector,
  type BoardObject,
  type BoardStroke,
} from './model';

/*
 * Un tableau blanc ouvert, hors de React et hors du DOM (ADR 0023 § 3) : ce que le cœur en a
 * rendu (enveloppe, résumé des régions, régions lues à l'approche de l'écran), ce que l'on vient
 * d'y écrire, et de quoi annuler.
 *
 * - **Lire** : `need` demande au cœur les régions qui approchent de l'écran, par lots ; la vue les
 *   dessine quand elles arrivent. Loin de l'écran, les régions les moins récemment vues sont
 *   oubliées au-delà d'un nombre d'objets (leurs tuiles restent, tant que la mémoire le permet).
 * - **Écrire** : un geste terminé donne un changement net (`commit`), montré aussitôt et envoyé
 *   au cœur par `whiteboards_write`. Jamais pendant le geste (décision de l'auteur). Le cœur
 *   range, calcule la clé `z` et dit où : sa réponse replace le tracé dans sa région.
 * - **Rien en silence** : une écriture refusée est défaite à l'écran et dite (`onError`). Un tracé
 *   neuf refusé parce que sa région attend son journal (`awaitingJournal`) reste à l'écran, gardé
 *   (`held`), et repart quand l'attente est levée (`retryHeld`). Un « Annuler » ou un « Rétablir »
 *   refusé rend l'écran d'avant lui, et le geste retrouve sa place dans l'historique.
 * - **Lecture et écriture croisées** : une lecture ne remplace jamais ce qu'une écriture partie
 *   ou revenue pendant qu'elle était en route a changé ici (`ReadInFlight.guard`) ; la région est
 *   relue ensuite.
 * - **Journal reçu** : `refresh` reprend l'enveloppe et les résumés, relit les régions à l'écran
 *   et garde ce qui n'a pas encore reçu sa réponse. Ni la vue ni le geste en cours n'y passent.
 *
 * Le cœur reste la source de vérité du rangement (ADR 0006) : la région d'un tracé neuf n'est
 * pas devinée ici, il attend la réponse dans `pending`.
 */

export interface BoardBackend {
  getWhiteboardRegions(pageId: string, regions: RegionKey[]): Promise<WhiteboardRegion[]>;
  writeWhiteboard(pageId: string, write: Partial<WhiteboardWrite>): Promise<WhiteboardWritten>;
}

export interface SessionHooks {
  /** Encre changée dans ce rectangle (`null` : partout) ; `urgent` : à repeindre sans attendre. */
  onInk?: (rect: Rect | null, urgent: boolean) => void;
  /** Écriture refusée ; `held` : tracés neufs gardés à l'écran en attendant le journal. */
  onError?: (error: unknown, held: number) => void;
}

interface LoadedRegion {
  key: RegionKey;
  strokes: BoardStroke[];
  objects: BoardObject[];
  /** Boîte de ses tracés tels qu'ils sont ici (un tracé changé peut dépasser le résumé du cœur). */
  ink: Rect | null;
  /** Passage de `need` où la région a servi pour la dernière fois. */
  used: number;
}

const inkOf = (strokes: readonly BoardStroke[]): Rect | null => {
  let box: Rect | null = null;
  for (const stroke of strokes) box = union(box, stroke.box);
  return box;
};

/** Changement net d'un geste : tracés retirés, tracés ajoutés ou changés (entiers). */
export interface StrokePatch {
  remove: string[];
  put: BoardStroke[];
}

interface HistoryEntry {
  /** Tracés d'avant, par identifiant ; `null` : il n'existait pas. */
  before: Map<string, BoardStroke | null>;
  after: Map<string, BoardStroke | null>;
  /** Rang du geste : ce qui peut s'annuler reste dans l'ordre des gestes. */
  order: number;
}

/** Ce qu'une écriture envoie : un geste, ou ce même geste annulé ou rétabli. */
type Sent = 'commit' | 'undo' | 'redo';

/**
 * Lecture en route. Le cœur a pu la servir avant ou après une écriture qu'elle croise : pour les
 * tracés de ces écritures (`guard`), ce qui est ici fait foi, pas ce qu'elle rapporte.
 */
interface ReadInFlight {
  guard: Set<string>;
}

/**
 * Régions lues par appel, et appels menés de front : des lots assez petits pour ne pas faire de
 * tâche longue à leur arrivée, plusieurs à la fois pour que « tout afficher » (300 régions sur le
 * tableau de référence) n'attende pas une image par lot.
 */
const READ_BATCH = 48;
const READ_PARALLEL = 4;
/** Attente avant de redemander une lecture manquée. */
const RETRY_MS = 1500;
/** Objets et tracés gardés en mémoire au plus, hors de ceux que la vue demande. */
const MAX_LOADED_ITEMS = 120_000;
const HISTORY = 100;

const PENDING = '';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const errorCode = (error: unknown) => (isRecord(error) ? error.code : undefined);

export class BoardSession {
  background: Background = 'none';
  /** Cadres de l'enveloppe, par empilement. */
  frames: BoardObject[] = [];
  connectors: BoardConnector[] = [];
  /** Objets de l'enveloppe qui ne sont ni un cadre ni un connecteur (inconnus à boîte). */
  private envelopeObjects: BoardObject[] = [];
  private summaries = new Map<string, WhiteboardRegionSummary>();
  private regions = new Map<string, LoadedRegion>();
  private loading = new Set<string>();
  private queue: RegionKey[] = [];
  /** Lots en cours de lecture. */
  private reading = 0;
  /**
   * Régions à relire même si elles sont déjà là (journal reçu, écriture refusée ou croisée). La
   * marque tombe au départ de la lecture, pas à son arrivée : posée pendant qu'une lecture est en
   * route, elle en demande une autre.
   */
  private staleRegions = new Set<string>();
  private reads = new Set<ReadInFlight>();
  /** Tracés écrits dont la réponse du cœur n'est pas encore venue : leur région n'est pas connue. */
  private pending: BoardStroke[] = [];
  /** Tracés neufs refusés par une région qui attend son journal : gardés, pas encore écrits. */
  held: BoardStroke[] = [];
  /** Où est chaque tracé : l'étiquette de sa région, ou `''` s'il attend sa réponse. */
  private where = new Map<string, string>();
  /**
   * Tracés changés ici dont l'écriture n'a pas encore reçu sa réponse, et le nombre de ces
   * écritures. Une lecture qui part entre-temps les garde tels qu'ils sont ici.
   */
  private unconfirmed = new Map<string, number>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  /** Gestes faits depuis l'ouverture : le rang du prochain. */
  private gestures = 0;
  private clock = 0;
  private listeners = new Set<() => void>();
  private version = 0;
  private closed = false;
  /** Écritures parties et pas encore revenues (essais, attente avant de quitter). */
  private inFlight = new Set<Promise<unknown>>();

  constructor(
    readonly pageId: string,
    private backend: BoardBackend,
    private hooks: SessionHooks = {},
  ) {}

  /* ------------------------------------------------------------ Abonnement (React) */

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  /** Change à chaque modification de ce que React affiche (objets, enveloppe, historique). */
  snapshot = () => this.version;
  private changed() {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.listeners.clear();
  }

  /** Fin des écritures parties (essais). */
  async settled(): Promise<void> {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  /* -------------------------------------------------------------------- Lecture */

  /** Page légère du cœur : l'enveloppe et le résumé des régions. */
  open(content: unknown) {
    this.readEnvelope(content);
    this.changed();
  }

  private readEnvelope(content: unknown) {
    const fields = isRecord(content) ? content : {};
    this.background = readBackground(fields.background);
    const items = Array.isArray(fields.items) ? fields.items : [];
    const read = readItems(items);
    this.frames = read.objects.filter((o) => o.kind === 'frame');
    this.envelopeObjects = read.objects.filter((o) => o.kind !== 'frame');
    this.connectors = read.connectors;
    this.summaries.clear();
    const regions = Array.isArray(fields.regions) ? fields.regions : [];
    for (const summary of regions as WhiteboardRegionSummary[])
      if (isRecord(summary) && Number.isInteger(summary.rx) && Number.isInteger(summary.ry))
        this.summaries.set(regionLabel(summary), summary);
  }

  /**
   * Journal reçu d'un autre appareil pendant que le tableau est ouvert : l'enveloppe et les
   * résumés sont repris, et chaque région déjà lue ou en cours de lecture est à relire. En
   * attendant, elle reste affichée telle qu'elle était ; une région qui n'existe plus disparaît.
   */
  refresh(content: unknown) {
    this.readEnvelope(content);
    for (const label of [...this.regions.keys()]) {
      if (this.summaries.has(label)) this.staleRegions.add(label);
      else this.dropRegion(label);
    }
    // Une lecture en route date d'avant ce journal : sa région sera relue elle aussi.
    for (const label of this.loading) this.staleRegions.add(label);
    this.hooks.onInk?.(null, false);
    this.changed();
  }

  get regionSummaries(): Iterable<WhiteboardRegionSummary> {
    return this.summaries.values();
  }

  /** Bornes de tout le tableau, sans lire les objets : « tout afficher ». */
  bounds(): Rect | null {
    let bounds = boardBounds(this.summaries.values(), this.frames.map(objectBox));
    for (const stroke of [...this.pending, ...this.held]) bounds = union(bounds, stroke.box);
    return bounds;
  }

  /** Nombre d'objets du tableau, tracés compris, d'après les résumés. */
  count(): number {
    let total = this.frames.length + this.connectors.length + this.envelopeObjects.length;
    for (const summary of this.summaries.values()) total += summary.count;
    return total + this.pending.length + this.held.length;
  }

  get empty(): boolean {
    return this.count() === 0;
  }

  /** Tout ce qui touche le rectangle est-il lu ? Sinon, une tuile peinte serait incomplète. */
  ready(rect: Rect): boolean {
    for (const [label, summary] of this.summaries) {
      if (summary.count <= 0 || this.regions.has(label)) continue;
      // Sans bornes : rien de ce qu'elle porte ne se dessine.
      if (summary.bounds && intersects(fromBounds(summary.bounds), rect)) return false;
    }
    return true;
  }

  /** Demande les régions que la vue montre : lues par lots, les plus proches du centre d'abord. */
  need(keys: RegionKey[], centre?: { x: number; y: number }) {
    this.clock++;
    const wanted: RegionKey[] = [];
    for (const key of keys) {
      const label = regionLabel(key);
      const loaded = this.regions.get(label);
      if (loaded) loaded.used = this.clock;
      if ((loaded && !this.staleRegions.has(label)) || this.loading.has(label)) continue;
      wanted.push(key);
    }
    if (!wanted.length) return;
    if (centre) {
      const distance = (k: RegionKey) =>
        Math.abs((k.rx + 0.5) * 2048 - centre.x) + Math.abs((k.ry + 0.5) * 2048 - centre.y);
      wanted.sort((a, b) => distance(a) - distance(b));
    }
    for (const key of wanted) this.loading.add(regionLabel(key));
    this.queue.push(...wanted);
    this.pump();
  }

  /** Lance les lectures en attente : quelques lots à la fois, traités à leur arrivée. */
  private pump() {
    while (this.reading < READ_PARALLEL && this.queue.length && !this.closed) {
      const batch = this.queue.splice(0, READ_BATCH);
      this.reading++;
      void this.readBatch(batch).finally(() => {
        this.reading--;
        this.pump();
      });
    }
  }

  private async readBatch(batch: RegionKey[]) {
    // La lecture part : ce qui marquera ses régions à partir d'ici en demandera une autre, et
    // les tracés des écritures en route (ou qui partiront avant son retour) sont gardés.
    const read: ReadInFlight = { guard: new Set(this.unconfirmed.keys()) };
    const again = new Set<string>();
    for (const key of batch) {
      const label = regionLabel(key);
      if (this.staleRegions.delete(label)) again.add(label);
    }
    this.reads.add(read);
    let found: WhiteboardRegion[] = [];
    let failed = false;
    try {
      found = await this.backend.getWhiteboardRegions(this.pageId, batch);
    } catch {
      // Lecture manquée : redemandée un peu plus tard, sans boucler à chaque image.
      failed = true;
      clearTimeout(this.retry);
      this.retry = setTimeout(() => {
        if (!this.closed) this.hooks.onInk?.(null, false);
      }, RETRY_MS);
    }
    this.reads.delete(read);
    if (this.closed) return;
    const byLabel = new Map(found.map((region) => [regionLabel(region), region]));
    let ink: Rect | null = null;
    for (const key of batch) {
      const label = regionLabel(key);
      this.loading.delete(label);
      if (failed) {
        // La relecture manquée reste à faire.
        if (again.has(label) && this.regions.has(label)) this.staleRegions.add(label);
        continue;
      }
      const before = this.regions.get(label);
      for (const stroke of before?.strokes ?? []) ink = union(ink, stroke.box);
      const region = this.setRegion(key, byLabel.get(label)?.items ?? [], read.guard);
      for (const stroke of region.strokes) ink = union(ink, stroke.box);
      for (const object of region.objects) ink = union(ink, objectBox(object));
    }
    // Le dessin qui suit redemande aussi les régions marquées pendant la lecture (`need`).
    if (ink) this.hooks.onInk?.(ink, false);
    this.trim();
    this.changed();
  }

  /**
   * Range ce que le cœur a lu d'une région. Pour un tracé gardé (`guard` : une écriture l'a
   * changé pendant que la lecture était en route), ce qui est ici fait foi : il reste où il est,
   * tel qu'il est, et ne revient pas s'il a été retiré ou rangé ailleurs.
   */
  private setRegion(key: RegionKey, items: unknown[], guard: ReadonlySet<string>): LoadedRegion {
    const label = regionLabel(key);
    const old = this.regions.get(label);
    const kept = new Map<string, BoardStroke>();
    for (const stroke of old?.strokes ?? []) {
      if (this.where.get(stroke.id) !== label) continue;
      if (guard.has(stroke.id)) kept.set(stroke.id, stroke);
      else this.where.delete(stroke.id);
    }
    const read = readItems(items);
    const strokes: BoardStroke[] = [];
    for (const stroke of read.strokes) {
      if (guard.has(stroke.id)) {
        const local = kept.get(stroke.id);
        if (local) strokes.push(local);
        kept.delete(stroke.id);
        continue;
      }
      // Le cœur dit où il est : il n'attend plus de réponse (écriture refusée, puis défaite).
      if (this.where.get(stroke.id) === PENDING)
        this.pending = this.pending.filter((other) => other.id !== stroke.id);
      strokes.push(stroke);
    }
    // Gardé ici et absent de ce qui est lu : la lecture date d'avant son écriture.
    strokes.push(...kept.values());
    for (const stroke of strokes) this.where.set(stroke.id, label);
    const region = {
      key,
      strokes,
      objects: read.objects,
      ink: inkOf(strokes),
      used: this.clock,
    };
    this.regions.set(label, region);
    return region;
  }

  private dropRegion(label: string) {
    const region = this.regions.get(label);
    if (!region) return;
    for (const stroke of region.strokes)
      if (this.where.get(stroke.id) === label) this.where.delete(stroke.id);
    this.regions.delete(label);
    this.staleRegions.delete(label);
  }

  /** Au-delà du nombre d'objets gardés, oublie les régions les moins récemment demandées. */
  private trim() {
    let total = 0;
    for (const region of this.regions.values())
      total += region.strokes.length + region.objects.length;
    if (total <= MAX_LOADED_ITEMS) return;
    const old = [...this.regions]
      .filter(([, region]) => region.used < this.clock)
      .sort((a, b) => a[1].used - b[1].used);
    for (const [label, region] of old) {
      if (total <= MAX_LOADED_ITEMS) break;
      total -= region.strokes.length + region.objects.length;
      this.dropRegion(label);
    }
  }

  /** Régions lues (mesures). */
  get loadedRegions() {
    return this.regions.size;
  }

  /** Tracés qui touchent le rectangle, dans l'ordre d'empilement ; ceux sans réponse, devant. */
  strokesIn(rect: Rect): BoardStroke[] {
    const found: BoardStroke[] = [];
    for (const region of this.regions.values()) {
      if (!region.ink || !intersects(region.ink, rect)) continue;
      for (const stroke of region.strokes) if (intersects(stroke.box, rect)) found.push(stroke);
    }
    found.sort(byStack);
    for (const stroke of this.pending) if (intersects(stroke.box, rect)) found.push(stroke);
    for (const stroke of this.held) if (intersects(stroke.box, rect)) found.push(stroke);
    return found;
  }

  /** Objets qui touchent le rectangle (cadres compris), dans l'ordre d'empilement. */
  objectsIn(rect: Rect): BoardObject[] {
    const found = [...this.frames, ...this.envelopeObjects].filter((o) =>
      intersects(objectBox(o), rect),
    );
    for (const region of this.regions.values())
      for (const object of region.objects)
        if (intersects(objectBox(object), rect)) found.push(object);
    return found.sort(byStack);
  }

  /** Boîte d'un objet connu ici, pour le bout d'un connecteur ; `null` s'il n'est pas lu. */
  objectById(id: string): BoardObject | null {
    for (const object of this.frames) if (object.id === id) return object;
    for (const object of this.envelopeObjects) if (object.id === id) return object;
    for (const region of this.regions.values())
      for (const object of region.objects) if (object.id === id) return object;
    return null;
  }

  stroke(id: string): BoardStroke | undefined {
    const label = this.where.get(id);
    if (label === undefined) return this.held.find((s) => s.id === id);
    const list = label === PENDING ? this.pending : this.regions.get(label)?.strokes;
    return list?.find((s) => s.id === id);
  }

  /* ------------------------------------------------------------------- Écriture */

  /** Applique un changement à l'écran, sans l'écrire. Rend la boîte de ce qui a changé. */
  private applyLocal(patch: StrokePatch): Rect | null {
    let ink: Rect | null = null;
    for (const id of patch.remove) {
      const old = this.takeLocal(id);
      if (old) ink = union(ink, old.box);
    }
    for (const stroke of patch.put) {
      const label = this.where.get(stroke.id);
      const list =
        label === undefined
          ? undefined
          : label === PENDING
            ? this.pending
            : this.regions.get(label)?.strokes;
      const index = list ? list.findIndex((s) => s.id === stroke.id) : -1;
      if (list && index >= 0) {
        ink = union(ink, list[index].box);
        list[index] = stroke;
        const region = label ? this.regions.get(label) : undefined;
        if (region) region.ink = inkOf(region.strokes);
      } else {
        this.held = this.held.filter((s) => s.id !== stroke.id);
        this.pending.push(stroke);
        this.where.set(stroke.id, PENDING);
      }
      ink = union(ink, stroke.box);
    }
    return ink;
  }

  private takeLocal(id: string): BoardStroke | undefined {
    const label = this.where.get(id);
    if (label === undefined) {
      const held = this.held.find((s) => s.id === id);
      if (held) this.held = this.held.filter((s) => s !== held);
      return held;
    }
    this.where.delete(id);
    if (label === PENDING) {
      const old = this.pending.find((s) => s.id === id);
      this.pending = this.pending.filter((s) => s.id !== id);
      return old;
    }
    const region = this.regions.get(label);
    const old = region?.strokes.find((s) => s.id === id);
    if (region && old) {
      region.strokes = region.strokes.filter((s) => s !== old);
      region.ink = inkOf(region.strokes);
    }
    return old;
  }

  /**
   * Fin d'un geste : le changement net est montré, gardé pour « Annuler », et écrit. Un tracé
   * retiré qui n'est pas connu ici et un changement sans effet sont ignorés.
   */
  commit(patch: StrokePatch, history = true): Promise<void> {
    const before = new Map<string, BoardStroke | null>();
    const after = new Map<string, BoardStroke | null>();
    const remove = patch.remove.filter((id) => this.stroke(id));
    for (const id of remove) {
      before.set(id, this.stroke(id) ?? null);
      after.set(id, null);
    }
    for (const stroke of patch.put) {
      if (!before.has(stroke.id)) before.set(stroke.id, this.stroke(stroke.id) ?? null);
      after.set(stroke.id, stroke);
    }
    if (!before.size) return Promise.resolve();
    const entry = { before, after, order: this.gestures++ };
    if (history) {
      this.undoStack = [...this.undoStack.slice(-(HISTORY - 1)), entry];
      this.redoStack = [];
    }
    return this.send({ remove, put: patch.put }, entry, 'commit');
  }

  private send(patch: StrokePatch, entry: HistoryEntry, sent: Sent): Promise<void> {
    const ink = this.applyLocal(patch);
    const ids = [...patch.remove, ...patch.put.map((stroke) => stroke.id)];
    for (const id of ids) {
      this.unconfirmed.set(id, (this.unconfirmed.get(id) ?? 0) + 1);
      // Une lecture en route croise cette écriture : elle ne décidera pas de ces tracés.
      for (const read of this.reads) read.guard.add(id);
    }
    if (ink) this.hooks.onInk?.(ink, true);
    this.changed();
    // Geste fait depuis : un « Rétablir » refusé n'a plus sa place dans l'historique.
    const gestures = this.gestures;
    const write = this.backend
      .writeWhiteboard(this.pageId, {
        items: patch.put.map(strokeItem),
        removed: patch.remove,
      })
      .then(
        (written) => {
          this.confirm(ids);
          this.written(written);
        },
        (error: unknown) => {
          this.confirm(ids);
          this.refused(entry, sent, error, gestures !== this.gestures);
        },
      );
    this.inFlight.add(write);
    void write.finally(() => this.inFlight.delete(write));
    return write;
  }

  /** La réponse est venue : cette écriture n'est plus en route pour ces tracés. */
  private confirm(ids: string[]) {
    for (const id of ids) {
      const left = (this.unconfirmed.get(id) ?? 1) - 1;
      if (left > 0) this.unconfirmed.set(id, left);
      else this.unconfirmed.delete(id);
    }
  }

  /** Réponse du cœur : clé `z` et région de chaque tracé, résumés, identifiants renommés. */
  private written(written: WhiteboardWritten) {
    if (this.closed) return;
    let ink: Rect | null = null;
    for (const summary of written.regions) {
      const label = regionLabel(summary);
      if (summary.count > 0) this.summaries.set(label, summary);
      else this.summaries.delete(label);
      // Région réécrite pendant qu'une lecture d'elle est en route : la lecture a pu partir
      // avant. Elle ne défera rien (`guard`), et la région sera relue.
      if (summary.count > 0 && this.loading.has(label)) this.staleRegions.add(label);
    }
    for (const item of written.items) {
      // Retiré depuis l'envoi : rien à ranger. Changé depuis : rangé où le cœur vient de le
      // mettre, la réponse de l'écriture suivante le replacera s'il le faut.
      const stroke = this.stroke(item.id);
      if (!stroke || !item.region) continue;
      const label = regionLabel(item.region);
      stroke.z = item.z;
      stroke.raw = { ...stroke.raw, z: item.z };
      if (this.where.get(item.id) !== label) {
        this.takeLocal(item.id);
        let region = this.regions.get(label);
        if (!region) {
          // Région neuve, ou pas encore lue : le tracé y entre seul, et elle reste à lire.
          region = { key: item.region, strokes: [], objects: [], ink: null, used: this.clock };
          this.regions.set(label, region);
          if (this.summaries.get(label)?.count !== 1) this.staleRegions.add(label);
        }
        // Un identifiant ne sert qu'une fois par région : le tracé rangé ici remplace celui qui
        // y portait le même (doublon de deux régions, dont le cœur vient de viser celui-ci).
        region.strokes = region.strokes.filter((other) => other.id !== item.id);
        region.strokes.push(stroke);
        this.where.set(item.id, label);
      }
      const region = this.regions.get(label);
      if (region) {
        region.strokes.sort(byStack);
        region.ink = inkOf(region.strokes);
      }
      ink = union(ink, stroke.box);
    }
    // Doublon renommé par le cœur (même identifiant dans deux régions après une fusion) : la
    // région qui le porte est relue, pour suivre son nouvel identifiant.
    for (const renamed of written.renamed) this.staleRegions.add(regionLabel(renamed.region));
    if (written.renamed.length) {
      // Les régions réécrites aussi : l'écriture d'ici a pu toucher le mauvais des deux.
      for (const summary of written.regions)
        if (summary.count > 0) this.staleRegions.add(regionLabel(summary));
      this.need([...written.renamed.map((r) => r.region), ...written.regions]);
      ink = null;
      this.hooks.onInk?.(null, false);
    }
    // L'empilement a pu changer (clé reçue) : les tuiles du tracé se repeignent, sans urgence.
    if (ink) this.hooks.onInk?.(ink, false);
    this.changed();
  }

  /**
   * Écriture refusée : défaite à l'écran, et dite. L'écran revient à ce qu'il était avant elle,
   * donc à l'« après » du geste si c'est un « Annuler » qui est refusé.
   *
   * Historique : un geste refusé en sort (le cœur ne l'a pas). Un « Annuler » refusé laisse le
   * geste fait : il revient dans ce qui peut s'annuler, à son rang. Un « Rétablir » refusé le
   * laisse annulé : il revient dans ce qui peut se rétablir, sauf si un geste fait depuis a vidé
   * cette pile.
   */
  private refused(entry: HistoryEntry, sent: Sent, error: unknown, gestureSince: boolean) {
    if (this.closed) return;
    this.undoStack = this.undoStack.filter((e) => e !== entry);
    this.redoStack = this.redoStack.filter((e) => e !== entry);
    if (sent === 'undo')
      this.undoStack = [...this.undoStack, entry].sort((a, b) => a.order - b.order);
    // Rien n'a pu se glisser avant lui : il était le prochain à rétablir, il le redevient.
    if (sent === 'redo' && !gestureSince) this.redoStack.push(entry);
    const applied = sent === 'undo' ? entry.before : entry.after;
    const previous = sent === 'undo' ? entry.after : entry.before;
    const awaiting = errorCode(error) === 'awaitingJournal';
    const back: StrokePatch = { remove: [], put: [] };
    const kept: BoardStroke[] = [];
    for (const [id, old] of previous) {
      const now = applied.get(id) ?? null;
      // Changé de nouveau depuis : c'est l'écriture suivante qui décide de son sort.
      if (now ? this.stroke(id) !== now : !!this.stroke(id)) continue;
      if (old) back.put.push(old);
      // Seul un tracé neuf est gardé : annulé ou rétabli, il est déjà dans l'historique.
      else if (awaiting && now && sent === 'commit') kept.push(now);
      else back.remove.push(id);
    }
    const ink = this.applyLocal(back);
    // Tracé neuf dont la région attend son journal : il reste à l'écran, gardé pour plus tard.
    for (const stroke of kept) {
      this.takeLocal(stroke.id);
      this.held.push(stroke);
    }
    // L'état d'ici n'est plus sûr d'être celui du cœur : les régions lues sont relues, celles
    // dont la lecture est en route aussi.
    for (const label of [...this.regions.keys(), ...this.loading]) this.staleRegions.add(label);
    this.hooks.onInk?.(ink, true);
    this.changed();
    this.hooks.onError?.(error, kept.length);
  }

  /** L'attente est levée : les tracés gardés repartent, en une écriture. */
  retryHeld(): Promise<void> {
    if (!this.held.length) return Promise.resolve();
    const put = this.held;
    this.held = [];
    return this.commit({ remove: [], put });
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** Annule le dernier geste : ce qu'il a ajouté part, ce qu'il a retiré ou changé revient. */
  undo(): Promise<void> {
    return this.replay(this.undoStack, this.redoStack, 'undo');
  }
  redo(): Promise<void> {
    return this.replay(this.redoStack, this.undoStack, 'redo');
  }

  private replay(from: HistoryEntry[], to: HistoryEntry[], sent: 'undo' | 'redo') {
    const entry = from.pop();
    if (!entry) return Promise.resolve();
    to.push(entry);
    const patch: StrokePatch = { remove: [], put: [] };
    for (const [id, stroke] of entry[sent === 'undo' ? 'before' : 'after']) {
      if (stroke) patch.put.push(stroke);
      else if (this.stroke(id)) patch.remove.push(id);
    }
    return this.send(patch, entry, sent);
  }

  /** Fond du tableau : un champ de l'enveloppe, écrit seul. */
  setBackground(background: Background): Promise<void> {
    const before = this.background;
    if (before === background) return Promise.resolve();
    this.background = background;
    this.changed();
    const write = this.backend.writeWhiteboard(this.pageId, { background }).then(
      () => undefined,
      (error: unknown) => {
        if (this.closed) return;
        this.background = before;
        this.changed();
        this.hooks.onError?.(error, 0);
      },
    );
    this.inFlight.add(write);
    void write.finally(() => this.inFlight.delete(write));
    return write;
  }
}
