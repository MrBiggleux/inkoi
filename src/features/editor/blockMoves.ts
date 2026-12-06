import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import * as Y from 'yjs';

/**
 * Blocs déplacés et synchronisation (#592, complément de l'ADR 0005).
 *
 * Yjs ne sait pas déplacer : un bloc déplacé (glisser, Tab, Maj + Tab, monter, descendre,
 * « Transformer », annulation d'un de ces gestes) est supprimé puis réécrit ailleurs, dans un
 * nouvel élément. Ce qu'un autre appareil tape au même moment dans l'ancien élément y reste, et
 * disparaissait à la fusion. Deux moitiés, les mêmes dans le cœur (`crates/inkoi-core/src/ymove.rs`,
 * qui fait les fusions de l'application ; cas partagés `tests/fixtures/ymove_cases.json`) :
 *
 * - **registre** (`recordMoves`) : l'appareil qui déplace note, dans la carte `moves` du `Y.Doc`,
 *   l'élément supprimé, celui qui le remplace et ce qu'il connaissait de l'ancien à ce moment
 *   (`known` : par client Yjs présent dans le bloc, son horloge). Rien d'autre ne change dans le
 *   document : une version d'avant ignore cette carte et la garde ;
 * - **report** (`rescueMoves`) : l'appareil qui reçoit le déplacement reporte dans le nouvel
 *   élément ce qu'il avait écrit dans l'ancien et que l'autre ne connaissait pas (texte tapé,
 *   blocs ajoutés dans un conteneur déplacé). Lui seul le fait, pour ses propres frappes : deux
 *   appareils qui reporteraient la même frappe la doubleraient.
 *
 * Chaque déplacement a sa propre entrée (clé : le type dont le contenu part, puis l'écriture qui
 * le déplace) : deux appareils qui déplacent le même bloc en laissent deux. Tout appareil qui les
 * voit toutes les deux désigne le même exemplaire gagnant et règle le doublon à la fusion même,
 * avant qu'il ne s'affiche : chacun reporte dans le gagnant ce qu'il a écrit dans l'autre, puis
 * l'autre est retiré (un retrait fait deux fois ne retire qu'une fois). Dans le doute, les deux
 * exemplaires restent : exemplaire déplacé ou réécrit sur place depuis, bloc transformé d'un côté,
 * contenus différents passés par le même texte, provenance illisible.
 *
 * Un retrait ne laisse jamais un autre appareil sans report. Celui qui retire écrit avec le retrait
 * un témoin (`!source/client:horloge`), pour qu'il n'arrive jamais sans rien au registre. Celui
 * qui avait gardé l'exemplaire dans le doute (il en savait plus) revoit alors le doublon : ce que
 * l'exemplaire retiré portait de lui rejoint le gagnant (frappe dans un texte seul en double) ou
 * est reposé avec l'exemplaire, à sa place, et noté au registre comme un déplacement de celui-ci.
 * Le doublon revient, rien n'est perdu.
 *
 * Ce qu'un appareil écrit dans un conteneur que l'autre remplace ou retire au même moment suit le
 * contenu (cas trouvés en livrant chaque mise à jour à part, comme le journal du coffre) :
 *
 * - conteneur recréé : une liste supprimée dont les enfants sont partis dans une liste neuve du
 *   même type, de la même écriture (ou, sans enfant pour les relier, celle que cette écriture a
 *   posée tout contre elle), est lue comme déplacée vers celle-ci ;
 * - arrivé mort : une source dont la destination a été posée dans un conteneur déjà supprimé ici
 *   est reposée avec ce que cet appareil y avait écrit, et en entier si elle est l'exemplaire
 *   gagnant d'un bloc dont cet appareil a retiré le sien ;
 * - enveloppe retirée : l'élément de liste ou la liste retirés avec un exemplaire perdant sont
 *   reposés, sans lui, par l'appareil qui y avait posé autre chose ;
 * - frappe recopiée : une frappe partie avec un autre déplacement d'un texte resté en place n'a
 *   jamais été reportée, sa copie n'est pas retirée.
 *
 * Rien n'est reposé dans un conteneur que son auteur a supprimé : la suppression l'emporte.
 *
 * Le registre est une donnée reçue : une entrée se lit par la même règle que dans le cœur
 * (`readEntry`, table partagée `tests/fixtures/ymove_entries.json`).
 *
 * Non reportés (limites, sans perte de texte) : une suppression ou une mise en forme faite dans
 * l'ancien élément, un attribut changé (case cochée).
 */
export const MOVES = 'moves';

/** Entrée du registre : l'élément qui remplace, et ce que l'auteur du déplacement connaissait. */
export interface MoveEntry {
  /** Identifiant Yjs (`client:horloge`) de l'élément ou du texte qui remplace. */
  to: string;
  /**
   * Par client Yjs présent dans l'ancien élément : horloge connue au moment du déplacement. Le
   * cœur, qui écrit plusieurs entrées d'un coup, la range une fois sous la clé `@client:début`.
   */
  known: Record<string, number>;
  /** Copie écrite par ce déplacement : client Yjs, puis ses horloges de début et de fin. */
  by: [number, number, number];
  /**
   * Pour un texte : d'où vient chaque caractère de la copie, par suites de cinq nombres (client et
   * horloge du caractère dans la copie, client et horloge de celui qu'il recopie, longueur). Deux
   * copies du même texte se comparent ainsi caractère par caractère, sans deviner par le contenu.
   */
  src?: number[];
  /** Vrai si l'entrée portait une provenance illisible : elle est lue sans, et ne règle rien. */
  damaged?: true;
}

/**
 * Origine des transactions de ce module : ni annulables, ni relues par lui. Exportée pour les
 * essais, qui s'en servent pour faire d'un `Y.Doc` un simple relais.
 */
export const ORIGIN = { moves: true };

type YNode = Y.XmlElement | Y.XmlText;
type Parent = Y.XmlFragment | Y.XmlElement;
type Attrs = Record<string, unknown>;
type Alive = (item: Y.Item) => boolean;

const keyOf = (id: Y.ID) => `${id.client}:${id.clock}`;

/** Une horloge de Yjs tient sur 32 bits ; un client, sur un entier sûr de JavaScript (53 bits). */
const MAX_CLOCK = 0xffffffff;

/**
 * Nombre écrit en chiffres, sans zéro de tête, au plus `max` : sinon `null`. Le cœur lit les
 * mêmes textes par la même règle (`digits`), pour que les deux moitiés lisent le même registre.
 */
function decimal(text: string, max: number): number | null {
  if (!/^(0|[1-9]\d*)$/.test(text)) return null;
  const n = Number(text);
  return n <= max ? n : null;
}

/**
 * Un entier écrit en BigInt arrive au cœur comme un entier ordinaire : il est lu de même ici.
 * Astuce React / TS : `typeof n === 'bigint'` affine le type, comme un `is` de C#.
 */
const plain = (n: unknown): unknown => (typeof n === 'bigint' ? Number(n) : n);

const isClock = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_CLOCK;
const isClient = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/** Une carte JSON : ni liste, ni type Yjs. */
const isRecord = (value: unknown): value is Attrs =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Y.AbstractType);

function idOf(key: unknown): Y.ID | null {
  const match = typeof key === 'string' ? /^(\d+):(\d+)$/.exec(key) : null;
  if (!match) return null;
  const client = decimal(match[1], Number.MAX_SAFE_INTEGER);
  const clock = decimal(match[2], MAX_CLOCK);
  return client === null || clock === null ? null : Y.createID(client, clock);
}

/**
 * Clé d'une entrée : le type dont le contenu part, puis l'écriture qui le déplace (son client et
 * son horloge de début). Deux déplacements du même type ne s'écrasent jamais.
 */
const entryKey = (from: Y.ID, by: MoveEntry['by']) => `${keyOf(from)}/${by[0]}:${by[1]}`;

/** Clé de ce qu'une écriture connaissait, quand ses entrées le partagent (écritures du cœur). */
const sharedKey = (by: MoveEntry['by']) => `@${by[0]}:${by[1]}`;

const KEY = /^(\d+:\d+)\/(\d+:\d+)$/;

/**
 * Témoin de retrait : la clé qu'un appareil écrit, dans la même transaction, quand il retire
 * l'exemplaire perdant d'une source (`!source/client:horloge`). Un retrait n'arrive ainsi jamais
 * seul : l'appareil qui avait gardé l'exemplaire dans le doute revoit le doublon en le recevant.
 */
const NOTE = /^!(\d+:\d+)\/(\d+:\d+)$/;

/**
 * Source d'un témoin de retrait, si la clé en est un : les deux identifiants lisibles, en
 * chiffres sans zéro de tête et dans leurs bornes, comme une clé d'entrée (`noted_source` du cœur).
 */
export function notedSource(key: string): string | null {
  const parsed = NOTE.exec(key);
  return parsed && idOf(parsed[1]) && idOf(parsed[2]) ? parsed[1] : null;
}

/** Provenance lue : des suites de cinq nombres, chacune dans les horloges de Yjs, sinon rien. */
function readRuns(src: unknown): number[] | null {
  if (!Array.isArray(src) || src.length % 5 !== 0) return null;
  const runs = src.map(plain);
  for (let i = 0; i < runs.length; i += 5) {
    const [client, clock, fromClient, fromClock, length] = runs.slice(i, i + 5);
    if (!isClient(client) || !isClient(fromClient)) return null;
    if (!isClock(clock) || !isClock(fromClock) || !isClock(length)) return null;
    if (clock + length > MAX_CLOCK || fromClock + length > MAX_CLOCK) return null;
  }
  return runs as number[];
}

/**
 * Lit une entrée, par la même règle que le cœur (`entry_of`). Une entrée abîmée est ignorée :
 * clé ou `to` qui ne sont pas des identifiants (client d'au plus 53 bits, horloge d'au plus 32,
 * en chiffres sans zéro de tête), `by` illisible ou contraire à sa clé (une écriture inconnue
 * passerait pour connue de toutes les autres). Dans `known`, un client ou une horloge illisible
 * est lu comme inconnu de l'auteur. Une provenance illisible est écartée, et l'entrée le dit.
 */
export function readEntry(key: string, value: unknown, moves: Y.Map<unknown>): MoveEntry | null {
  const parsed = KEY.exec(key);
  const write = parsed && idOf(parsed[2]);
  if (!parsed || !write || !idOf(parsed[1]) || !isRecord(value)) return null;
  const { to } = value;
  if (!idOf(to)) return null;
  const by = Array.isArray(value.by) ? value.by.map(plain) : [];
  if (by.length !== 3 || !isClient(by[0]) || !isClock(by[1]) || !isClock(by[2])) return null;
  const range = by as MoveEntry['by'];
  if (range[0] !== write.client || range[1] !== write.clock || range[2] < range[1]) return null;
  let { known } = value;
  if (!isRecord(known)) {
    const shared = moves.get(sharedKey(range));
    known = isRecord(shared) ? shared.known : undefined;
  }
  const clocks: Record<string, number> = {};
  if (isRecord(known))
    for (const [client, written] of Object.entries(known)) {
      const clock = plain(written);
      if (decimal(client, Number.MAX_SAFE_INTEGER) !== null && isClock(clock))
        clocks[client] = clock;
    }
  const { src } = value;
  const runs = src === undefined ? null : readRuns(src);
  return {
    to: to as string,
    known: clocks,
    by: range,
    ...(runs ? { src: runs } : {}),
    ...(src !== undefined && !runs ? { damaged: true as const } : {}),
  };
}

/**
 * Le registre lu par source. Il n'est parcouru qu'à la demande, une fois : une transaction qui ne
 * déplace rien ne le lit pas, quelle que soit sa taille.
 */
class Registry {
  private keys: Map<string, string[]> | null = null;
  private writes = new Map<string, string[]>();
  private ranges = new Map<number, [number, number][]>();
  private readonly read = new Map<string, MoveEntry | null>();

  constructor(readonly moves: Y.Map<unknown>) {}

  entry(key: string): MoveEntry | null {
    let entry = this.read.get(key);
    if (entry === undefined) {
      const item = this.moves._map.get(key);
      const value: unknown =
        item && !item.deleted ? item.content.getContent()[item.length - 1] : undefined;
      this.read.set(key, (entry = readEntry(key, value, this.moves)));
    }
    return entry;
  }

  private scan(): Map<string, string[]> {
    if (this.keys) return this.keys;
    this.keys = new Map();
    const add = (map: Map<string, string[]>, at: string, key: string) => {
      const keys = map.get(at);
      if (keys) keys.push(key);
      else map.set(at, [key]);
    };
    // Clés triées, comme le cœur : l'ordre des entrées d'une même source est le même partout.
    for (const key of [...this.moves._map.keys()].sort()) {
      const item = this.moves._map.get(key)!;
      const parsed = item.deleted ? null : KEY.exec(key);
      if (!parsed) continue;
      add(this.keys, parsed[1], key);
      add(this.writes, parsed[2], key);
    }
    return this.keys;
  }

  /** Entrées dont `source` (`client:horloge`) est le type de départ. */
  of(source: string): MoveEntry[] {
    const out: MoveEntry[] = [];
    for (const key of this.scan().get(source) ?? []) {
      const entry = this.entry(key);
      if (entry) out.push(entry);
    }
    return out;
  }

  /** Écritures de déplacement d'un client : leurs horloges de début et de fin. */
  writesOf(client: number): [number, number][] {
    let ranges = this.ranges.get(client);
    if (ranges) return ranges;
    this.scan();
    ranges = [];
    for (const [write, keys] of this.writes) {
      if (!write.startsWith(`${client}:`)) continue;
      const entry = keys.map((key) => this.entry(key)).find(Boolean);
      if (entry) ranges.push([entry.by[1], entry.by[2]]);
    }
    this.ranges.set(client, ranges);
    return ranges;
  }

  /**
   * Destinations des déplacements faits ailleurs d'une source dont cet appareil a retiré un
   * exemplaire perdant (son témoin est au registre, lu par sa seule clé, quelle que soit sa valeur,
   * comme `won_over` dans le cœur) : là où il a laissé le bloc au gagnant.
   */
  wonOver(isLocal: (client: number) => boolean): Set<string> {
    const out = new Set<string>();
    for (const [key, item] of this.moves._map) {
      const parsed = item.deleted ? null : NOTE.exec(key);
      const by = parsed && idOf(parsed[1]) ? idOf(parsed[2]) : null;
      if (!parsed || !by || !isLocal(by.client)) continue;
      for (const entry of this.of(parsed[1])) if (!isLocal(entry.by[0])) out.add(entry.to);
    }
    return out;
  }

  /** Entrées de l'écriture `by`, chacune avec sa source. */
  writtenBy(by: MoveEntry['by']): { source: Y.ID; entry: MoveEntry }[] {
    this.scan();
    const out: { source: Y.ID; entry: MoveEntry }[] = [];
    for (const key of this.writes.get(`${by[0]}:${by[1]}`) ?? []) {
      const entry = this.entry(key);
      const source = idOf(KEY.exec(key)![1]);
      if (entry && source) out.push({ source, entry });
    }
    return out;
  }
}

/**
 * Vrai si ce caractère a été écrit par un déplacement dans un texte qui existait avant lui : un
 * texte réécrit sur place. C'est la copie d'un autre bloc, pas une frappe.
 */
function inPlace(registry: Registry, id: Y.ID, own: Y.ID | undefined): boolean {
  for (const [from, until] of registry.writesOf(id.client))
    if (id.clock >= from && id.clock < until)
      return !(own && own.client === id.client && own.clock >= from && own.clock < until);
  return false;
}

/**
 * D'où vient ce qu'une écriture a recopié : pour un élément ou un caractère de ses copies,
 * l'identifiant de celui qu'il recopie (`null` : rien de noté, un élément créé pour l'occasion).
 */
function provenance(registry: Registry, by: MoveEntry['by']): (id: Y.ID) => Y.ID | null {
  const nodes = new Map<string, Y.ID>();
  const lists: number[][] = [];
  for (const { source, entry } of registry.writtenBy(by)) {
    nodes.set(entry.to, source);
    if (entry.src) lists.push(entry.src);
  }
  const chars = runsReader(lists);
  return (id) => chars(id) ?? nodes.get(keyOf(id)) ?? null;
}

/**
 * Lecture de provenances (`MoveEntry.src`) : pour un caractère recopié, celui qu'il recopie. Même
 * règle que le cœur (`origin_in`), jusque pour des suites abîmées qui se chevauchent : les suites
 * triées par leurs cinq nombres, la dernière qui commence au caractère ou avant lui répond seule.
 * Exportée pour l'essai partagé avec le cœur.
 */
export function runsReader(lists: readonly number[][]): (id: Y.ID) => Y.ID | null {
  const runs: number[][] = [];
  for (const list of lists)
    for (let i = 0; i < list.length; i += 5) runs.push(list.slice(i, i + 5));
  runs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3] || a[4] - b[4]);
  return (id) => {
    // Nombre de suites qui commencent au caractère ou avant lui.
    let [low, high] = [0, runs.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      const [client, clock] = runs[mid];
      if (client < id.client || (client === id.client && clock <= id.clock)) low = mid + 1;
      else high = mid;
    }
    if (low === 0) return null;
    const [client, clock, fromClient, fromClock, length] = runs[low - 1];
    if (client !== id.client || id.clock - clock >= length) return null;
    return Y.createID(fromClient, fromClock + id.clock - clock);
  };
}

/** Vrai si le déplacement a recopié ce caractère de sa source (il est dans sa provenance). */
function recopies(entry: MoveEntry, id: Y.ID): boolean {
  const src = entry.src ?? [];
  for (let i = 0; i + 4 < src.length; i += 5)
    if (src[i + 2] === id.client && id.clock >= src[i + 3] && id.clock - src[i + 3] < src[i + 4])
      return true;
  return false;
}

/** Vrai si l'auteur de l'entrée connaissait toute l'écriture `by` : son déplacement la suit. */
const later = (entry: MoveEntry, by: MoveEntry['by']) => (entry.known[by[0]] ?? 0) >= by[2];

/** Parmi des entrées qui s'ignorent, la même partout : le plus grand client, puis la plus tardive. */
function winnerOf(entries: readonly MoveEntry[]): MoveEntry | null {
  let best: MoveEntry | null = null;
  for (const entry of entries)
    if (
      !best ||
      entry.by[0] > best.by[0] ||
      (entry.by[0] === best.by[0] && entry.by[1] > best.by[1])
    )
      best = entry;
  return best;
}

/**
 * Par client, les deux meilleures valeurs d'une liste d'entrées et l'entrée de la meilleure : la
 * meilleure des autres entrées se lit sans les comparer deux à deux (une source peut en porter des
 * milliers, ADR 0007).
 */
class Best {
  private readonly top = new Map<number, [value: number, at: number, second: number | null]>();
  constructor(private readonly better: (a: number, b: number) => boolean) {}
  add(client: number, value: number, at: number) {
    const seen = this.top.get(client);
    if (!seen) this.top.set(client, [value, at, null]);
    else if (this.better(value, seen[0])) this.top.set(client, [value, at, seen[0]]);
    else if (seen[2] === null || this.better(value, seen[2])) seen[2] = value;
  }
  /** La meilleure valeur du client parmi les entrées autres que `at`, ou `null`. */
  except(client: number, at: number): number | null {
    const seen = this.top.get(client);
    return !seen ? null : seen[1] === at ? seen[2] : seen[0];
  }
}

/**
 * Entrées qu'aucune autre ne suit : plusieurs, ce sont des déplacements faits sans se connaître.
 * Une autre suit l'entrée si elle connaissait toute son écriture : la plus grande horloge que les
 * autres connaissent de son client suffit (une entrée qui ne le cite pas en connaît 0).
 */
export function headsOf(entries: readonly MoveEntry[]): MoveEntry[] {
  if (entries.length < 2) return [...entries];
  const most = new Best((a, b) => a > b);
  entries.forEach((entry, at) => {
    for (const [client, clock] of Object.entries(entry.known)) most.add(Number(client), clock, at);
  });
  return entries.filter(
    (entry, at) => Math.max(most.except(entry.by[0], at) ?? 0, 0) < entry.by[2],
  );
}

/**
 * La première dans l'ordre des écritures (celle qui n'en suit aucune autre de la liste). Elle en
 * suit une autre si elle connaissait toute son écriture : la fin la plus proche des autres, pour
 * chaque client qu'elle cite, suffit ; pour un client qu'elle ne cite pas, elle n'en suit qu'une
 * écriture vide.
 */
export function earliestOf(entries: readonly MoveEntry[]): MoveEntry | null {
  const first = new Best((a, b) => a < b);
  let empty = 0;
  entries.forEach((entry, at) => {
    first.add(entry.by[0], entry.by[2], at);
    if (entry.by[2] === 0) empty++;
  });
  return winnerOf(
    entries.filter((entry, at) => {
      if (empty - (entry.by[2] === 0 ? 1 : 0) > 0) return false;
      for (const [client, clock] of Object.entries(entry.known)) {
        const end = first.except(Number(client), at);
        if (end !== null && clock >= end) return false;
      }
      return true;
    }),
  );
}

const isNode = (type: unknown): type is YNode =>
  type instanceof Y.XmlText || type instanceof Y.XmlElement;

/** Type porté par un élément de liste Yjs (un bloc, un texte), sinon `null`. */
const nodeOf = (item: Y.Item): YNode | null =>
  item.content instanceof Y.ContentType && isNode(item.content.type) ? item.content.type : null;

/** Élément Yjs d'un identifiant, s'il est déjà dans le document. */
function itemAt(doc: Y.Doc, id: Y.ID): Y.Item | null {
  if (id.clock >= Y.getState(doc.store, id.client)) return null;
  const item = Y.getItem(doc.store, id);
  return item instanceof Y.Item ? item : null;
}

const live: Alive = (item) => !item.deleted;

/** Vue d'avant la transaction : ce qui existait et n'était pas supprimé avant elle. */
const before =
  (tr: Y.Transaction): Alive =>
  (item) =>
    item.id.clock < (tr.beforeState.get(item.id.client) ?? 0) &&
    (!item.deleted || Y.isDeleted(tr.deleteSet, item.id));

// ---------------------------------------------------------------------------------------------
// Lecture d'un type, dans la vue demandée (les itérateurs de Yjs ne montrent que le présent).

interface CharUnit {
  kind: 'char';
  /** Un caractère entier (point de code) : une paire UTF-16 n'est jamais coupée. */
  ch: string;
  attrs: Attrs;
  id: Y.ID;
  /** Texte Yjs du caractère, son rang parmi les enfants du parent, sa position dans ce texte. */
  text: Y.XmlText;
  index: number;
  offset: number;
}
interface NodeUnit {
  kind: 'node';
  node: Y.XmlElement;
  id: Y.ID;
  index: number;
}
type Unit = CharUnit | NodeUnit;

function charUnits(text: Y.XmlText, alive: Alive, index: number, out: Unit[]) {
  const marks = new Map<string, unknown>();
  let attrs: Attrs = {};
  let offset = 0;
  for (let item = text._start; item; item = item.right) {
    if (!alive(item)) continue;
    const content = item.content;
    if (content instanceof Y.ContentFormat) {
      if (content.value === null) marks.delete(content.key);
      else marks.set(content.key, content.value);
      attrs = Object.fromEntries(marks);
    } else if (content instanceof Y.ContentString) {
      for (let i = 0; i < content.str.length;) {
        const ch = String.fromCodePoint(content.str.codePointAt(i)!);
        const id = Y.createID(item.id.client, item.id.clock + i);
        out.push({ kind: 'char', ch, attrs, id, text, index, offset });
        i += ch.length;
        offset += ch.length;
      }
    }
  }
}

/**
 * Contenu d'un type à plat, sur un niveau : les caractères de ses textes et ses éléments, dans
 * l'ordre. Un bloc de texte et un conteneur se lisent de la même façon (un conteneur n'a que des
 * éléments).
 */
function unitsOf(type: YNode | Parent, alive: Alive): Unit[] {
  const out: Unit[] = [];
  if (type instanceof Y.XmlText) {
    charUnits(type, alive, 0, out);
    return out;
  }
  let index = 0;
  for (let item = type._start; item; item = item.right) {
    if (!alive(item)) continue;
    const node = nodeOf(item);
    if (node instanceof Y.XmlText) charUnits(node, alive, index, out);
    else if (node) out.push({ kind: 'node', node, id: item.id, index });
    index++;
  }
  return out;
}

function attrsOf(type: Y.XmlElement, alive: Alive): Attrs {
  const attrs: Attrs = {};
  for (const [name, last] of [...type._map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let item: Y.Item | null = last;
    while (item && !alive(item)) item = item.left;
    const value: unknown = item ? item.content.getContent()[item.length - 1] : undefined;
    if (value !== undefined && value !== null) attrs[name] = value;
  }
  return attrs;
}

/** Texte brut d'un type et de ses descendants. */
function plainOf(type: YNode, alive: Alive): string {
  let out = '';
  for (const unit of unitsOf(type, alive))
    out += unit.kind === 'char' ? unit.ch : `\u{fffc}${plainOf(unit.node, alive)}\u{fffc}`;
  return out;
}

/** Empreinte d'un type : deux types de même empreinte portent le même contenu. */
function signature(type: YNode, alive: Alive): string {
  if (type instanceof Y.XmlText) return `T${JSON.stringify(plainOf(type, alive))}`;
  const children: string[] = [];
  for (let item = type._start; item; item = item.right) {
    const node = alive(item) ? nodeOf(item) : null;
    if (node) children.push(signature(node, alive));
  }
  return `E${type.nodeName}${JSON.stringify(attrsOf(type, alive))}(${children.join(',')})`;
}

/** Copie neuve d'un type, tel qu'il se lisait dans la vue demandée. */
function cloneOf(type: Y.XmlElement, alive: Alive): Y.XmlElement {
  const copy = new Y.XmlElement(type.nodeName);
  for (const [name, value] of Object.entries(attrsOf(type, alive)))
    copy.setAttribute(name, value as string);
  copy.insert(0, nodesOf(unitsOf(type, alive), alive));
  return copy;
}

/** Suite d'unités en types Yjs neufs : les caractères voisins en un texte, les éléments copiés. */
function nodesOf(units: readonly Unit[], alive: Alive): YNode[] {
  const out: YNode[] = [];
  let text: Y.XmlText | null = null;
  let source: Y.XmlText | null = null;
  let delta: { insert: string; attributes: Attrs }[] = [];
  const flush = () => {
    if (text && delta.length) text.applyDelta(delta);
    text = null;
    delta = [];
  };
  for (const unit of units) {
    if (unit.kind === 'node') {
      flush();
      out.push(cloneOf(unit.node, alive));
      continue;
    }
    // Deux textes Yjs voisins restent deux textes dans la copie.
    if (!text || source !== unit.text) {
      flush();
      text = new Y.XmlText();
      source = unit.text;
      out.push(text);
    }
    const last = delta.at(-1);
    if (last && last.attributes === unit.attrs) last.insert += unit.ch;
    else delta.push({ insert: unit.ch, attributes: unit.attrs });
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// Registre : l'appareil qui déplace.

/** Horloges des clients présents dans un type et ses descendants, supprimés compris. */
function clientsOf(type: YNode, into: Set<number>) {
  const visit = (item: Y.Item) => {
    into.add(item.id.client);
    const node = item.content instanceof Y.ContentType ? item.content.type : null;
    if (isNode(node)) clientsOf(node, into);
  };
  if (type._item) into.add(type._item.id.client);
  for (let item = type._start; item; item = item.right) visit(item);
  for (const last of type._map.values())
    for (let item: Y.Item | null = last; item; item = item.left) visit(item);
}

/**
 * Note dans le registre ce que cette transaction a déplacé : un type supprimé et un type créé de
 * même empreinte sont le même bloc, déplacé (ses descendants sont notés avec lui). À défaut du bloc entier (« Transformer » change son
 * type, un dépôt dans une liste l'enveloppe), ses descendants sont appariés : son paragraphe, son
 * texte.
 *
 * `y-tiptap` ne recrée pas toujours le bloc : entre deux voisins de même type, il réécrit les
 * textes sur place (deux blocs échangés gardent leurs éléments et échangent leurs caractères). Un
 * texte resté en place dont le contenu d'avant se retrouve dans un autre est donc noté de même :
 * ce qu'un autre appareil y tape au même moment suit le contenu, pas l'élément.
 */
export function recordMoves(tr: Y.Transaction) {
  const doc = tr.doc;
  if (!tr.local || tr.origin === ORIGIN) return;
  // Rien de supprimé, rien de déplacé : une frappe ou un collage s'arrêtent ici.
  if (!tr.deleteSet.clients.size) return;
  const was = before(tr);
  // Destinations possibles, rangées par empreinte : types créés et encore là, à toute profondeur,
  // et textes restés en place dont le contenu a changé.
  const targets = new Map<string, YNode[]>();
  const used = new Set<YNode>();
  const offer = (sig: string, node: YNode) => targets.set(sig, [...(targets.get(sig) ?? []), node]);
  const index = (node: YNode) => {
    offer(signature(node, live), node);
    for (let item = node._start; item; item = item.right) {
      const child = item.deleted ? null : nodeOf(item);
      if (child) index(child);
    }
  };
  // Sources : textes réécrits sur place (empreinte d'avant), puis types supprimés.
  const rewritten: [Y.XmlText, string][] = [];
  for (const [parent, keys] of tr.changed) {
    if (!keys.has(null) || parent._item?.deleted) continue;
    // Un parent créé par cette transaction est rangé avec le sien.
    if (parent._item && !was(parent._item)) continue;
    if (parent instanceof Y.XmlText) {
      const [old, now] = [plainOf(parent, was), plainOf(parent, live)];
      if (old === now) continue;
      if (now) offer(`T${JSON.stringify(now)}`, parent);
      if (old) rewritten.push([parent, `T${JSON.stringify(old)}`]);
    } else if (parent instanceof Y.XmlFragment) {
      for (let item = parent._start; item; item = item.right) {
        const node = item.deleted || was(item) ? null : nodeOf(item);
        if (node) index(node);
      }
    }
  }
  if (!targets.size) return;
  const pairs: [YNode, YNode][] = [];
  const take = (node: YNode, sig: string) => {
    const next = targets.get(sig)?.find((target) => target !== node && !used.has(target));
    if (!next) return false;
    const claim = (taken: YNode) => {
      used.add(taken);
      for (let item = taken._start; item; item = item.right) {
        const child = nodeOf(item);
        if (child) claim(child);
      }
    };
    claim(next);
    pair(node, next);
    return true;
  };
  // Même empreinte : mêmes descendants, dans le même ordre. Chacun est noté avec le sien, pour
  // que la suite des déplacements se lise à tout niveau (un bloc déplacé, puis son texte seul).
  const pair = (from: YNode, to: YNode) => {
    pairs.push([from, to]);
    if (from === to || !was(from._item!)) return;
    const [olds, news] = [kidsOf(from, was), kidsOf(to, live)];
    if (olds.length === news.length) olds.forEach((child, i) => pair(child, news[i]));
  };
  // Types supprimés par cette transaction, du plus haut au plus profond.
  const match = (node: YNode) => {
    if (take(node, signature(node, was))) return;
    for (let item = node._start; item; item = item.right) {
      const child = was(item) ? nodeOf(item) : null;
      if (child) match(child);
    }
  };
  if (tr.deleteSet.clients.size)
    Y.iterateDeletedStructs(tr, tr.deleteSet, (struct) => {
      if (!(struct instanceof Y.Item) || !was(struct)) return;
      const node = nodeOf(struct);
      const parent = struct.parent instanceof Y.AbstractType ? struct.parent._item : null;
      if (node && !(parent && Y.isDeleted(tr.deleteSet, parent.id))) match(node);
    });
  for (const [text, sig] of rewritten) take(text, sig);
  if (!pairs.length) return;
  const client = doc.clientID;
  const by: MoveEntry['by'] = [
    client,
    tr.beforeState.get(client) ?? 0,
    Y.getState(doc.store, client),
  ];
  doc.transact(() => {
    const moves = doc.getMap<unknown>(MOVES);
    note(moves, new Registry(moves), pairs, by, tr);
  }, ORIGIN);
}

/**
 * Écrit au registre les entrées d'une écriture `by` : pour chaque paire, le type dont le contenu
 * part et celui qui le remplace. `tr` : la transaction avant laquelle l'ancien se lit.
 */
function note(
  moves: Y.Map<unknown>,
  registry: Registry,
  pairs: readonly [YNode, YNode][],
  by: MoveEntry['by'],
  tr: Y.Transaction,
  /** Tout l'état d'avant la transaction, comme le cœur l'écrit (une repose). */
  whole = false,
) {
  const was = before(tr);
  for (const [from, to] of pairs) {
    if (!from._item || !to._item) continue;
    // Ce que l'on connaissait de l'ancien avant de le déplacer : ce que cette transaction y a
    // écrit (un texte réécrit sur place) n'en fait pas partie.
    const clients = new Set<number>(whole ? tr.beforeState.keys() : []);
    clientsOf(from, clients);
    // Type déjà déplacé (texte réécrit sur place une nouvelle fois) : ce déplacement dit aussi
    // ce qu'il connaissait des précédents, pour se lire à leur suite.
    for (const earlier of registry.of(keyOf(from._item.id))) clients.add(earlier.by[0]);
    const known: Record<string, number> = {};
    for (const each of clients) known[each] = tr.beforeState.get(each) ?? 0;
    const src = from instanceof Y.XmlText && to instanceof Y.XmlText ? runsOf(from, to, was) : [];
    moves.set(entryKey(from._item.id, by), {
      to: keyOf(to._item.id),
      known,
      by,
      ...(src.length ? { src } : {}),
    });
  }
}

/** Enfants (blocs et textes) d'un type, dans la vue demandée. */
function kidsOf(type: YNode, alive: Alive): YNode[] {
  const out: YNode[] = [];
  for (let item = type._start; item; item = item.right) {
    const child = alive(item) ? nodeOf(item) : null;
    if (child) out.push(child);
  }
  return out;
}

/** Provenance d'un texte recopié (`MoveEntry.src`) : même contenu, donc caractère pour caractère. */
function runsOf(from: Y.XmlText, to: Y.XmlText, was: Alive): number[] {
  const [olds, news] = [unitsOf(from, was), unitsOf(to, live)];
  const out: number[] = [];
  if (olds.length !== news.length) return out;
  news.forEach((unit, i) => {
    const [id, old, length] = [unit.id, olds[i].id, (unit as CharUnit).ch.length];
    const last = out.length - 5;
    if (
      last >= 0 &&
      out[last] === id.client &&
      out[last + 1] + out[last + 4] === id.clock &&
      out[last + 2] === old.client &&
      out[last + 3] + out[last + 4] === old.clock
    )
      out[last + 4] += length;
    else out.push(id.client, id.clock, old.client, old.clock, length);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Report : l'appareil qui reçoit.

interface Arrival {
  /** Dernier type vivant de la suite des déplacements. */
  node: YNode;
  /** Entrée du dernier déplacement, celui qui a écrit ce type. */
  entry: MoveEntry;
}

/**
 * Où mène une entrée du registre : le dernier type vivant de la suite des déplacements. Un texte
 * encore là mais réécrit sur place ensuite (son contenu est reparti ailleurs) est suivi lui aussi.
 */
function successor(doc: Y.Doc, registry: Registry, first: MoveEntry): Arrival | null {
  let entry: MoveEntry | null = first;
  for (let hops = 0; entry && hops < 1000; hops++) {
    const id = idOf(entry.to);
    if (!id || id.clock >= Y.getState(doc.store, id.client)) return null;
    // Un type supprimé n'est plus lisible une fois nettoyé par Yjs : la suite se lit au registre.
    const item = itemAt(doc, id);
    const node = item && !item.deleted ? nodeOf(item) : null;
    const by: MoveEntry['by'] = entry.by;
    // Le contenu arrivé là est reparti avec le premier déplacement qui connaissait celui-ci. Un
    // déplacement qui l'ignorait a emporté ce que le type portait avant.
    const after = earliestOf(registry.of(entry.to).filter((next) => later(next, by)));
    if (node && (!(node instanceof Y.XmlText) || !after)) return { node, entry };
    entry = after;
  }
  return null;
}

/**
 * Vrai si ce qu'une entrée déplace est arrivé mort : son dernier type connu, écrit par la
 * transaction reçue, a été posé dans un conteneur que cet appareil avait déjà supprimé. Son auteur
 * le croyait là : ce n'est pas une suppression voulue.
 */
function deadOnArrival(
  doc: Y.Doc,
  registry: Registry,
  first: MoveEntry,
  existed: (id: Y.ID) => boolean,
  was: Alive,
): boolean {
  let entry = first;
  for (let hops = 0; hops < 1000; hops++) {
    const by: MoveEntry['by'] = entry.by;
    const after = earliestOf(registry.of(entry.to).filter((next) => later(next, by)));
    if (!after) break;
    entry = after;
  }
  const id = idOf(entry.to);
  if (!id || id.clock >= Y.getState(doc.store, id.client)) return false;
  const item = itemAt(doc, id);
  // Posé dans un conteneur déjà effacé : Yjs ne l'a même pas gardé.
  if (!item) return true;
  if (!item.deleted) return false;
  for (let parent = item.parent; parent instanceof Y.AbstractType && parent._item;) {
    if (existed(parent._item.id) && !was(parent._item)) return true;
    parent = parent._item.parent;
  }
  return false;
}

/** Ordre des identifiants : client, puis horloge. */
const precedes = (a: Y.ID, b: Y.ID) =>
  a.client < b.client || (a.client === b.client && a.clock < b.clock);

/**
 * Le conteneur de même type que l'écriture `by` a posé à côté d'un conteneur supprimé : entre eux,
 * rien que cette écriture n'ait écrit ou qui ne soit supprimé. Le plus proche, à gauche d'abord.
 */
function besideOf(dead: Y.Item, name: string, by: MoveEntry['by']): Y.XmlElement | null {
  for (const side of ['left', 'right'] as const)
    for (let item = dead[side]; item; item = item[side]) {
      if (item.deleted) continue;
      if (!inRange(item.id, by)) break;
      const node = nodeOf(item);
      if (node instanceof Y.XmlElement && node.nodeName === name) return node;
    }
  return null;
}

const inRange = (id: Y.ID, [client, from, until]: MoveEntry['by']) =>
  id.client === client && id.clock >= from && id.clock < until;

/** Vrai si le déplacement a écrit un type neuf ; faux s'il a réécrit sur place un texte resté là. */
function isFresh(entry: MoveEntry): boolean {
  const id = idOf(entry.to);
  return !!id && inRange(id, entry.by);
}

/**
 * Vrai si deux déplacements de la même source ont déplacé le même contenu. Un texte réécrit sur
 * place change de contenu sans changer d'identifiant : si un seul des deux connaissait la
 * réécriture (de la source ou d'un de ses descendants), ce sont deux blocs différents, qui ne se
 * disputent rien.
 */
function sameContent(registry: Registry, lost: MoveEntry, top: MoveEntry): boolean {
  const theirs = new Map<string, MoveEntry>();
  for (const { source, entry } of registry.writtenBy(top.by)) theirs.set(keyOf(source), entry);
  for (const { source, entry } of registry.writtenBy(lost.by)) {
    const other = theirs.get(keyOf(source));
    if (!other) continue;
    for (const kept of registry.of(keyOf(source)))
      if (
        kept !== entry &&
        kept !== other &&
        !isFresh(kept) &&
        later(entry, kept.by) !== later(other, kept.by)
      )
        return false;
  }
  return true;
}

/**
 * Vrai si ce qu'un déplacement a écrit dans `node` (lui ou un de ses descendants) a été déplacé de
 * nouveau depuis : `node` ne porte plus, ou plus seulement, le contenu de ce déplacement.
 */
function movedOn(doc: Y.Doc, registry: Registry, entry: MoveEntry, node: YNode): boolean {
  const within = new Set([node]);
  return registry.writtenBy(entry.by).some(({ entry: each }) => {
    if (!registry.of(each.to).some((next) => later(next, each.by))) return false;
    const id = idOf(each.to);
    const item = id && itemAt(doc, id);
    const part = item && nodeOf(item);
    return !!part && (part === node || inside(part, within));
  });
}

/** Ce que vaut un rapprochement : 2 pour un bloc au même texte, 1 pour le même caractère ou type. */
type Score = (a: Unit, b: Unit) => number;

/**
 * Rapproche deux suites d'unités dans l'ordre (plus longue sous-suite commune, pondérée) : rend,
 * pour chaque unité de `from`, le rang de celle de `to` qui lui répond, ou -1.
 */
function align(from: readonly Unit[], to: readonly Unit[], score: Score): Int32Array {
  const match = new Int32Array(from.length).fill(-1);
  let start = 0;
  while (start < from.length && start < to.length && score(from[start], to[start]) > 0) {
    match[start] = start;
    start++;
  }
  let endFrom = from.length;
  let endTo = to.length;
  while (endFrom > start && endTo > start && score(from[endFrom - 1], to[endTo - 1]) > 0) {
    endFrom--;
    endTo--;
    match[endFrom] = endTo;
  }
  const [n, m] = [endFrom - start, endTo - start];
  // Milieu trop grand pour être comparé : laissé sans rapprochement (rien n'est perdu pour autant).
  if (!n || !m || n * m > 4_000_000) return match;
  const width = m + 1;
  const best = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const s = score(from[start + i], to[start + j]);
      const skip = Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
      best[i * width + j] = s > 0 ? Math.max(skip, best[(i + 1) * width + j + 1] + s) : skip;
    }
  for (let i = 0, j = 0; i < n && j < m;) {
    const s = score(from[start + i], to[start + j]);
    if (s > 0 && best[i * width + j] === best[(i + 1) * width + j + 1] + s) {
      match[start + i] = start + j;
      i++;
      j++;
    } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return match;
}

interface Reading {
  /** Vue dans laquelle l'ancien type est lu. */
  alive: Alive;
  /**
   * Ce qu'une unité de l'ancien type devient : `known` (le nouveau type la porte déjà), `lost`
   * (à reporter) ou `other` (ni l'un ni l'autre : la frappe d'un autre appareil, qu'il reportera).
   */
  state: (unit: Unit) => 'known' | 'lost' | 'other';
  /** Types que le registre suit par ailleurs : reportés pour leur compte, ignorés ici. */
  moved: ReadonlySet<YNode>;
  /** Texte où se lit aujourd'hui le contenu d'un texte du nouveau type (réécrit sur place depuis). */
  resolve: (text: Y.XmlText) => Y.XmlText;
  /** Unités du nouveau type à ne pas lire (la copie perdante, quand elle partage son texte). */
  exclude?: (id: Y.ID) => boolean;
}

/** Contenu du nouveau type, à plat : celui d'un texte réécrit sur place se lit où il est parti. */
function targetUnits(to: YNode, resolve: Reading['resolve']): Unit[] {
  if (to instanceof Y.XmlText) return unitsOf(to, live);
  const out: Unit[] = [];
  let index = 0;
  for (let item = to._start; item; item = item.right) {
    if (item.deleted) continue;
    const node = nodeOf(item);
    if (node instanceof Y.XmlText) charUnits(resolve(node), live, index, out);
    else if (node) out.push({ kind: 'node', node, id: item.id, index });
    index++;
  }
  return out;
}

/** Pose une suite d'unités dans `target`, avant son unité de rang `at` (lue avant toute pose). */
function insertUnits(
  target: YNode | Parent,
  units: readonly Unit[],
  at: number,
  run: readonly Unit[],
  alive: Alive,
) {
  const [prev, next] = [units[at - 1], units[at]];
  if (run.every((unit) => unit.kind === 'char')) {
    // Du texte : dans le texte voisin, sinon dans un texte neuf.
    let text: Y.XmlText | null = null;
    let offset = 0;
    if (prev?.kind === 'char') [text, offset] = [prev.text, prev.offset + prev.ch.length];
    else if (next?.kind === 'char') [text, offset] = [next.text, next.offset];
    else if (target instanceof Y.XmlText) text = target;
    if (text) {
      for (let i = 0; i < run.length;) {
        const first = run[i] as CharUnit;
        let chunk = '';
        for (; i < run.length && (run[i] as CharUnit).attrs === first.attrs; i++)
          chunk += (run[i] as CharUnit).ch;
        text.insert(offset, chunk, first.attrs);
        offset += chunk.length;
      }
      return;
    }
  }
  if (target instanceof Y.XmlText) return;
  // Des blocs (ou du texte sans texte voisin) : entre deux enfants, après celui d'avant.
  target.insert(prev ? prev.index + 1 : 0, nodesOf(run, alive));
}

/**
 * Reporte dans `to` ce que `from` a de plus : les unités à reporter sont posées après celle,
 * connue des deux, qui les précède ; les éléments connus des deux sont rapprochés et parcourus
 * à leur tour.
 */
function forward(from: YNode, to: YNode, reading: Reading) {
  const source = unitsOf(from, reading.alive);
  const exclude = reading.exclude;
  const all = targetUnits(to, reading.resolve);
  const target = exclude ? all.filter((unit) => !exclude(unit.id)) : all;
  const texts = new Map<YNode, string>();
  const plain = (node: YNode, alive: Alive) => {
    let text = texts.get(node);
    if (text === undefined) texts.set(node, (text = plainOf(node, alive)));
    return text;
  };
  const score: Score = (a, b) => {
    if (a.kind === 'char' || b.kind === 'char')
      return a.kind === b.kind && (a as CharUnit).ch === (b as CharUnit).ch ? 1 : 0;
    if (a.node.nodeName !== b.node.nodeName) return 0;
    return plain(a.node, reading.alive) === plain(b.node, live) ? 2 : 1;
  };
  const states = source.map((unit) => {
    if (reading.moved.has(unit.kind === 'node' ? unit.node : unit.text)) return 'other';
    const state = reading.state(unit);
    // Élément d'un autre appareil, inconnu de l'auteur du déplacement, qui porte une unité de cet
    // appareil (une frappe, un report déjà fait) : son auteur le reportera peut-être sans elle, s'il
    // ne l'a pas encore reçue. Cet appareil le reporte aussi, en entier : le bloc peut rester en
    // double, rien n'est perdu.
    return state === 'other' && unit.kind === 'node' && holdsLost(unit.node, reading)
      ? 'lost'
      : state;
  });
  // Rang de chaque unité connue dans `known` (-1 pour les autres).
  const rank = new Int32Array(source.length).fill(-1);
  const known: Unit[] = [];
  source.forEach((unit, i) => {
    if (states[i] === 'known') rank[i] = known.push(unit) - 1;
  });
  const match = align(known, target, score);
  // Suites à reporter, chacune après l'unité rapprochée qui la précède (rang dans `known`).
  const runs: { after: number; units: Unit[] }[] = [];
  let seen = -1;
  source.forEach((unit, i) => {
    if (states[i] === 'lost') {
      const last = runs.at(-1);
      if (last?.after === seen) last.units.push(unit);
      else runs.push({ after: seen, units: [unit] });
    } else if (rank[i] >= 0 && match[rank[i]] >= 0) seen = rank[i];
  });
  // Éléments connus des deux : même travail un niveau plus bas.
  known.forEach((unit, i) => {
    const pair = match[i] >= 0 ? target[match[i]] : null;
    if (unit.kind === 'node' && pair?.kind === 'node') forward(unit.node, pair.node, reading);
  });
  // Rien de rapproché avant une suite : devant la première unité rapprochée, sinon à la fin.
  const first = match.find((to) => to >= 0) ?? target.length;
  // De la fin vers le début : une pose ne décale pas les rangs de celles qui restent. Les suites
  // posées au même endroit le sont en une fois, dans l'ordre.
  for (let i = runs.length - 1; i >= 0;) {
    const at = runs[i].after >= 0 ? match[runs[i].after] + 1 : first;
    let from = i;
    while (from > 0 && (runs[from - 1].after >= 0 ? match[runs[from - 1].after] + 1 : first) === at)
      from--;
    const units = runs.slice(from, i + 1).flatMap((run) => run.units);
    insertUnits(to, target, at, units, reading.alive);
    i = from - 1;
  }
}

const ITEMS = new Set(['listItem', 'taskItem', 'bulletEntry']);
const LISTS = new Set(['bulletList', 'orderedList', 'taskList', 'bulletLog']);

/**
 * Retire un type de son parent. Ce qui ne peut pas rester vide ne le reste pas : l'élément de
 * liste, la liste ou l'enveloppe écrite par le même déplacement (`by`) partent avec lui ; dans un
 * autre conteneur (un encadré d'avant), il laisse un paragraphe vide. Rend vrai si quelque chose a
 * été retiré.
 */
function remove(node: YNode, by?: MoveEntry['by']): boolean {
  const item = node._item;
  const parent = item?.parent;
  if (!item || item.deleted || !(parent instanceof Y.XmlFragment)) return false;
  let index = -1;
  let count = 0;
  for (let child = parent._start; child; child = child.right) {
    if (child.deleted) continue;
    if (child === item) index = count;
    count++;
  }
  if (index < 0) return false;
  if (count > 1 || !(parent instanceof Y.XmlElement)) {
    parent.delete(index, 1);
    return true;
  }
  const wrapper =
    ITEMS.has(parent.nodeName) ||
    LISTS.has(parent.nodeName) ||
    (by && parent._item && inRange(parent._item.id, by));
  if (wrapper) return remove(parent, by);
  if (node instanceof Y.XmlElement && node.nodeName === 'paragraph') {
    // Déjà vidé : rien n'est retiré (un second passage n'écrit rien).
    if (!node.length) return false;
    node.delete(0, node.length);
    return true;
  }
  parent.insert(index, [new Y.XmlElement('paragraph')]);
  parent.delete(index + 1, 1);
  return true;
}

/** Vrai si le type porte, dans sa vue, une unité à reporter. */
function holdsLost(type: YNode, reading: Reading): boolean {
  for (const unit of unitsOf(type, reading.alive)) {
    if (reading.moved.has(unit.kind === 'node' ? unit.node : unit.text)) continue;
    if (reading.state(unit) === 'lost') return true;
    if (unit.kind === 'node' && holdsLost(unit.node, reading)) return true;
  }
  return false;
}

/** Retire d'un texte encore là ses caractères choisis (les suites, de la fin vers le début). */
function purge(text: Y.XmlText, gone: (id: Y.ID) => boolean) {
  const units = unitsOf(text, live) as CharUnit[];
  for (let end = units.length; end > 0;) {
    if (!gone(units[end - 1].id)) {
      end--;
      continue;
    }
    let start = end - 1;
    while (start > 0 && gone(units[start - 1].id)) start--;
    const last = units[end - 1];
    text.delete(units[start].offset, last.offset + last.ch.length - units[start].offset);
    end = start;
  }
}

/** Vrai si un des parents du type est dans l'ensemble. */
function inside(node: YNode, set: ReadonlySet<YNode>): boolean {
  for (let parent = node._item?.parent; parent instanceof Y.AbstractType;) {
    if (set.has(parent as YNode)) return true;
    parent = parent._item?.parent ?? null;
  }
  return false;
}

/**
 * Après une transaction reçue d'un autre appareil qui apporte des entrées au registre :
 *
 * - reporte dans les blocs déplacés ce que cet appareil avait écrit dans les anciens ;
 * - règle le doublon d'un bloc déplacé des deux côtés. L'exemplaire gagnant est le même pour
 *   tous ; chacun y reporte ce qu'il a écrit dans l'autre après sa copie, l'auteur de l'autre y
 *   reporte ce que sa copie avait de plus, et l'autre est retiré.
 *
 * `isLocal` : le client Yjs est de cet appareil. À appeler avant que Yjs n'efface le contenu
 * supprimé (évènement `afterTransaction`).
 */
export function rescueMoves(tr: Y.Transaction, isLocal: (client: number) => boolean) {
  const doc = tr.doc;
  if (tr.local || tr.origin === ORIGIN) return;
  const moves = doc.getMap<unknown>(MOVES);
  // Rien d'arrivé au registre : rien n'est déplacé, et il n'est pas lu.
  const changed = (tr.changed as Map<unknown, Set<string | null>>).get(moves);
  if (!changed?.size) return;
  const registry = new Registry(moves);
  const was = before(tr);
  const existed = (id: Y.ID) => id.clock < (tr.beforeState.get(id.client) ?? 0);
  // Entrées arrivées avec cette transaction, par source.
  const arrived = new Map<string, MoveEntry[]>();
  // Sources dont un autre appareil vient de retirer un exemplaire perdant (témoin de retrait).
  const noted = new Set<string>();
  // Clés triées, comme le cœur : rien ne dépend de l'ordre dans lequel la transaction les a écrites.
  for (const key of [...changed].sort()) {
    const item = key === null ? undefined : moves._map.get(key);
    if (key === null || !item || item.deleted || existed(item.id)) continue;
    const note = notedSource(key);
    if (note) {
      noted.add(note);
      if (!arrived.has(note)) arrived.set(note, []);
      continue;
    }
    const entry = registry.entry(key);
    if (!entry) continue;
    const source = KEY.exec(key)![1];
    arrived.set(source, [...(arrived.get(source) ?? []), entry]);
  }
  if (!arrived.size) return;
  // Sources dans l'ordre de leurs identifiants (client, puis horloge), comme le cœur : quand
  // plusieurs sources du même conteneur arrivent ensemble, le conteneur recréé choisi est le même.
  const order = [...arrived].sort(([a], [b]) => (precedes(idOf(a)!, idOf(b)!) ? -1 : 1));
  arrived.clear();
  for (const [source, entries] of order) arrived.set(source, entries);
  const forwards: (() => void)[] = [];
  const cleanups: (() => void)[] = [];

  // Sources que cette transaction déplace : un type qu'elle supprime, ou un texte resté en place
  // (réécrit sur place) dont l'entrée vient d'arriver.
  const sources: { from: YNode; entry: MoveEntry; kept: boolean }[] = [];
  for (const [source, entries] of arrived) {
    const id = idOf(source);
    const item = id && itemAt(doc, id);
    const from = item && nodeOf(item);
    if (!item || !from || !was(item)) continue;
    const kept = !item.deleted;
    if (kept && !(from instanceof Y.XmlText)) continue;
    // Plusieurs déplacements arrivés ensemble : le contenu d'ici est parti avec le premier, ou
    // avec le gagnant de ceux qui s'ignorent.
    const entry = earliestOf(entries);
    if (!entry) continue;
    // Texte déjà réécrit sur place par un déplacement que celui-ci ignorait : ce qu'il porte
    // aujourd'hui n'est pas ce que celui-ci a déplacé.
    const earlier = registry.of(source).filter((other) => !entries.includes(other));
    if (kept && earlier.some((other) => !later(entry, other.by))) continue;
    sources.push({ from, entry, kept });
  }
  const moved = new Set(sources.map(({ from }) => from));
  // Conteneur recréé : pour y poser un élément, l'éditeur réécrit parfois une liste entière. Le
  // registre suit ses enfants, pas elle (elle n'a plus le même contenu). Ce que cet appareil y
  // avait écrit suit ses enfants dans le conteneur neuf de même type, comme pour un déplacement.
  const recreated = new Map<YNode, { to: Y.XmlElement; entry: MoveEntry }>();
  for (const { from, entry, kept } of sources) {
    if (kept) continue;
    const id = idOf(entry.to);
    const item = id && itemAt(doc, id);
    const now = item && !item.deleted ? nodeOf(item) : null;
    const [gone, born] = [from._item!.parent, now?._item!.parent];
    if (!(gone instanceof Y.XmlElement) || !(born instanceof Y.XmlElement)) continue;
    const [dead, fresh] = [gone._item!, born._item!];
    if (gone.nodeName !== born.nodeName || moved.has(gone)) continue;
    if (!was(dead) || !dead.deleted || fresh.deleted || !inRange(fresh.id, entry.by)) continue;
    // Ses enfants partis dans plusieurs conteneurs neufs : le premier que cette écriture a posé.
    const seen = recreated.get(gone);
    if (!seen || precedes(fresh.id, seen.to._item!.id)) recreated.set(gone, { to: born, entry });
  }
  // Recréé à côté de l'ancien sans qu'aucun enfant n'y parte : le seul bloc d'un encadré en sort,
  // et l'éditeur réécrit l'encadré autour d'un paragraphe vide.
  for (const { from, entry, kept } of sources) {
    const gone = kept ? null : from._item!.parent;
    if (!(gone instanceof Y.XmlElement) || recreated.has(gone) || moved.has(gone)) continue;
    const dead = gone._item!;
    const born = was(dead) && dead.deleted ? besideOf(dead, gone.nodeName, entry.by) : null;
    if (born) recreated.set(gone, { to: born, entry });
  }
  for (const [from, pair] of recreated) {
    const { known, by } = pair.entry;
    sources.push({ from, entry: { to: keyOf(pair.to._item!.id), known, by }, kept: false });
    moved.add(from);
  }
  // Sources dont le contenu est arrivé mort : cet appareil y repose ce qu'il y avait écrit.
  const stranded: { from: YNode; by: MoveEntry['by']; reading: Reading }[] = [];
  for (const { from, entry, kept } of sources) {
    // Ce qu'un déplacement d'ici a recopié dans un texte resté en place n'est pas une frappe :
    // ce contenu est suivi par sa propre entrée.
    const stateOf = (id: Y.ID, text: Y.XmlText | null) =>
      id.clock < (entry.known[id.client] ?? 0)
        ? 'known'
        : isLocal(id.client) && !(text && inPlace(registry, id, text._item?.id))
          ? 'lost'
          : 'other';
    const state = (unit: Unit) => stateOf(unit.id, unit.kind === 'char' ? unit.text : null);
    const others = new Set(moved);
    others.delete(from);
    const arrival = successor(doc, registry, entry);
    const to = arrival?.node;
    if (!to) {
      // Arrivé mort : posé par son auteur dans un conteneur déjà supprimé ici (une liste que
      // l'éditeur a recréée entre-temps). Ce que cet appareil avait écrit dans la source n'a nulle
      // part où aller : la source est reposée avec, plus bas.
      if (deadOnArrival(doc, registry, entry, existed, was))
        stranded.push({
          from,
          by: entry.by,
          reading: { alive: was, state, moved: others, resolve: (text) => text },
        });
      continue;
    }
    if (to === from || from.constructor !== to.constructor) continue;
    const resolve = (text: Y.XmlText) => {
      const next = text._item
        ? earliestOf(
            registry.of(keyOf(text._item.id)).filter((each) => later(each, arrival.entry.by)),
          )
        : null;
      const moved = next ? successor(doc, registry, next)?.node : null;
      return moved instanceof Y.XmlText ? moved : text;
    };
    // Copies posées dans le même texte par un déplacement rival (le même bloc déplacé ailleurs,
    // arrivé avec celui-ci) : la dispute réglée plus bas les retire, elles ne servent pas de repère.
    const heads = headsOf(registry.of(keyOf(from._item!.id)));
    const top = heads.length > 1 ? winnerOf(heads) : null;
    const rivals = top ? heads.filter((head) => head !== top && !isFresh(head)) : [];
    const exclude = rivals.length
      ? (id: Y.ID) => rivals.some((rival) => inRange(id, rival.by))
      : undefined;
    const reading: Reading = { alive: was, state, moved: others, resolve, exclude };
    if (!holdsLost(from, reading)) continue;
    forwards.push(() => forward(from, to, reading));
    if (!(from instanceof Y.XmlText)) continue;
    const reported = (id: Y.ID) => stateOf(id, from) === 'lost' && existed(id);
    // Texte resté en place : ce qui vient d'être reporté le quitte.
    if (kept) cleanups.push(() => purge(from, reported));
    // Resté en place, il a pu être recopié ensuite avec la frappe arrivée entre-temps : elle
    // quitte aussi cette copie.
    for (const next of registry.of(keyOf(from._item!.id))) {
      const id = next !== entry && next.src && later(next, entry.by) ? idOf(next.to) : null;
      const copy = id && itemAt(doc, id);
      const text = copy && !copy.deleted ? nodeOf(copy) : null;
      if (!(text instanceof Y.XmlText) || text === to) continue;
      const origin = runsReader([next.src!]);
      cleanups.push(() =>
        purge(text, (unit) => {
          const source = origin(unit);
          return !!source && reported(source);
        }),
      );
    }
  }

  // Frappe d'ici déjà reportée à l'arrivée d'un premier déplacement (elle a quitté le texte resté
  // en place), puis recopiée avec ce texte par un déplacement suivant, fait là où elle était
  // arrivée entre-temps : la copie part.
  for (const [source, entries] of arrived) {
    const all = registry.of(source);
    const owner = idOf(source)!;
    for (const next of entries) {
      const firsts = next.src ? all.filter((first) => first !== next && later(next, first.by)) : [];
      const id = firsts.length ? idOf(next.to) : null;
      const copy = id && itemAt(doc, id);
      const text = copy && !copy.deleted ? nodeOf(copy) : null;
      if (!(text instanceof Y.XmlText)) continue;
      const origin = runsReader([next.src!]);
      cleanups.push(() =>
        purge(text, (unit) => {
          const typed = origin(unit);
          if (!typed || !isLocal(typed.client) || !existed(typed)) return false;
          // Encore là avant cette transaction : le report fait plus haut s'en charge.
          const item = itemAt(doc, typed);
          if ((item && was(item)) || inPlace(registry, typed, owner)) return false;
          // Partie avec un autre déplacement de ce texte, qui l'a recopiée : elle n'a jamais été
          // reportée, cette copie est peut-être la seule qui reste.
          if (all.some((other) => other !== next && recopies(other, typed))) return false;
          return firsts.some((first) => typed.clock >= (first.known[typed.client] ?? 0));
        }),
      );
    }
  }

  // Même bloc déplacé par des appareils qui s'ignoraient : plusieurs entrées qu'aucune ne suit.
  interface Loser {
    copy: YNode;
    to: YNode;
    lost: MoveEntry;
    top: MoveEntry;
    fresh: boolean;
    /** Dans le doute, cet appareil ne retire pas l'exemplaire. */
    doubt: boolean;
    /** Clé de la source que les deux déplacements se disputent. */
    source: string;
  }
  const losers: Loser[] = [];
  // Enveloppes retirées par un autre appareil avec un exemplaire perdant, et ces exemplaires.
  const husks = new Map<YNode, Set<Y.Item>>();
  for (const [source, entries] of arrived) {
    const all = registry.of(source);
    const heads = headsOf(all);
    const top = heads.length > 1 ? winnerOf(heads) : null;
    const target = top && successor(doc, registry, top);
    if (!top || !target) continue;
    for (const lost of heads) {
      // Déjà réglé à l'arrivée de la seconde entrée : rien à refaire quand une autre arrive,
      // sauf si un autre appareil vient de retirer un exemplaire que celui-ci avait gardé.
      const revisit = noted.has(source) || entries.includes(lost) || entries.includes(top);
      if (lost === top || !revisit) continue;
      const id = idOf(lost.to);
      const item = id && itemAt(doc, id);
      // Retiré par un autre appareil avec son enveloppe (élément de liste, liste) : elle a pu
      // porter ce que cet appareil y avait posé entre-temps.
      const husk = item && noted.has(source) ? huskOf(item, lost.by, was) : null;
      if (item && husk) husks.set(husk, (husks.get(husk) ?? new Set()).add(item));
      const copy = item && nodeOf(item);
      if (!id || !item || !copy) continue;
      // Exemplaire écrit par ce déplacement, ou copie posée dans un texte resté en place.
      const fresh = isFresh(lost);
      let doubt =
        !sameContent(registry, lost, top) ||
        copy.constructor !== target.node.constructor ||
        // Provenance illisible : rien ne dit ce que la copie perdante a recopié.
        registry.writtenBy(lost.by).some(({ entry }) => entry.damaged);
      if (fresh) {
        // Exemplaire déjà parti (déplacé de nouveau, supprimé) : rien n'est retiré.
        if (copy === target.node || (item.deleted && !was(item))) continue;
        // Exemplaire dont un texte a été réécrit sur place depuis : il porte un autre bloc.
        doubt ||=
          movedOn(doc, registry, lost, copy) || movedOn(doc, registry, target.entry, target.node);
      } else if (
        // Sur place : seulement deux copies posées dans le même texte (les deux mêmes voisins
        // échangés des deux côtés). Toute autre rencontre garde ses deux exemplaires.
        doubt ||
        copy !== target.node ||
        target.entry !== top ||
        item.deleted ||
        !(copy instanceof Y.XmlText)
      )
        continue;
      losers.push({ source, copy, to: target.node, lost, top, fresh, doubt });
    }
  }
  const copies = new Set(
    losers.filter(({ fresh, doubt }) => fresh && !doubt).map(({ copy }) => copy),
  );
  // Reports et retraits d'un exemplaire perdant, remis à plus tard : ils sont abandonnés si
  // l'exemplaire est reposé en entier (plus bas).
  const settled: { copy: YNode; forward?: () => void; cleanup?: () => void }[] = [];
  // Sources dont cet appareil retire vraiment un exemplaire (rempli par les retraits).
  const removed = new Set<string>();
  // Exemplaires perdants dans le doute : cet appareil n'y touche pas, mais un autre, qui en savait
  // moins, a pu les retirer.
  const orphans: { copy: YNode; lost: MoveEntry; state: Reading['state'] }[] = [];
  for (const { source, copy, to, lost, top, fresh, doubt } of losers) {
    const item = copy._item!;
    const nested = inside(copy, copies);
    const sourceOf = provenance(registry, lost.by);
    // Ce que la copie perdante a recopié et que le gagnant ne connaissait pas est reporté par
    // celui qui l'avait écrit, et par lui seul ; ce qui s'y est écrit ensuite, par son auteur.
    // Seul un exemplaire qui était déjà là se lit : celui qui arrive avec cette transaction n'a
    // rien que cet appareil n'ait déjà reporté depuis la source.
    const state: Reading['state'] = ({ id: unit }) => {
      const origin = sourceOf(unit);
      if (origin)
        return origin.clock < (top.known[origin.client] ?? 0)
          ? 'known'
          : isLocal(origin.client)
            ? 'lost'
            : 'other';
      if (inRange(unit, lost.by)) return 'known';
      return fresh && isLocal(unit.client) ? 'lost' : fresh ? 'other' : 'known';
    };
    const others = new Set(copies);
    others.delete(copy);
    const reading: Reading = { alive: was, state, moved: others, resolve: (text) => text };
    if (!fresh) {
      // Deux copies dans le même texte : celle qui a perdu en sort.
      const mine = (unit: Y.ID) => inRange(unit, lost.by);
      forwards.push(() => forward(copy, to, { ...reading, exclude: mine }));
      cleanups.push(() => purge(copy as Y.XmlText, mine));
    } else if (doubt) {
      if (was(item)) orphans.push({ copy, lost, state });
    } else if (copy instanceof Y.XmlText && !nested) {
      // Texte seul en double, dans un bloc qui ne l'est pas (transformé d'un côté) : retirer ce
      // texte viderait le bloc, les deux exemplaires restent. Mais si un autre appareil a retiré
      // le bloc, ce que cet appareil y avait tapé rejoint le gagnant.
      if (!was(item) || !item.deleted) continue;
      settled.push({ copy, forward: () => forward(copy, to, reading) });
    } else
      settled.push({
        copy,
        // Lu comme avant cette transaction : un autre appareil a pu retirer l'exemplaire entre-temps.
        forward: was(item) ? () => forward(copy, to, reading) : undefined,
        cleanup:
          nested || item.deleted
            ? undefined
            : () => {
                // Sa source reçoit un témoin de retrait.
                if (remove(copy, lost.by)) removed.add(source);
              },
      });
  }

  // Le doute d'un appareil n'annule pas le retrait fait par un autre, qui en savait moins : ce que
  // l'exemplaire retiré portait de cet appareil, et que personne d'autre ne reportera (une frappe,
  // le contenu d'un autre bloc arrivé par une réécriture sur place), est reposé avec lui, à sa
  // place. Le doublon revient, rien n'est perdu.
  const roots = new Set<YNode>();
  for (const { copy, lost, state } of orphans) {
    const reading: Reading = { alive: was, state, moved: copies, resolve: (text) => text };
    lostRoots(copy, reading, lost.by, was, roots);
  }
  // Déjà reposé par un autre appareil (un déplacement de lui est au registre) : ce qui s'y est
  // écrit ici le suit par le report ordinaire, le reposer encore le doublerait.
  for (const root of roots)
    if (registry.of(keyOf(root._item!.id)).some(isFresh)) roots.delete(root);
  // Source dont le contenu est arrivé mort : reposée de même, avec ce que cet appareil y avait écrit.
  // Et reposée en entier si elle est l'exemplaire gagnant d'un bloc dont cet appareil a retiré le
  // sien : sans elle, le bloc n'aurait plus d'exemplaire nulle part.
  const adrift = new Set(stranded.map(({ from }) => from));
  const won = stranded.length ? registry.wonOver(isLocal) : new Set<string>();
  for (const { from, by, reading } of stranded)
    lostRoots(from, reading, by, was, roots, adrift, won.has(keyOf(from._item!.id)));
  for (const { copy, forward, cleanup } of settled) {
    // Reposé avec son conteneur : il y garde ce qu'il portait.
    if (roots.has(copy) || inside(copy, roots)) continue;
    if (forward) forwards.push(forward);
    if (cleanup) cleanups.push(cleanup);
  }
  const restores = [...roots].map((root) => () => restore(tr, registry, root, was));
  // Enveloppe qu'un autre appareil a retirée avec l'exemplaire perdant parce qu'il la voyait vide :
  // ce que cet appareil y avait posé entre-temps est reposé avec elle, sans l'exemplaire.
  for (const [husk, gone] of husks) {
    if (roots.has(husk) || inside(husk, roots) || inside(husk, new Set(husks.keys()))) continue;
    // Ce qui ne portait que l'exemplaire (son élément de liste) ne revient pas non plus.
    for (const item of [...gone])
      for (let parent = item.parent; parent instanceof Y.XmlElement && parent !== husk;) {
        const own = parent._item;
        if (!own || !kidsOf(parent, was).every((kid) => gone.has(kid._item!))) break;
        gone.add(own);
        parent = own.parent;
      }
    const without: Alive = (item) => was(item) && !gone.has(item);
    const mine: Reading = {
      alive: without,
      state: ({ id }) => (isLocal(id.client) ? 'lost' : 'other'),
      moved,
      resolve: (text) => text,
    };
    if (holdsLost(husk, mine)) restores.push(() => restore(tr, registry, husk, without));
  }
  if (!forwards.length && !cleanups.length && !restores.length) return;
  // Les témoins de retrait s'écrivent quand la transaction des retraits se termine. Yjs met dans
  // la mise à jour d'une transaction tout ce qui s'est écrit depuis son début, mais seulement ses
  // propres suppressions : écrit plus tôt, le témoin partirait avec la mise à jour reçue, avant le
  // retrait. Écrit là, il part avec lui, jamais avant.
  let settlement: Y.Transaction | null = null;
  const witness = (done: Y.Transaction) => {
    if (done !== settlement) return;
    doc.off('afterTransaction', witness);
    if (!removed.size) return;
    doc.transact(() => {
      const at = `${doc.clientID}:${Y.getState(doc.store, doc.clientID)}`;
      for (const source of removed) moves.set(`!${source}/${at}`, 1);
    }, ORIGIN);
  };
  if (cleanups.length) doc.on('afterTransaction', witness);
  // Tous les reports d'abord : ils lisent le document comme il était avant cette transaction.
  doc.transact((current) => {
    settlement = current;
    forwards.forEach((job) => job());
    restores.forEach((job) => job());
    cleanups.forEach((job) => job());
  }, ORIGIN);
}

/**
 * Dans un exemplaire perdant que cet appareil ne règle pas (le doute), ce que la transaction reçue
 * a retiré et qui porte une unité à reporter : pour chacun, le type à reposer (lui, ou l'enveloppe
 * retirée avec lui).
 */
function lostRoots(
  node: YNode,
  reading: Reading,
  by: MoveEntry['by'],
  was: Alive,
  out: Set<YNode>,
  /** Types partis avec lui (sources du même déplacement) : ils reviennent avec lui. */
  along?: ReadonlySet<YNode>,
  /** Reposé en entier, qu'il porte ou non une unité à reporter. */
  whole = false,
) {
  if (reading.moved.has(node)) return;
  if (!node._item!.deleted) {
    // Encore là (un paragraphe vidé) : ses enfants retirés.
    for (const child of kidsOf(node, was)) lostRoots(child, reading, by, was, out, along, whole);
    return;
  }
  if (!whole && !holdsLost(node, reading)) return;
  // L'enveloppe retirée avec lui (élément de liste, liste, bloc écrit par le même déplacement)
  // revient avec lui. Retiré avec un autre conteneur, c'est une suppression voulue : elle l'emporte.
  let root: YNode = node;
  for (;;) {
    const parent = root._item!.parent as Parent;
    if (!parent._item?.deleted) break;
    const wrapper =
      parent instanceof Y.XmlElement &&
      was(parent._item) &&
      (ITEMS.has(parent.nodeName) ||
        LISTS.has(parent.nodeName) ||
        inRange(parent._item.id, by) ||
        !!along?.has(parent));
    if (!wrapper) return;
    root = parent;
  }
  out.add(root);
}

/**
 * Enveloppe la plus haute qu'une transaction reçue a retirée avec un exemplaire perdant : l'élément
 * de liste, la liste ou le bloc écrit par le même déplacement, que le retrait aurait laissés vides.
 */
function huskOf(item: Y.Item, by: MoveEntry['by'], was: Alive): YNode | null {
  let root: YNode | null = null;
  for (let parent = item.parent; parent instanceof Y.XmlElement && parent._item;) {
    const own = parent._item;
    if (!own.deleted || !was(own)) break;
    if (!ITEMS.has(parent.nodeName) && !LISTS.has(parent.nodeName) && !inRange(own.id, by)) break;
    root = parent;
    parent = own.parent as Parent;
  }
  return root;
}

/**
 * Repose à sa place un type que la transaction reçue a retiré, tel qu'il était avant elle, et le
 * note au registre comme un déplacement : ce qu'un autre appareil y a écrit entre-temps le suit.
 */
function restore(tr: Y.Transaction, registry: Registry, root: YNode, was: Alive) {
  const doc = tr.doc;
  const item = root._item!;
  const parent = item.parent as Parent;
  const clone =
    root instanceof Y.XmlText ? nodesOf(unitsOf(root, was), was).at(0) : cloneOf(root, was);
  if (!clone) return;
  let index = 0;
  for (let left = item.left; left; left = left.left) if (!left.deleted) index++;
  const client = doc.clientID;
  const from = Y.getState(doc.store, client);
  parent.insert(index, [clone]);
  const pairs: [YNode, YNode][] = [];
  const pair = (old: YNode, now: YNode) => {
    pairs.push([old, now]);
    const [olds, news] = [kidsOf(old, was), kidsOf(now, live)];
    if (olds.length === news.length) olds.forEach((child, i) => pair(child, news[i]));
  };
  pair(root, clone);
  // Ce qu'il connaissait : tout l'état d'avant la fusion, comme une écriture du cœur.
  note(
    doc.getMap<unknown>(MOVES),
    registry,
    pairs,
    [client, from, Y.getState(doc.store, client)],
    tr,
    true,
  );
}

// ---------------------------------------------------------------------------------------------
// Branchement sur l'éditeur.

const watched = new WeakMap<Y.Doc, { count: number; stop: () => void }>();

/**
 * Suit les déplacements de ce `Y.Doc` (une seule fois, quel que soit le nombre d'éditeurs). Rend
 * de quoi arrêter.
 */
export function watch(doc: Y.Doc): () => void {
  let entry = watched.get(doc);
  if (!entry) {
    // La carte est déclarée avant toute transaction : déclarée après coup, Yjs en ferait un autre
    // objet que celui que la transaction en cours dit avoir changé.
    doc.getMap(MOVES);
    const onTransaction = (tr: Y.Transaction) => {
      recordMoves(tr);
      rescueMoves(tr, (client) => client === doc.clientID);
    };
    doc.on('afterTransaction', onTransaction);
    entry = { count: 0, stop: () => doc.off('afterTransaction', onTransaction) };
    watched.set(doc, entry);
  }
  entry.count++;
  const current = entry;
  return () => {
    if (--current.count > 0) return;
    current.stop();
    watched.delete(doc);
  };
}

/**
 * Registre des déplacements et report des frappes concurrentes, pour un éditeur branché sur un
 * `Y.Doc`. Le registre sert à l'application (ce que l'éditeur déplace part avec le document) ; le
 * report vaut pour ce qui serait fusionné dans le `Y.Doc` d'un éditeur ouvert, les fusions de
 * l'application se faisant dans le cœur, par la même règle.
 */
export const BlockMoves = Extension.create<{ document: Y.Doc | null }>({
  name: 'blockMoves',
  addOptions: () => ({ document: null }),
  addProseMirrorPlugins() {
    const doc = this.options.document;
    if (!doc) return [];
    return [
      new Plugin({
        key: new PluginKey('inkoiBlockMoves'),
        view: () => ({ destroy: watch(doc) }),
      }),
    ];
  },
});
