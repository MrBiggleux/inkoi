import type {
  RegionKey,
  WhiteboardPlace,
  WhiteboardRegion,
  WhiteboardRegionSummary,
  WhiteboardWrite,
  WhiteboardWritten,
} from '@/lib/types';
import { boardBounds, fromBounds, intersects, regionLabel, union, type Rect } from './geometry';
import { unstackedConnector, withPoints, type Measure } from './connectors';
import {
  byStack,
  isConnector,
  isObject,
  isStroke,
  itemBox,
  itemRaw,
  objectBox,
  reachBox,
  readBackground,
  readItems,
  type Background,
  type BoardConnector,
  type BoardItem,
  type BoardObject,
  type BoardStroke,
} from './model';
import { occupiedBox, unstacked } from './objects';

/*
 * Un tableau blanc ouvert, hors de React et hors du DOM (ADR 0023 § 3) : ce que le cœur en a
 * rendu (enveloppe, résumé des régions, régions lues à l'approche de l'écran), ce que l'on vient
 * d'y écrire, et de quoi annuler. Tracés, objets (post-its, formes, textes, images, cadres) et
 * connecteurs passent par les mêmes règles.
 *
 * - **Lire** : `need` demande au cœur les régions qui approchent de l'écran, par lots ; la vue les
 *   dessine quand elles arrivent. Loin de l'écran, les régions les moins récemment vues sont
 *   oubliées au-delà d'un nombre d'objets (leurs tuiles restent, tant que la mémoire le permet).
 * - **Écrire** : un geste terminé donne un changement net (`commit`), montré aussitôt et envoyé
 *   au cœur par `whiteboards_write`. Jamais pendant le geste (décision de l'auteur). Le cœur
 *   range, calcule la clé `z` et dit où : sa réponse replace l'objet dans sa région. Une place
 *   demandée dans l'empilement (`places`) se montre par une clé provisoire en attendant la sienne.
 * - **Rien en silence** : une écriture refusée est défaite à l'écran et dite (`onError`). L'écran
 *   revient à ce que le cœur a (`Flight.core`), pas à ce que montrait le geste d'avant : deux
 *   écritures du même objet refusées coup sur coup ne laissent rien que le cœur n'a pas. Un objet
 *   neuf refusé parce que sa région attend son journal (`awaitingJournal`) reste à l'écran, gardé
 *   (`held`), et repart quand l'attente est levée (`retryHeld`).
 * - **Historique** : un geste est à annuler si le cœur l'a, à rétablir s'il l'a eu, et en sort
 *   s'il ne l'a jamais eu ; sa place se décide quand toutes ses écritures sont revenues.
 * - **Lecture et écriture croisées** : une lecture ne remplace jamais ce qu'une écriture partie
 *   ou revenue pendant qu'elle était en route a changé ici (`ReadInFlight.guard`) ; la région est
 *   relue ensuite. L'enveloppe et les résumés, eux, ne sont repris que d'une lecture qui n'a
 *   croisé aucune écriture, et c'est le tableau qui la fait (`refresh`) : une page relue par un
 *   autre que lui a pu partir avant une écriture déjà confirmée ici.
 * - **Journal reçu** : `refresh` relit l'enveloppe et les régions à l'écran, et garde ce qui n'a
 *   pas encore reçu sa réponse. Ni la vue ni le geste en cours n'y passent.
 * - **Connecteurs** (lot W1.4) : ils sont dans l'enveloppe, donc tous lus à l'ouverture, et
 *   s'écrivent comme un objet. Deux choses leur sont propres. Le **dernier point connu** de leurs
 *   bouts suit les objets : un geste qui écrit ou retire un objet relié réécrit aussi ses
 *   connecteurs, dans la même écriture et le même geste à annuler (`commit`). Et un **bout
 *   disparu** (`lost`) : c'est le cœur qui le dit, à la lecture de l'enveloppe et dans la réponse
 *   d'une écriture ; la vue ne peut pas distinguer seule un objet supprimé d'un objet dont la
 *   région n'est pas lue.
 *
 * Le cœur reste la source de vérité du rangement (ADR 0006) : la région d'un objet neuf n'est
 * pas devinée ici, il attend la réponse dans `pending`.
 */

export interface BoardBackend {
  /** La page légère : l'enveloppe et le résumé des régions. */
  getPage(pageId: string): Promise<{ content: unknown }>;
  getWhiteboardRegions(pageId: string, regions: RegionKey[]): Promise<WhiteboardRegion[]>;
  writeWhiteboard(pageId: string, write: Partial<WhiteboardWrite>): Promise<WhiteboardWritten>;
}

export interface SessionHooks {
  /** Encre changée dans ce rectangle (`null` : partout) ; `urgent` : à repeindre sans attendre. */
  onInk?: (rect: Rect | null, urgent: boolean) => void;
  /** Écriture refusée ; `held` : objets neufs gardés à l'écran en attendant le journal. */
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

/** La boîte, agrandie de celle de l'objet s'il en a une (un connecteur sans point n'en a pas). */
const grownBy = (box: Rect | null, item: BoardItem): Rect | null => {
  const own = itemBox(item);
  return own ? union(box, own) : box;
};

const inkOf = (strokes: readonly BoardStroke[]): Rect | null => {
  let box: Rect | null = null;
  for (const stroke of strokes) box = union(box, stroke.box);
  return box;
};

/**
 * Changement net d'un geste : objets retirés, objets ajoutés ou changés (entiers), et places
 * demandées dans l'empilement pour certains de ceux que l'on écrit.
 */
export interface BoardPatch {
  remove: string[];
  put: BoardItem[];
  places?: WhiteboardPlace[];
}
/** Nom d'avant le lot W1.3, quand un geste ne portait que des tracés. */
export type StrokePatch = BoardPatch;

export interface CommitOptions {
  /** Faux : le geste n'entre pas dans l'historique. */
  history?: boolean;
  /**
   * Gestes à ne compter qu'une fois dans l'historique (une frappe écrite en plusieurs fois) :
   * tant que le dernier geste porte la même marque, celui-ci le prolonge.
   */
  merge?: string;
}

interface HistoryEntry {
  /** Objets d'avant, par identifiant ; `null` : il n'existait pas. */
  before: Map<string, BoardItem | null>;
  after: Map<string, BoardItem | null>;
  places: WhiteboardPlace[];
  /** Rang du geste : ce qui peut s'annuler reste dans l'ordre des gestes. */
  order: number;
  /** Écritures de ce geste (lui, annulé ou rétabli) parties et pas encore revenues. */
  flying: number;
  /** Le cœur a son « après ». */
  applied: boolean;
  /** Le cœur l'a eu au moins une fois : il peut se rétablir. */
  known: boolean;
  tracked: boolean;
  /** Ce qui pouvait se rétablir quand il a été annulé ; un geste neuf depuis l'en sort. */
  redoEpoch: number;
  merge?: string;
}

/** Ce qu'une écriture envoie : un geste, ou ce même geste annulé ou rétabli. */
type Sent = 'commit' | 'undo' | 'redo';

/**
 * Objet dont une écriture au moins est en route : ce que le cœur en a (au dernier retour), où,
 * et combien d'écritures restent à revenir. Une écriture refusée y ramène l'écran, quand plus
 * aucune autre ne décide de son sort.
 */
interface Flight {
  core: BoardItem | null;
  /** Où le cœur le range (région, enveloppe) ; `undefined` : nulle part, ou pas encore dit. */
  label: string | undefined;
  count: number;
}

/**
 * Lecture en route. Le cœur a pu la servir avant ou après une écriture qu'elle croise : pour les
 * objets de ces écritures (`guard`), ce qui est ici fait foi, pas ce qu'elle rapporte.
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

/** Étiquettes de `where`, à côté de celles des régions : sans réponse du cœur, et l'enveloppe. */
const PENDING = '';
const ENVELOPE = '@';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const errorCode = (error: unknown) => (isRecord(error) ? error.code : undefined);
const sameSummary = (a: WhiteboardRegionSummary | undefined, b: WhiteboardRegionSummary) =>
  !!a && a.count === b.count && JSON.stringify(a.bounds) === JSON.stringify(b.bounds);

export class BoardSession {
  background: Background = 'none';
  /** Cadres de l'enveloppe, par empilement. */
  frames: BoardObject[] = [];
  /** Connecteurs de l'enveloppe, par empilement ; ceux qui attendent leur réponse n'y sont pas. */
  connectors: BoardConnector[] = [];
  /**
   * Objets visés par un bout de connecteur que le tableau n'a plus, d'après le cœur (`lostEnds`
   * de la page légère, `ends` d'une réponse). Un objet retiré ici y entre aussitôt, en attendant
   * la réponse.
   */
  private lost = new Set<string>();
  /** Hauteur affichée d'un texte (le moteur du canevas la donne) : l'accroche de son côté du bas. */
  measure: Measure = () => null;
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
  /** Objets écrits dont la réponse du cœur n'est pas encore venue : leur région n'est pas connue. */
  private pending: BoardItem[] = [];
  /** Objets neufs refusés par une région qui attend son journal : gardés, pas encore écrits. */
  held: BoardItem[] = [];
  /** Où est chaque objet : sa région, l'enveloppe (`@`), ou `''` s'il attend sa réponse. */
  private where = new Map<string, string>();
  /** Objets dont une écriture est en route, et ce que le cœur en a. */
  private flights = new Map<string, Flight>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  /** Gestes faits depuis l'ouverture : le rang du prochain. */
  private gestures = 0;
  /** Change à chaque geste neuf, qui vide ce qui pouvait se rétablir. */
  private redoEpoch = 0;
  /** Clés provisoires données ici, en attendant celles du cœur. */
  private provisional = 0;
  private clock = 0;
  private listeners = new Set<() => void>();
  private version = 0;
  private closed = false;
  /** Écritures parties et pas encore revenues (essais, attente avant de quitter). */
  private inFlight = new Set<Promise<unknown>>();
  /** Écritures envoyées depuis l'ouverture : une lecture de l'enveloppe qui en croise une ne vaut pas. */
  private epoch = 0;
  /** L'enveloppe est à relire (journal reçu, écriture refusée). */
  private envelopeWanted = false;
  private pulling: Promise<void> | null = null;
  private envelopeRetry: ReturnType<typeof setTimeout> | undefined;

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
    clearTimeout(this.envelopeRetry);
    this.listeners.clear();
  }

  private async writesDone(): Promise<void> {
    while (this.inFlight.size) await Promise.allSettled([...this.inFlight]);
  }

  /** Fin des écritures parties et de la relecture de l'enveloppe (essais, attente avant de quitter). */
  async settled(): Promise<void> {
    while (this.inFlight.size || this.pulling) {
      await this.writesDone();
      await this.pulling;
    }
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
    for (const [id, label] of this.where) if (label === ENVELOPE) this.where.delete(id);
    this.frames = read.objects.filter((o) => o.kind === 'frame');
    this.envelopeObjects = read.objects.filter((o) => o.kind !== 'frame');
    this.connectors = read.connectors;
    for (const item of [...read.objects, ...read.connectors]) this.where.set(item.id, ENVELOPE);
    // Bouts disparus : la liste du cœur remplace celle d'ici, cette lecture n'a croisé aucune
    // écriture. Une page sans cette liste (tableau resté entier dans son JSON) n'en dit rien.
    const lost = Array.isArray(fields.lostEnds) ? fields.lostEnds : [];
    this.lost = new Set(lost.filter((id): id is string => typeof id === 'string'));
    this.summaries.clear();
    const regions = Array.isArray(fields.regions) ? fields.regions : [];
    for (const summary of regions as WhiteboardRegionSummary[])
      if (isRecord(summary) && Number.isInteger(summary.rx) && Number.isInteger(summary.ry))
        this.summaries.set(regionLabel(summary), summary);
  }

  /**
   * Journal reçu d'un autre appareil pendant que le tableau est ouvert (ou version restaurée) :
   * chaque région déjà lue ou en cours de lecture est à relire, et l'enveloppe aussi. En
   * attendant, tout reste affiché tel quel.
   *
   * L'enveloppe est relue ici, pas reprise de la page que la vue vient de recevoir : cette page
   * a pu être lue avant une écriture dont la réponse est déjà venue, et ses résumés effaceraient
   * de l'écran ce que le cœur a bien (`pull`).
   */
  refresh() {
    for (const label of [...this.regions.keys(), ...this.loading]) this.staleRegions.add(label);
    this.hooks.onInk?.(null, false);
    this.pull();
  }

  /**
   * Relit l'enveloppe et les résumés, jusqu'à une lecture qui ne croise aucune écriture : partie
   * une fois les écritures revenues, et rejetée si une autre est partie avant son retour. Tant
   * qu'une écriture est en route, l'enveloppe est ce que les réponses du cœur en disent.
   */
  private pull() {
    this.envelopeWanted = true;
    if (this.pulling || this.closed) return;
    clearTimeout(this.envelopeRetry);
    const task = (async () => {
      while (this.envelopeWanted && !this.closed) {
        await this.writesDone();
        if (this.closed) return;
        this.envelopeWanted = false;
        const epoch = this.epoch;
        let page: { content: unknown };
        try {
          page = await this.backend.getPage(this.pageId);
        } catch {
          // Lecture manquée : redemandée un peu plus tard, sans boucler.
          if (!this.closed) this.envelopeRetry = setTimeout(() => this.pull(), RETRY_MS);
          return;
        }
        if (this.closed) return;
        if (epoch !== this.epoch) this.envelopeWanted = true;
        else this.applyEnvelope(page.content);
      }
    })().finally(() => {
      if (this.pulling === task) this.pulling = null;
    });
    this.pulling = task;
  }

  /** Enveloppe relue sans croiser d'écriture : elle remplace celle d'ici. */
  private applyEnvelope(content: unknown) {
    const before = new Map(this.summaries);
    this.readEnvelope(content);
    for (const label of [...this.regions.keys()]) {
      const summary = this.summaries.get(label);
      // Une région qui n'existe plus disparaît ; une région changée depuis sa lecture est relue.
      if (!summary) this.dropRegion(label);
      else if (!sameSummary(before.get(label), summary)) this.staleRegions.add(label);
    }
    this.hooks.onInk?.(null, false);
    this.changed();
  }

  get regionSummaries(): Iterable<WhiteboardRegionSummary> {
    return this.summaries.values();
  }

  /** Bornes de tout le tableau, sans lire les objets : « tout afficher ». */
  bounds(): Rect | null {
    let bounds = boardBounds(this.summaries.values(), this.frames.map(objectBox));
    // Un connecteur n'entre dans aucune borne (§ 3).
    for (const item of [...this.pending, ...this.held])
      if (!isConnector(item)) bounds = grownBy(bounds, item);
    return bounds;
  }

  /**
   * Ce que le tableau occupe, pour savoir si une place est libre (pose d'un modèle, lot W1.8).
   * **Tout le tableau**, pas seulement ce qui est monté à l'écran : les cadres (tous dans
   * l'enveloppe), la boîte exacte de chaque tracé et de chaque objet d'une région lue en entier,
   * et, pour une région qui n'est pas lue ici (ou seulement en partie), les bornes que le cœur en
   * donne dans son résumé. Un connecteur ne compte pas : il suit ses objets (§ 3).
   *
   * Limite : dans ces bornes, un texte ne compte que pour sa première ligne (le cœur ne met pas
   * de texte en page). Les lignes suivantes d'un long texte jamais lu peuvent être recouvertes.
   */
  occupied(measure?: (object: BoardObject) => number | null): Rect[] {
    const boxes: Rect[] = [];
    const add = (item: BoardItem) => {
      if (isStroke(item)) boxes.push(item.box);
      else if (isObject(item)) boxes.push(occupiedBox(item, measure?.(item)));
    };
    for (const frame of this.frames) add(frame);
    for (const object of this.envelopeObjects) add(object);
    for (const item of [...this.pending, ...this.held]) add(item);
    for (const region of this.regions.values()) {
      for (const stroke of region.strokes) add(stroke);
      for (const object of region.objects) add(object);
    }
    for (const [label, summary] of this.summaries) {
      const whole =
        this.regions.has(label) && !this.staleRegions.has(label) && !this.loading.has(label);
      if (!whole && summary.bounds) boxes.push(fromBounds(summary.bounds));
    }
    return boxes;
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
    // les objets des écritures en route (ou qui partiront avant son retour) sont gardés.
    const read: ReadInFlight = { guard: new Set(this.flights.keys()) };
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
   * Range ce que le cœur a lu d'une région. Pour un objet gardé (`guard` : une écriture l'a
   * changé pendant que la lecture était en route), ce qui est ici fait foi : il reste où il est,
   * tel qu'il est, et ne revient pas s'il a été retiré ou rangé ailleurs.
   */
  private setRegion(key: RegionKey, items: unknown[], guard: ReadonlySet<string>): LoadedRegion {
    const label = regionLabel(key);
    const old = this.regions.get(label);
    const kept = new Map<string, BoardStroke | BoardObject>();
    for (const item of [...(old?.strokes ?? []), ...(old?.objects ?? [])]) {
      if (this.where.get(item.id) !== label) continue;
      if (guard.has(item.id)) kept.set(item.id, item);
      else this.where.delete(item.id);
    }
    const read = readItems(items);
    const region: LoadedRegion = { key, strokes: [], objects: [], ink: null, used: this.clock };
    const push = (item: BoardStroke | BoardObject) =>
      isStroke(item) ? region.strokes.push(item) : region.objects.push(item);
    for (const item of [...read.strokes, ...read.objects]) {
      if (guard.has(item.id)) {
        const local = kept.get(item.id);
        if (local) push(local);
        kept.delete(item.id);
        continue;
      }
      const at = this.where.get(item.id);
      // Le cœur dit où il est : il n'attend plus de réponse.
      if (at === PENDING) this.pending = this.pending.filter((other) => other.id !== item.id);
      // Un objet n'a qu'une place sur le tableau : lu ici, il n'est plus dans la région qu'un
      // autre appareil lui a fait quitter. (Un tracé peut être dans deux régions : § 4.)
      else if (at !== undefined && at !== label && !isStroke(item)) this.unlist(at, item.id);
      push(item);
    }
    // Gardé ici et absent de ce qui est lu : la lecture date d'avant son écriture.
    for (const item of kept.values()) push(item);
    for (const item of [...region.strokes, ...region.objects]) this.where.set(item.id, label);
    region.ink = inkOf(region.strokes);
    this.regions.set(label, region);
    return region;
  }

  private dropRegion(label: string) {
    const region = this.regions.get(label);
    if (!region) return;
    for (const item of [...region.strokes, ...region.objects])
      if (this.where.get(item.id) === label) this.where.delete(item.id);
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
    for (const item of [...this.pending, ...this.held])
      if (isStroke(item) && intersects(item.box, rect)) found.push(item);
    return found;
  }

  /**
   * Objets qui touchent le rectangle (cadres compris), dans l'ordre d'empilement ; un objet qui
   * attend sa réponse y est à la place demandée, par sa clé provisoire. Un texte compte pour
   * toute sa hauteur (`reachBox`), pas pour la ligne que le cœur lui range : `measure` rend celle
   * que l'écran lui a donnée, quand il est monté.
   */
  objectsIn(rect: Rect, measure?: (object: BoardObject) => number | null): BoardObject[] {
    const touches = (object: BoardObject) =>
      intersects(reachBox(object, object.height === null ? measure?.(object) : null), rect);
    const found = [...this.frames, ...this.envelopeObjects].filter(touches);
    for (const region of this.regions.values())
      for (const object of region.objects) if (touches(object)) found.push(object);
    for (const item of [...this.pending, ...this.held])
      if (isObject(item) && touches(item)) found.push(item);
    return found.sort(byStack);
  }

  /**
   * Connecteurs à dessiner, dans l'ordre d'empilement : ceux de l'enveloppe, et ceux qui attendent
   * leur réponse ou leur journal, à la place demandée.
   */
  shownConnectors(): BoardConnector[] {
    const waiting = [...this.pending, ...this.held].filter(isConnector);
    return waiting.length ? [...this.connectors, ...waiting].sort(byStack) : this.connectors;
  }

  /**
   * Le bout qui vise cet objet a-t-il **disparu** (§ 3) ? Vrai quand le cœur dit que le tableau
   * ne l'a plus et qu'il n'est pas revenu ici entre-temps. Faux pour un objet simplement pas lu :
   * sa région est peut-être hors de l'écran.
   */
  isLost(id: string): boolean {
    return this.lost.has(id) && !this.item(id);
  }

  /** Un bout sans objet à suivre : il n'en vise aucun, ou celui qu'il vise a disparu. */
  isLoose(end: { item: string | null }): boolean {
    return !end.item || this.isLost(end.item);
  }

  /** Un tracé ou un objet connu ici ; `undefined` s'il n'est pas lu. */
  item(id: string): BoardItem | undefined {
    const label = this.where.get(id);
    if (label === undefined) return this.held.find((item) => item.id === id);
    if (label === PENDING) return this.pending.find((item) => item.id === id);
    if (label === ENVELOPE)
      return (
        this.frames.find((o) => o.id === id) ??
        this.connectors.find((c) => c.id === id) ??
        this.envelopeObjects.find((o) => o.id === id)
      );
    const region = this.regions.get(label);
    return region?.strokes.find((s) => s.id === id) ?? region?.objects.find((o) => o.id === id);
  }

  stroke(id: string): BoardStroke | undefined {
    const item = this.item(id);
    return item && isStroke(item) ? item : undefined;
  }

  object(id: string): BoardObject | undefined {
    const item = this.item(id);
    return item && isObject(item) ? item : undefined;
  }

  connector(id: string): BoardConnector | undefined {
    const item = this.item(id);
    return item && isConnector(item) ? item : undefined;
  }

  /** Boîte d'un objet connu ici, pour le bout d'un connecteur ; `null` s'il n'est pas lu. */
  objectById(id: string): BoardObject | null {
    return this.object(id) ?? null;
  }

  /* ------------------------------------------------------------------- Écriture */

  /** Retire un objet d'une liste rangée (région ou enveloppe), sans toucher à `where`. */
  private unlist(label: string, id: string): BoardItem | undefined {
    if (label === PENDING) {
      const old = this.pending.find((item) => item.id === id);
      this.pending = this.pending.filter((item) => item.id !== id);
      return old;
    }
    if (label === ENVELOPE) {
      const old =
        this.frames.find((o) => o.id === id) ??
        this.connectors.find((c) => c.id === id) ??
        this.envelopeObjects.find((o) => o.id === id);
      // Listes neuves : React suit le plan des cadres par leur identité.
      this.frames = this.frames.filter((o) => o.id !== id);
      this.connectors = this.connectors.filter((c) => c.id !== id);
      this.envelopeObjects = this.envelopeObjects.filter((o) => o.id !== id);
      return old;
    }
    const region = this.regions.get(label);
    if (!region) return undefined;
    const stroke = region.strokes.find((s) => s.id === id);
    if (stroke) {
      region.strokes = region.strokes.filter((s) => s !== stroke);
      region.ink = inkOf(region.strokes);
      return stroke;
    }
    const object = region.objects.find((o) => o.id === id);
    if (object) region.objects = region.objects.filter((o) => o !== object);
    return object;
  }

  /** Retire un objet de l'écran, où qu'il soit (gardé compris). */
  private takeLocal(id: string): BoardItem | undefined {
    const label = this.where.get(id);
    if (label === undefined) {
      const held = this.held.find((item) => item.id === id);
      if (held) this.held = this.held.filter((item) => item !== held);
      return held;
    }
    this.where.delete(id);
    return this.unlist(label, id);
  }

  /** Pose un objet là où le cœur le range. Une région pas encore lue le reçoit seul, à relire. */
  private place(label: string, key: RegionKey | null, item: BoardItem) {
    if (label === PENDING) this.pending.push(item);
    else if (label === ENVELOPE) {
      if (isStroke(item)) return;
      if (isConnector(item)) this.connectors = [...this.connectors, item].sort(byStack);
      else if (item.kind === 'frame') this.frames = [...this.frames, item].sort(byStack);
      else this.envelopeObjects = [...this.envelopeObjects, item].sort(byStack);
    } else {
      // Un connecteur n'est rangé dans aucune région (§ 3).
      if (isConnector(item)) return;
      let region = this.regions.get(label);
      if (!region) {
        if (!key) return;
        region = { key, strokes: [], objects: [], ink: null, used: this.clock };
        this.regions.set(label, region);
        if (this.summaries.get(label)?.count !== 1) this.staleRegions.add(label);
      }
      // Un identifiant ne sert qu'une fois par région : celui rangé ici remplace celui qui y
      // portait le même (doublon de deux régions, dont le cœur vient de viser celui-ci).
      if (isStroke(item)) {
        region.strokes = [...region.strokes.filter((s) => s.id !== item.id), item].sort(byStack);
        region.ink = inkOf(region.strokes);
      } else
        region.objects = [...region.objects.filter((o) => o.id !== item.id), item].sort(byStack);
    }
    this.where.set(item.id, label);
  }

  /** Remplace un objet là où il est ; faux s'il n'est pas à l'écran. */
  private swap(item: BoardItem): BoardItem | undefined {
    const label = this.where.get(item.id);
    if (label === undefined) return undefined;
    const old = this.unlist(label, item.id);
    if (!old) {
      this.where.delete(item.id);
      return undefined;
    }
    const region = this.regions.get(label);
    this.place(label, region?.key ?? null, item);
    return old;
  }

  /** Clé provisoire : devant ou derrière toutes les clés du cœur (base 62), dans l'ordre donné. */
  private provisionalKey(at: 'front' | 'back'): string {
    const n = this.provisional++;
    return at === 'front'
      ? `~${String(n).padStart(9, '0')}`
      : `!${String(999_999_999 - n).padStart(9, '0')}`;
  }

  /** Applique un changement à l'écran, sans l'écrire. Rend la boîte de ce qui a changé. */
  private applyLocal(patch: BoardPatch): Rect | null {
    let ink: Rect | null = null;
    for (const id of patch.remove) {
      const old = this.takeLocal(id);
      if (!old) continue;
      ink = grownBy(ink, old);
      // Le bout qui le visait a disparu : montré tout de suite, confirmé par la réponse du cœur.
      if (!isStroke(old)) this.lost.add(id);
    }
    for (const item of patch.put) {
      // Objet sans clé : le cœur le posera devant, il s'y montre déjà.
      if (!isStroke(item) && !item.z) item.z = this.provisionalKey('front');
      const old = this.swap(item);
      if (old) ink = grownBy(ink, old);
      else {
        this.held = this.held.filter((other) => other.id !== item.id);
        this.place(PENDING, null, item);
      }
      ink = grownBy(ink, item);
    }
    return ink;
  }

  /**
   * Fin d'un geste : le changement net est montré, gardé pour « Annuler », et écrit. Un objet
   * retiré qui n'est pas connu ici et un changement sans effet sont ignorés.
   */
  commit(patch: BoardPatch, options: CommitOptions | boolean = {}): Promise<void> {
    const { history = true, merge } = typeof options === 'boolean' ? { history: options } : options;
    const before = new Map<string, BoardItem | null>();
    const after = new Map<string, BoardItem | null>();
    const remove = patch.remove.filter((id) => this.item(id));
    const put = this.withConnectors(remove, patch.put);
    for (const id of remove) {
      before.set(id, this.item(id) ?? null);
      after.set(id, null);
    }
    for (const item of put) {
      if (!before.has(item.id)) before.set(item.id, this.item(item.id) ?? null);
      after.set(item.id, item);
    }
    if (!before.size) return Promise.resolve();
    const places = (patch.places ?? []).filter((place) => after.get(place.id));
    // Place demandée : l'objet s'y montre tout de suite, sous une clé provisoire.
    for (const place of places) {
      const item = after.get(place.id);
      if (item && !isStroke(item))
        item.z = this.provisionalKey(place.at === 'back' ? 'back' : 'front');
    }
    const last = this.undoStack[this.undoStack.length - 1];
    let entry: HistoryEntry;
    if (history && merge && last?.merge === merge && !this.redoStack.length) {
      // Suite du même geste (frappe) : son « avant » reste celui du début.
      entry = last;
      for (const [id, item] of after) {
        if (!entry.before.has(id)) entry.before.set(id, before.get(id) ?? null);
        entry.after.set(id, item);
      }
      // Prolongé jusqu'à ne plus rien changer (un texte posé puis abandonné vide) : il n'y a
      // rien à annuler, le geste sort de l'historique.
      if ([...entry.after].every(([id, item]) => !item && !entry.before.get(id))) {
        this.undoStack = this.undoStack.filter((other) => other !== entry);
        entry.tracked = false;
      }
    } else {
      entry = {
        before,
        after,
        places,
        order: this.gestures++,
        flying: 0,
        applied: false,
        known: false,
        tracked: history,
        redoEpoch: this.redoEpoch,
        merge,
      };
      if (history) {
        this.undoStack = [...this.undoStack.slice(-(HISTORY - 1)), entry];
        this.redoStack = [];
        this.redoEpoch++;
      }
    }
    return this.send({ remove, put, places }, entry, 'commit');
  }

  /**
   * Ce qu'un geste écrit, connecteurs compris (§ 3 : le dernier point connu d'un bout est
   * « réécrit à chaque écriture du connecteur »). Un connecteur suit ses objets : quand un geste
   * écrit ou retire un objet relié, ses connecteurs sont réécrits avec lui, **dans la même
   * écriture**, donc dans le même geste à annuler. Sans cela le point enregistré daterait d'avant
   * le déplacement, et c'est lui que l'on voit dès que l'objet n'est pas lu ici : de loin, bout
   * hors de l'écran, objet supprimé sur un autre appareil.
   *
   * - objet écrit (déplacé, redimensionné, tourné) : le point suit sa nouvelle accroche ;
   * - objet retiré : le point reste là où était son accroche, pour que le connecteur ne bouge
   *   pas. Rien d'autre n'est changé du connecteur : il garde l'objet qu'il vise, et redevient
   *   plein si l'objet revient ;
   * - connecteur écrit par le geste : ses points sont posés de la même façon.
   *
   * Un connecteur dont aucun point ne change n'est pas écrit.
   */
  private withConnectors(remove: readonly string[], put: readonly BoardItem[]): BoardItem[] {
    const written = new Map(put.map((item) => [item.id, item]));
    const gone = new Set(remove);
    const touched = (id: string | null) => !!id && (written.has(id) || gone.has(id));
    // L'objet tel que le geste le laisse ; un objet retiré, tel qu'il était juste avant.
    const find = (id: string) => {
      const item = written.get(id) ?? this.item(id);
      return item && isObject(item) ? item : null;
    };
    const next = put.map((item) =>
      isConnector(item) ? withPoints(item, find, this.measure) : item,
    );
    for (const connector of this.shownConnectors()) {
      if (written.has(connector.id) || gone.has(connector.id)) continue;
      if (!touched(connector.from.item) && !touched(connector.to.item)) continue;
      const followed = withPoints(connector, find, this.measure);
      if (followed !== connector) next.push(followed);
    }
    return next;
  }

  /**
   * Change la place d'objets dans l'empilement : tout devant ou tout derrière les autres objets.
   * Le cœur calcule les clés (§ 3) ; l'ordre entre les objets déplacés est gardé.
   */
  restack(ids: readonly string[], at: 'front' | 'back'): Promise<void> {
    const objects = ids
      .map((id) => this.item(id))
      .filter(
        (item): item is BoardObject | BoardConnector =>
          !!item && !isStroke(item) && (isConnector(item) || item.kind !== 'unknown'),
      )
      .sort(byStack);
    // Derrière : le cœur pose chaque clé sous la précédente, donc celui du dessus d'abord.
    if (at === 'back') objects.reverse();
    const put = objects.map((item) =>
      isConnector(item) ? unstackedConnector(item) : unstacked(item, ''),
    );
    return this.commit({
      remove: [],
      put,
      places: put.map((object) => ({ id: object.id, at, item: null })),
    });
  }

  private send(patch: BoardPatch, entry: HistoryEntry, sent: Sent): Promise<void> {
    const values = new Map<string, BoardItem | null>();
    for (const id of patch.remove) values.set(id, null);
    for (const item of patch.put) values.set(item.id, item);
    for (const id of values.keys()) {
      let flight = this.flights.get(id);
      if (!flight) {
        // Rien n'est en route pour lui : ce qui est à l'écran est ce que le cœur a (un objet
        // gardé faute de journal, lui, n'y est pas).
        const label = this.where.get(id);
        flight = { core: label === undefined ? null : (this.item(id) ?? null), label, count: 0 };
        this.flights.set(id, flight);
      }
      flight.count++;
      // Une lecture en route croise cette écriture : elle ne décidera pas de ces objets.
      for (const read of this.reads) read.guard.add(id);
    }
    entry.flying++;
    this.epoch++;
    const ink = this.applyLocal(patch);
    if (ink) this.hooks.onInk?.(ink, true);
    this.changed();
    const places = patch.places ?? [];
    const write = this.backend
      .writeWhiteboard(this.pageId, {
        items: patch.put.map(itemRaw),
        removed: patch.remove,
        ...(places.length ? { places } : {}),
      })
      .then(
        (written) => this.succeeded(entry, sent, values, written),
        (error: unknown) => this.refused(entry, sent, values, error),
      );
    this.inFlight.add(write);
    void write.finally(() => this.inFlight.delete(write));
    return write;
  }

  /** Écriture faite : le cœur a ces valeurs, et dit où il a rangé chaque objet. */
  private succeeded(
    entry: HistoryEntry,
    sent: Sent,
    values: ReadonlyMap<string, BoardItem | null>,
    written: WhiteboardWritten,
  ) {
    const placed = new Map(written.items.map((item) => [item.id, item]));
    for (const [id, value] of values) {
      const flight = this.flights.get(id);
      if (!flight) continue;
      const at = placed.get(id);
      flight.core = value;
      flight.label = !value || !at ? undefined : at.region ? regionLabel(at.region) : ENVELOPE;
      if (--flight.count <= 0) this.flights.delete(id);
    }
    entry.applied = sent !== 'undo';
    entry.known ||= entry.applied;
    entry.flying--;
    if (this.closed) return;
    this.settle(entry);
    this.written(written);
  }

  /** Réponse du cœur : clé `z` et région de chaque objet, résumés, identifiants renommés. */
  private written(written: WhiteboardWritten) {
    let ink: Rect | null = null;
    for (const summary of written.regions) {
      const label = regionLabel(summary);
      if (summary.count > 0) this.summaries.set(label, summary);
      else this.summaries.delete(label);
      // Région réécrite pendant qu'une lecture d'elle est en route : la lecture a pu partir
      // avant. Elle ne défera rien (`guard`), et la région sera relue.
      if (summary.count > 0 && this.loading.has(label)) this.staleRegions.add(label);
    }
    // Bouts de connecteur disparus ou revenus par cette écriture : le cœur le dit.
    for (const end of written.ends)
      if (end.present) this.lost.delete(end.item);
      else this.lost.add(end.item);
    for (const at of written.items) {
      // Retiré depuis l'envoi : rien à ranger. Changé depuis : rangé où le cœur vient de le
      // mettre, la réponse de l'écriture suivante le replacera s'il le faut.
      const item = this.item(at.id);
      if (!item || this.where.get(at.id) === undefined) continue;
      // Un tracé a toujours une région ; sans région, un objet est dans l'enveloppe (cadre).
      if (!at.region && isStroke(item)) continue;
      const label = at.region ? regionLabel(at.region) : ENVELOPE;
      // La clé du cœur remplace la clé provisoire, sur l'objet même : l'historique le suit.
      item.z = at.z;
      item.raw = { ...item.raw, z: at.z };
      this.takeLocal(at.id);
      this.place(label, at.region, item);
      ink = grownBy(ink, item);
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
   * Écriture refusée : défaite à l'écran, et dite. Chaque objet qu'aucune autre écriture en route
   * ne nomme revient à ce que le cœur en a (`Flight.core`) : ni à l'« avant » du geste, que le
   * cœur n'a peut-être jamais eu (geste précédent refusé lui aussi), ni à rien si le cœur l'a.
   * Un objet qu'une écriture suivante nomme encore reste tel quel : c'est elle qui en décidera.
   */
  private refused(
    entry: HistoryEntry,
    sent: Sent,
    values: ReadonlyMap<string, BoardItem | null>,
    error: unknown,
  ) {
    const awaiting = errorCode(error) === 'awaitingJournal';
    let ink: Rect | null = null;
    let kept = 0;
    for (const [id, value] of values) {
      const flight = this.flights.get(id);
      if (!flight) continue;
      if (--flight.count > 0) continue;
      this.flights.delete(id);
      if (this.closed) continue;
      const now = this.item(id);
      if (now) ink = grownBy(ink, now);
      // Objet neuf dont la région attend son journal : il reste à l'écran, gardé pour plus tard.
      // Annulé ou rétabli, il est déjà dans l'historique : seul un geste neuf est gardé.
      if (awaiting && sent === 'commit' && !flight.core && now && now === value) {
        this.takeLocal(id);
        this.held.push(now);
        kept++;
        continue;
      }
      this.takeLocal(id);
      if (flight.core) {
        // Sa région n'est plus lue : rien à montrer, elle le rendra à sa prochaine lecture.
        const region = flight.label === undefined ? undefined : this.regions.get(flight.label);
        if (flight.label === ENVELOPE || region)
          this.place(flight.label as string, region?.key ?? null, flight.core);
        ink = grownBy(ink, flight.core);
      }
      // Frappe prolongée puis refusée : le geste garde ce que le cœur a, pas ce qu'il a refusé.
      if (sent === 'commit' && entry.known) entry.after.set(id, flight.core);
    }
    entry.flying--;
    if (this.closed) return;
    // Geste que le cœur n'a jamais eu : pour les gestes faits depuis, il n'a pas eu lieu.
    if (sent === 'commit' && !entry.known)
      for (const other of [...this.undoStack, ...this.redoStack]) {
        if (other === entry) continue;
        for (const [id, item] of entry.after)
          if (item && other.before.get(id) === item)
            other.before.set(id, entry.before.get(id) ?? null);
      }
    this.settle(entry);
    // L'état d'ici n'est plus sûr d'être celui du cœur : les régions lues sont relues, celles
    // dont la lecture est en route aussi, et l'enveloppe.
    for (const label of [...this.regions.keys(), ...this.loading]) this.staleRegions.add(label);
    this.pull();
    this.hooks.onInk?.(ink, true);
    this.changed();
    this.hooks.onError?.(error, kept);
  }

  /**
   * Place d'un geste dans l'historique, une fois toutes ses écritures revenues : à annuler si le
   * cœur l'a ; à rétablir s'il l'a eu et qu'aucun geste neuf n'a vidé ce qui pouvait l'être ;
   * hors de l'historique sinon (le cœur ne l'a jamais eu, ou un geste fait depuis l'en a sorti).
   */
  private settle(entry: HistoryEntry) {
    if (entry.flying > 0 || !entry.tracked) return;
    const undo = this.undoStack.includes(entry);
    const redo = this.redoStack.includes(entry);
    const wanted = entry.applied
      ? 'undo'
      : entry.known && entry.redoEpoch === this.redoEpoch
        ? 'redo'
        : 'none';
    if (wanted !== 'undo' && undo) this.undoStack = this.undoStack.filter((e) => e !== entry);
    if (wanted !== 'redo' && redo) this.redoStack = this.redoStack.filter((e) => e !== entry);
    if (wanted === 'undo' && !undo)
      this.undoStack = [...this.undoStack, entry].sort((a, b) => a.order - b.order);
    // Ce qui se rétablit en premier est le geste annulé en dernier : le plus ancien au-dessus.
    if (wanted === 'redo' && !redo)
      this.redoStack = [...this.redoStack, entry].sort((a, b) => b.order - a.order);
  }

  /** L'attente est levée : les objets gardés repartent, en une écriture. */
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
    if (sent === 'undo') entry.redoEpoch = this.redoEpoch;
    const patch: BoardPatch = { remove: [], put: [], places: [] };
    for (const [id, item] of entry[sent === 'undo' ? 'before' : 'after']) {
      if (item) patch.put.push(item);
      else if (this.item(id)) patch.remove.push(id);
    }
    // Rétabli avant que le cœur ait dit sa clé : la place est redemandée.
    if (sent === 'redo')
      patch.places = entry.places.filter((place) => {
        const item = entry.after.get(place.id);
        return !!item && typeof item.raw.z !== 'string';
      });
    return this.send(patch, entry, sent);
  }

  /** Fond du tableau : un champ de l'enveloppe, écrit seul. */
  setBackground(background: Background): Promise<void> {
    const before = this.background;
    if (before === background) return Promise.resolve();
    this.background = background;
    this.epoch++;
    this.changed();
    const write = this.backend.writeWhiteboard(this.pageId, { background }).then(
      () => undefined,
      (error: unknown) => {
        if (this.closed) return;
        this.background = before;
        this.changed();
        this.pull();
        this.hooks.onError?.(error, 0);
      },
    );
    this.inFlight.add(write);
    void write.finally(() => this.inFlight.delete(write));
    return write;
  }
}
