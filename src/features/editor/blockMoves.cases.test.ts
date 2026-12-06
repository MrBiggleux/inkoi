// Blocs déplacés (#592) : suite de cas partagée avec le cœur (`crates/inkoi-core/src/ymove.rs`,
// qui fait les fusions de l'application). Chaque cas garde ce que deux appareils ont écrit en
// parallèle depuis le même état, et ce que chacun doit lire après avoir reçu l'autre : l'éditeur
// et le cœur rejouent les mêmes octets et doivent donner le même document. Un cas peut porter ce
// que le second appareil écrit encore après avoir reçu le premier (`then`). Un cas « tardif »
// (`late`) dit ce qui se passe quand le premier appareil ne reçoit rien avant la fin : il peut
// écrire encore sans rien savoir (`more`), puis reçoit d'un coup tout ce que le second a fait, ce
// qu'il a réglé compris. Un cas « en file » (`queued`) livre tout une mise à jour à la fois, dans
// l'ordre où elle a été écrite, comme le journal du coffre l'applique. Une « réception »
// (`receptions`) est une seule fusion relevée sur l'un des appareils d'une suite à trois : l'état
// d'avant, la mise à jour reçue, le document d'après ; le cœur la rejoue telle quelle.
//
// `INKOI_BLESS=1 npx vitest run src/features/editor/blockMoves.cases.test.ts` réécrit les cas.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Editor, type JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  blockPos,
  bullets,
  callout,
  cursorIn,
  editorOn,
  item,
  p,
  press,
  sync,
  typeIn,
} from '@/test/twoDevices';
import { moveBlock, shiftBlock } from './blockDrag';
import { NESTED_TRANSFORMS, TRANSFORMS } from './blockTransforms';
import {
  MOVES,
  type MoveEntry,
  notedSource,
  ORIGIN,
  readEntry,
  runsReader,
  watch,
} from './blockMoves';
import { FRAGMENT, normalizePm, yDocToJson } from './collab';

const FIXTURES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../crates/inkoi-core/tests/fixtures',
);
const FIXTURE = resolve(FIXTURES, 'ymove_cases.json');
/** Lecture d'une entrée : la même table pour `readEntry` et pour `entry_of` du cœur. */
const ENTRIES = resolve(FIXTURES, 'ymove_entries.json');

interface Case {
  name: string;
  /** État commun, puis ce que chaque appareil a écrit depuis (mises à jour Yjs, base64). */
  base: string;
  a: string;
  b: string;
  /** Ce que le second appareil écrit après avoir reçu le premier, s'il y a lieu. */
  then?: string;
  /** Vrai si le premier appareil ne reçoit rien du second avant que celui-ci ait tout écrit. */
  late?: boolean;
  /** Cas tardif : ce que le premier appareil écrit encore, sans avoir rien reçu. */
  more?: string;
  /** Clients Yjs des deux appareils. */
  clients: [number, number];
  /**
   * Document de chaque appareil après avoir reçu une fois ce que l'autre a écrit d'abord (cas
   * tardif : pour le premier, tout ce que le second a écrit et réglé), puis au repos.
   */
  onA: JSONContent;
  onB: JSONContent;
  merged: JSONContent;
  /** Témoins de retrait au registre, au repos : un par source dont un exemplaire a été retiré. */
  witnesses: number;
  /**
   * Cas tardif rejoué en deux temps (le premier appareil reçoit d'abord le seul déplacement du
   * second, puis son règlement) : le document au repos, s'il n'est pas celui de `merged`.
   */
  split?: JSONContent;
}

/**
 * Cas « en file » : ce que chaque appareil a écrit sans rien recevoir, une mise à jour Yjs par
 * transaction. Le second reçoit la file du premier, une mise à jour à la fois, puis le premier
 * celle du second ; ce que chacun a réglé en recevant s'échange ensuite, jusqu'au repos.
 */
interface Queued {
  name: string;
  base: string;
  a: string[];
  b: string[];
  clients: [number, number];
  /** Chaque appareil après avoir reçu la file de l'autre, puis le document au repos. */
  onA: JSONContent;
  onB: JSONContent;
  merged: JSONContent;
  witnesses: number;
}

/** Une fusion relevée sur un appareil : ce qu'il avait, ce qu'il reçoit, ce qu'il en fait. */
interface Reception {
  name: string;
  /** État complet de l'appareil avant la fusion, relu comme le cœur le relit (base64). */
  state: string;
  /** Le même, tel que l'éditeur ouvert l'encode, quand il diffère (conteneurs supprimés gardés). */
  raw?: string;
  update: string;
  /** Client Yjs de l'appareil : ce qu'il a écrit lui-même. */
  own: number;
  after: JSONContent;
  /** Témoins de retrait et entrées du registre (clés de déplacement) après la fusion. */
  witnesses: number;
  entries: number;
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));

const CLIENTS: [number, number] = [101, 202];

function drop(editor: Editor, text: string, pos: number, wrapIn?: string) {
  const from = blockPos(editor, text);
  const node = editor.state.doc.nodeAt(from)!;
  const fitted = wrapIn ? editor.schema.nodes[wrapIn].createAndFill(null, node)! : node;
  moveBlock(
    editor.view,
    { pos: from, node },
    { pos, node: fitted, line: { top: 0, left: 0, width: 0 } },
    false,
  );
}

function shift(editor: Editor, text: string, direction: -1 | 1) {
  const { tr } = editor.state;
  const at = shiftBlock(tr, blockPos(editor, text), direction)!;
  editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)));
}

function transform(editor: Editor, text: string, id: string) {
  cursorIn(editor, text);
  TRANSFORMS.find((entry) => entry.id === id)!.run(editor, blockPos(editor, text));
}

const tab = (editor: Editor, text: string, shiftKey = false) => {
  cursorIn(editor, text);
  press(editor, 'Tab', shiftKey);
};

const remove = (editor: Editor, text: string) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) at = pos;
  });
  editor.view.dispatch(editor.state.tr.delete(at, at + editor.state.doc.nodeAt(at)!.nodeSize));
};

const intoList = (editor: Editor, text: string) => {
  const one = blockPos(editor, 'Un');
  drop(editor, text, one + editor.state.doc.nodeAt(one)!.nodeSize + 1, 'listItem');
};

/** Dépose le bloc à la fin de la première liste, dans un élément neuf. */
const endOfList = (editor: Editor, text: string) => {
  let end = -1;
  editor.state.doc.forEach((child, offset) => {
    if (end < 0 && child.type.name === 'bulletList') end = offset + child.nodeSize - 1;
  });
  drop(editor, text, end, 'listItem');
};

/** Dépose le bloc juste après le bloc `after`. */
const dropAfter = (editor: Editor, text: string, after: string) => {
  const at = blockPos(editor, after);
  drop(editor, text, at + editor.state.doc.nodeAt(at)!.nodeSize);
};

/** Texte entier du premier bloc qui commence par `start` (une frappe a pu le rejoindre). */
function startingWith(editor: Editor, start: string): string {
  let found = start;
  let seen = false;
  editor.state.doc.descendants((node) => {
    if (!seen && node.isTextblock && node.textContent.startsWith(start)) {
      found = node.textContent;
      seen = true;
    }
  });
  return found;
}

const toEnd = (editor: Editor, text: string) => drop(editor, text, editor.state.doc.content.size);

interface Scenario {
  name: string;
  content: JSONContent[];
  a: (editor: Editor, doc: Y.Doc) => void;
  b: (editor: Editor, doc: Y.Doc) => void;
  /** Ce que le second appareil fait encore après avoir reçu le premier. */
  then?: (editor: Editor) => void;
  /** Cas tardif : le premier appareil ne reçoit rien avant que le second ait tout écrit. */
  late?: boolean;
  /** Cas tardif : ce que le premier appareil fait encore, sans avoir rien reçu. */
  more?: (editor: Editor) => void;
  /** Vrai pour donner au premier appareil le plus grand client Yjs (l'exemplaire gagnant change). */
  swap?: boolean;
}

/** Le même cas dans les deux ordres d'identifiants. */
const both = (scenario: Scenario): Scenario[] => [
  { ...scenario, name: `${scenario.name} (le second appareil gagne)` },
  { ...scenario, name: `${scenario.name} (le premier appareil gagne)`, swap: true },
];

const LIST: JSONContent[] = [p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin')];

/** L'état du premier appareil après sa frappe, pour un cas où d'autres le lisent avant d'écrire. */
let typed: Uint8Array;
/** Le document du second appareil, quand il relaie encore après avoir reçu le premier. */
let relay: Y.Doc;

/**
 * Un autre appareil (`client`), parti de `state`, descend le bloc `text` d'un cran ; `to` reçoit
 * ce qu'il a écrit sans rien régler lui-même, en simple relais.
 */
function relaySwap(to: Y.Doc, client: number, state: Uint8Array, text: string) {
  const mover = new Y.Doc();
  mover.clientID = client;
  const editor = editorOn(mover);
  Y.applyUpdate(mover, state);
  shift(editor, text, 1);
  Y.applyUpdate(to, Y.encodeStateAsUpdate(mover, Y.encodeStateVector(to)), ORIGIN);
}

/** Réécrit chaque entrée du registre, comme le ferait un coffre abîmé. */
function tamper(doc: Y.Doc, change: (entry: MoveEntry) => unknown) {
  const moves = doc.getMap<MoveEntry>(MOVES);
  for (const [key, entry] of [...moves.entries()]) moves.set(key, change(entry) as MoveEntry);
}

/** Provenance dont la première horloge recopiée dépasse les 32 bits de Yjs. */
const beyondClocks = (entry: MoveEntry): unknown =>
  entry.src ? { ...entry, src: entry.src.map((n, i) => (i === 3 ? 2 ** 32 : n)) } : entry;

/** Le premier appareil tape, se fait lire (`typed`), puis tape encore. */
const knownBefore = (editor: Editor, doc: Y.Doc) => {
  typeIn(editor, 'Texte', ' avant');
  typed = Y.encodeStateAsUpdate(doc);
  typeIn(editor, 'Texte avant', ' après');
};

const BESIDE: JSONContent[] = [p('Deux'), p('Un'), bullets(item(p('Liste'))), p('Fin')];
const PAIR: JSONContent[] = [bullets(item(p('Un')), item(p('Deux'))), p('Trois'), p('Fin')];

/** Liste que l'éditeur recrée d'un côté pendant que l'autre y pose ou y déplace un élément. */
const RECREATED: Scenario[] = [
  {
    name: 'deux blocs déposés dans la même liste, que l’un des deux dépôts recrée',
    content: BESIDE,
    a: (e) => endOfList(e, 'Un'),
    b: (e) => endOfList(e, 'Deux'),
  },
  {
    name: 'bloc déposé dans une liste que l’autre appareil recrée, frappe des deux côtés',
    content: BESIDE,
    a: (e) => {
      endOfList(e, 'Un');
      typeIn(e, 'Deux', ' ici');
    },
    b: (e) => {
      endOfList(e, 'Deux');
      typeIn(e, 'Deux', ' là-bas');
    },
  },
  // Le seul bloc de l'encadré en sort : l'éditeur réécrit l'encadré à côté de l'ancien, autour d'un
  // paragraphe vide. Aucun enfant ne relie l'ancien au neuf ; ils sont voisins, de la même écriture.
  {
    name: 'bloc entré dans un encadré ici, dont le seul bloc sort là-bas',
    content: [callout(p('Un')), p('Deux'), p('Fin')],
    a: (e) => {
      tab(e, 'Deux');
      typeIn(e, 'Deux', ' ici');
    },
    b: (e) => shift(e, 'Un', -1),
  },
  {
    name: 'élément sorti de sa liste ici, déposé en fin de liste et modifié là-bas',
    content: PAIR,
    a: (e) => tab(e, 'Un', true),
    b: (e) => {
      endOfList(e, 'Un');
      typeIn(e, 'Un', ' là-bas');
    },
  },
];

/** Supprime le bloc de premier niveau qui porte `text`. */
const cutTop = (editor: Editor, text: string) => {
  const $pos = editor.state.doc.resolve(blockPos(editor, text));
  const top = $pos.depth === 0 ? $pos.pos : $pos.before(1);
  editor.view.dispatch(editor.state.tr.delete(top, top + editor.state.doc.nodeAt(top)!.nodeSize));
};

/**
 * Ce que les règles des conteneurs ne doivent pas faire : reposer ce que l'autre a supprimé exprès,
 * suivre un conteneur encore là, d'un autre type, ou qui n'est pas de la même écriture.
 */
const GUARDS: Scenario[] = [
  {
    name: 'bloc déposé dans une liste que son auteur supprime ensuite, frappe ici',
    content: BESIDE,
    a: (e) => typeIn(e, 'Deux', ' ici'),
    b: (e) => {
      endOfList(e, 'Deux');
      cutTop(e, 'Liste');
    },
  },
  {
    name: 'bloc entré dans un encadré que son auteur supprime ensuite, frappe ici',
    content: [callout(p('Un')), p('Deux'), p('Fin')],
    a: (e) => typeIn(e, 'Deux', ' ici'),
    b: (e) => {
      tab(e, 'Deux');
      cutTop(e, 'Un');
    },
  },
  {
    name: 'bloc déplacé deux fois là-bas, arrivé dans une liste remplacée ici, frappe ici',
    content: [p('Deux'), p('X'), p('Un'), bullets(item(p('Liste'))), p('Fin')],
    a: (e) => {
      endOfList(e, 'Un');
      typeIn(e, 'Deux', ' ici');
    },
    b: (e) => {
      shift(e, 'Deux', 1);
      endOfList(e, 'Deux');
    },
  },
  {
    name: 'bloc sorti d’un encadré que son auteur supprime ensuite, arrivé dans une liste remplacée ici',
    content: [callout(p('Deux'), p('Q')), p('X'), p('Un'), bullets(item(p('Liste'))), p('Fin')],
    a: (e) => {
      endOfList(e, 'Un');
      typeIn(e, 'Deux', ' ici');
    },
    b: (e) => {
      endOfList(e, 'Deux');
      cutTop(e, 'Q');
    },
  },
  {
    name: 'élément passé sous son voisin là-bas, bloc entré dans la liste ici',
    content: [
      bullets(item(p('Un')), item(p('Deux')), item(p('Trois'))),
      p('X'),
      p('Bloc'),
      p('Fin'),
    ],
    a: (e) => endOfList(e, 'Bloc'),
    b: (e) => tab(e, 'Deux'),
  },
  {
    name: 'élément sorti d’une liste imbriquée là-bas, bloc entré dans cette liste ici',
    content: [
      bullets(item(p('Un'), bullets(item(p('Deux')), item(p('Trois'))))),
      p('X'),
      p('Bloc'),
      p('Fin'),
    ],
    a: (e) => {
      const three = blockPos(e, 'Trois');
      drop(e, 'Bloc', three + e.state.doc.nodeAt(three)!.nodeSize + 1, 'listItem');
    },
    b: (e) => tab(e, 'Deux', true),
  },
  {
    name: 'bloc sorti d’un encadré vers un encadré neuf posé à côté, frappe dans l’ancien ici',
    content: [callout(p('P'), p('Q')), p('Fin')],
    a: (e) => typeIn(e, 'Q', ' ici'),
    b: (e) => drop(e, 'P', blockPos(e, 'Fin'), 'callout'),
  },
  {
    name: 'liste changée en liste de tâches là-bas, bloc entré dans la liste ici',
    content: [bullets(item(p('Un')), item(p('Deux'))), p('X'), p('Bloc'), p('Fin')],
    a: (e) => endOfList(e, 'Bloc'),
    b: (e) => {
      cursorIn(e, 'Un');
      NESTED_TRANSFORMS.find((entry) => entry.id === 'taskList')!.run(e, blockPos(e, 'Un'));
    },
  },
];

/** Les suites à trois appareils dont chaque fusion est rejouée par le cœur. */
const SCRIPTS: Script[] = [
  // Troisième relecture, à deux appareils (le troisième ne fait que recevoir) : un bloc déposé
  // dans une liste que l'autre vient de recréer arrive mort ; l'état d'un éditeur ouvert garde
  // l'ancienne liste, celui que le cœur relit ne la garde pas. Les deux donnent la même fusion.
  {
    name: 'bloc déposé dans une liste recréée ici, où il était modifié, reçu par un éditeur ouvert',
    content: [
      p('Début'),
      callout(p('Encadré')),
      p('Alpha'),
      p('Bravo'),
      bullets(item(p('Un')), item(p('Deux'))),
      p('Charlie'),
      p('Fin'),
    ],
    clients: [2, 1, 3],
    seed: 77,
    run: ([ea, eb], send) => {
      shift(eb, 'Un', -1);
      endOfList(ea, 'Charlie');
      typeIn(eb, 'Charlie', ' k0x');
      send(0, 1);
    },
  },
  // Quatrième relecture : deux appareils (le troisième ne fait rien), plusieurs sources de la même
  // liste arrivent ensemble. Le résultat dépend de l'ordre dans lequel elles sont lues : celui des
  // identifiants, le même que le cœur, et non celui de la transaction.
  {
    name: 'sources d’une même liste arrivées ensemble, lues dans l’ordre des identifiants',
    content: [
      p('Début'),
      callout(p('Encadré')),
      p('Alpha'),
      p('Bravo'),
      bullets(item(p('Un')), item(p('Deux'))),
      p('Charlie'),
      p('Fin'),
    ],
    clients: [1, 2, 3],
    seed: 77,
    run: ([ea, eb], send) => {
      tab(eb, 'Charlie', true);
      endOfList(eb, 'Encadré');
      send(1, 0);
      typeIn(eb, 'Fin', ' b0');
      shift(eb, 'Deux', -1);
      let inside = -1;
      ea.state.doc.forEach((child, offset) => {
        if (inside < 0 && child.type.name === 'callout') inside = offset + 1;
      });
      drop(ea, 'Alpha', inside);
      endOfList(ea, 'Alpha');
      typeIn(eb, 'Deux', ' b1');
      send(1, 0);
    },
  },
  // Quatrième relecture, limites (voir l'ADR 0005) : le même bloc déposé des deux côtés, puis
  // déposé par le gagnant dans un encadré que l'autre supprime. Le cœur donne la même fusion.
  ...(
    [
      ['le gagnant supprime ensuite le bloc', [1, 2, 3]],
      ['le gagnant supprime ensuite l’encadré', [1, 2, 3]],
      ['le gagnant est l’élément de liste', [2, 1, 3]],
    ] as const
  ).map(([what, clients]): Script => ({
    name: `limite, bloc déposé dans un encadré supprimé par l’autre après un doublon : ${what}`,
    content: [
      p('Début'),
      p('Texte'),
      bullets(item(p('Un'))),
      p('Fin'),
      callout(p('Encadré')),
      p('Bas'),
    ],
    clients: [...clients],
    seed: 77,
    run: ([ea, eb], _send, both) => {
      const callout = (editor: Editor) => {
        let at = -1;
        editor.state.doc.forEach((child, offset) => {
          if (child.type.name === 'callout') at = offset;
        });
        return at;
      };
      const removeCallout = (editor: Editor) => {
        const at = callout(editor);
        editor.view.dispatch(
          editor.state.tr.delete(at, at + editor.state.doc.nodeAt(at)!.nodeSize),
        );
      };
      endOfList(ea, 'Texte');
      drop(eb, 'Texte', blockPos(eb, 'Bas'));
      // Comme `sync` : les deux sens d'un coup, jusqu'au repos.
      both(0, 1);
      both(0, 1);
      const [winner, loser] = clients[0] > clients[1] ? [ea, eb] : [eb, ea];
      removeCallout(loser);
      const at = callout(winner);
      drop(winner, 'Texte', at + winner.state.doc.nodeAt(at)!.nodeSize - 1);
      if (what === 'le gagnant supprime ensuite le bloc') remove(winner, 'Texte');
      if (what === 'le gagnant supprime ensuite l’encadré') removeCallout(winner);
    },
  })),
  // Quatrième relecture, limite : une frappe reportée, puis le bloc joint au précédent par
  // l'auteur du déplacement.
  ...(
    [
      [1, 2, 3],
      [2, 1, 3],
    ] as const
  ).map((clients): Script => ({
    name: `limite, frappe reportée puis bloc joint par l’auteur du déplacement (clients ${clients.join(', ')})`,
    content: [p('Début'), callout(p('Texte')), p('Fin')],
    clients: [...clients],
    seed: 77,
    run: ([ea, eb], send) => {
      toEnd(eb, 'Texte');
      typeIn(ea, 'Texte', ' tapé');
      send(1, 0);
      const at = blockPos(eb, 'Texte') + 1;
      eb.view.dispatch(eb.state.tr.setSelection(TextSelection.create(eb.state.doc, at)));
      press(eb, 'Backspace');
    },
  })),
  // Quatrième relecture, limite (graine 215) : deux voisins échangés sur place puis remis, une
  // frappe entre les deux, l'un déposé dans la liste par chacun.
  {
    name: 'limite, voisins échangés sur place puis remis, frappe entre les deux',
    content: [p('Un'), p('Deux'), bullets(item(p('Liste'))), p('Trois')],
    clients: [3, 2, 1],
    seed: 77,
    run: ([ea, eb], send) => {
      shift(eb, 'Deux', -1);
      endOfList(ea, 'Un');
      send(1, 0);
      typeIn(eb, 'Un', ' b0');
      shift(eb, 'Deux', 1);
      endOfList(eb, 'Deux');
    },
  },
  // Trouvée par la recherche aléatoire (graine 1086) : la seule fusion tirée dont le résultat
  // dépend, à elle seule, de l'ordre des sources.
  {
    name: 'graine 1086 : sources lues dans l’ordre des identifiants',
    content: [
      p('Début'),
      callout(p('Un')),
      p('Deux'),
      p('Trois'),
      bullets(item(p('Quatre')), item(p('Cinq'))),
      p('Fin'),
    ],
    clients: [3, 1, 2],
    seed: 77,
    run: ([ea, eb, ec], send) => {
      drop(ea, 'Un', 7);
      typeIn(ec, 'Un', ' c0');
      send(1, 2);
      drop(eb, 'Deux', 7);
      tab(eb, 'Trois');
      drop(ec, 'Trois', 0);
      typeIn(ec, 'Un c0', ' c1');
      shift(ec, 'Un c0 c1', 1);
      send(2, 0);
      drop(eb, 'Quatre', 51);
    },
  },
  // Troisième relecture : A tape dans l'encadré et reporte sa frappe dans l'élément que B a
  // écrit en déposant l'encadré dans la liste ; C, qui ne connaît pas cet élément, recrée la
  // liste. Tous les ordres d'identifiants.
  ...(
    [
      [2, 3, 1],
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [3, 1, 2],
      [3, 2, 1],
    ] as const
  ).map((clients): Script => ({
    name: `frappe déjà reportée dans l’élément d’un autre, dont un troisième recrée la liste (clients ${clients.join(', ')})`,
    content: [
      p('Début'),
      callout(p('Encadré')),
      p('Alpha'),
      p('Bravo'),
      bullets(item(p('Un')), item(p('Deux'))),
      p('Charlie'),
      p('Fin'),
    ],
    clients: [...clients],
    seed: 77,
    run: ([ea, eb, ec], send) => {
      typeIn(ea, 'Encadré', ' tapé');
      endOfList(eb, 'Encadré');
      let list = -1;
      ec.state.doc.forEach((child, offset) => {
        if (list < 0 && child.type.name === 'bulletList') list = offset;
      });
      drop(ec, 'Deux', list);
      for (const [from, to] of [
        [0, 1],
        [0, 2],
        [1, 0],
        [1, 2],
        [2, 0],
        [2, 1],
      ])
        send(from, to);
    },
  })),
  ...(
    [
      [3, 2, 1000],
      [2, 3, 1000],
    ] as const
  ).map((clients): Script => ({
    name: `doublon réglé par un troisième, reçu après un échange sur place (clients ${clients.join(', ')})`,
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    clients: [...clients],
    run: ([ea, eb], send) => {
      drop(ea, 'Texte', ea.state.doc.content.size);
      tab(eb, 'Texte');
      send(0, 2);
      send(1, 2);
      shift(eb, 'Texte', -1);
      send(0, 1);
      send(2, 1);
    },
  })),
  ...(
    [
      [3, 2, 90],
      [2, 3, 5],
    ] as const
  ).map((clients): Script => ({
    name: `un troisième tape dans le voisin échangé avant d’apprendre le retrait (clients ${clients.join(', ')})`,
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    clients: [...clients],
    run: ([ea, eb, ec], send) => {
      drop(ea, 'Texte', ea.state.doc.content.size);
      tab(eb, 'Texte');
      send(1, 0);
      shift(eb, 'Texte', -1);
      send(1, 2);
      typeIn(ec, 'Encadré', ' du troisième');
      send(0, 1);
    },
  })),
  ...(
    [
      [2, 3, 9],
      [3, 2, 9],
    ] as const
  ).map((clients): Script => ({
    name: `exemplaire gagnant d’un doublon réglé, dans un encadré qu’un troisième réécrit (clients ${clients.join(', ')})`,
    content: [callout(p('Un')), p('Deux'), p('Trois'), p('Fin')],
    clients: [...clients],
    run: ([ea, eb, ec], send) => {
      tab(ea, 'Deux');
      shift(eb, 'Deux', 1);
      send(0, 1);
      send(1, 0);
      shift(ec, 'Un', -1);
    },
  })),
  // Deux suites à deux appareils trouvées par la recherche aléatoire (le troisième ne fait que
  // recevoir) : l'enveloppe n'est relevée qu'avec un témoin de retrait, et le conteneur réécrit à
  // côté est de la même écriture que le déplacement.
  {
    name: 'liste remplacée deux fois là-bas, reçue en une fois',
    content: [bullets(item(p('Un')), item(p('Deux'))), p('Trois'), p('Quatre'), p('Fin')],
    clients: [3, 2, 7],
    run: ([ea, eb], send) => {
      endOfList(eb, 'Trois');
      endOfList(eb, 'Un');
      drop(ea, 'Trois', 0);
      typeIn(eb, 'Un', ' b0');
      shift(eb, 'Un b0', 1);
      endOfList(eb, 'Un b0');
      send(1, 0);
    },
  },
  {
    name: 'élément sorti de sa liste ici, la liste réécrite par un autre déplacement',
    content: [bullets(item(p('Un')), item(p('Deux'))), p('Trois'), p('Quatre'), p('Fin')],
    clients: [3, 2, 7],
    run: ([ea, eb]) => {
      typeIn(eb, 'Deux', ' b0');
      drop(eb, 'Deux b0', 39);
      shift(ea, 'Un', -1);
      shift(ea, 'Trois', -1);
      typeIn(eb, 'Deux b0', ' b1');
      endOfList(eb, 'Un');
      drop(ea, 'Un', 11);
    },
  },
  {
    // Trouvée par la recherche aléatoire : une liste retirée avec un exemplaire perdant, qui ne
    // portait rien de l'appareil qui reçoit le retrait.
    name: 'liste retirée avec un exemplaire perdant, sans rien de celui qui reçoit le retrait',
    content: [bullets(item(p('Un')), item(p('Deux'))), p('Trois'), p('Quatre'), p('Fin')],
    clients: [2, 3, 1],
    run: ([ea, eb, ec], send) => {
      drop(ea, 'Un', 36);
      drop(eb, 'Un', 23);
      endOfList(ea, 'Un');
      tab(eb, 'Deux', true);
      typeIn(eb, 'Un', ' b0');
      send(2, 1);
      tab(ec, 'Deux');
      shift(ea, 'Un', -1);
    },
  },
];

/** Les cas : le contenu de départ, puis ce que fait chaque appareil. */
const SCENARIOS: Scenario[] = [
  {
    name: 'Tab ici, frappe là-bas',
    content: [callout(p('Encadré')), p('Texte'), p('Fin')],
    a: (e) => tab(e, 'Texte'),
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'Maj + Tab ici, frappe là-bas',
    content: [callout(p('Encadré'), p('Texte')), p('Fin')],
    a: (e) => tab(e, 'Texte', true),
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'glisser-déposer en bas de page',
    content: [p('Texte'), p('Milieu'), p('Fin')],
    a: (e) => drop(e, 'Texte', e.state.doc.content.size),
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'glisser-déposer dans une liste',
    content: [bullets(item(p('Un'))), p('Texte'), p('Fin')],
    a: (e) => {
      const one = blockPos(e, 'Un');
      drop(e, 'Texte', one + e.state.doc.nodeAt(one)!.nodeSize + 1, 'listItem');
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'monter par la poignée',
    content: [p('Début'), p('Texte'), p('Fin')],
    a: (e) => shift(e, 'Texte', -1),
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'deux blocs échangés (textes réécrits sur place)',
    content: [callout(p('Encadré'), p('Texte')), p('Fin')],
    a: (e) => shift(e, 'Texte', -1),
    b: (e) => {
      typeIn(e, 'Texte', ' modifié');
      typeIn(e, 'Encadré', ' aussi');
    },
  },
  {
    name: 'Transformer en titre',
    content: [p('Début'), p('Texte'), p('Fin')],
    a: (e) => transform(e, 'Texte', 'heading2'),
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'Transformer en liste',
    content: [p('Début'), p('Texte'), p('Fin')],
    a: (e) => transform(e, 'Texte', 'bulletList'),
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'transformé en titre, puis échangé avec le titre voisin',
    content: [
      p('Texte'),
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Titre' }] },
    ],
    a: (e) => {
      transform(e, 'Texte', 'heading2');
      shift(e, 'Texte', 1);
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'déplacé deux fois, frappe des deux côtés',
    content: [callout(p('Encadré')), p('Texte'), p('Fin')],
    a: (e) => {
      tab(e, 'Texte');
      shift(e, 'Texte', -1);
      typeIn(e, 'Texte', ' ici');
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'frappe en gras au milieu, avec un émoji',
    content: [callout(p('Encadré')), p('Texte 🙂 long'), p('Fin')],
    a: (e) => tab(e, 'Texte 🙂 long'),
    b: (e) => {
      const at = blockPos(e, 'Texte 🙂 long') + 1 + 'Texte 🙂'.length;
      e.commands.insertContentAt(at, { type: 'text', text: ' très 🎉', marks: [{ type: 'bold' }] });
    },
  },
  {
    name: 'conteneur déplacé, frappe et bloc ajouté dedans',
    content: [p('Début'), callout(p('Un'), p('Deux')), p('Fin')],
    a: (e) => {
      const { tr } = e.state;
      shiftBlock(tr, e.state.doc.child(0).nodeSize, -1);
      e.view.dispatch(tr);
    },
    b: (e) => {
      typeIn(e, 'Un', ' modifié');
      cursorIn(e, 'Un modifié');
      e.commands.splitBlock();
      e.commands.insertContent('Ajouté');
    },
  },
  {
    name: 'même bloc déplacé des deux côtés, frappe des deux côtés',
    content: [callout(p('Encadré')), p('Texte'), p('Fin'), p('Bas')],
    a: (e) => {
      tab(e, 'Texte');
      typeIn(e, 'Texte', ' ici');
    },
    b: (e) => {
      drop(e, 'Texte', e.state.doc.content.size);
      typeIn(e, 'Texte', ' là-bas');
    },
  },
  {
    name: 'même bloc déplacé des deux côtés, dont un dans une liste',
    content: [p('Début'), p('Texte'), bullets(item(p('Un'))), p('Fin')],
    a: (e) => drop(e, 'Texte', e.state.doc.content.size),
    b: (e) => {
      const one = blockPos(e, 'Un');
      drop(e, 'Texte', one + e.state.doc.nodeAt(one)!.nodeSize + 1, 'listItem');
    },
  },
  // Même bloc déplacé des deux côtés : le doublon est réglé à la fusion, par tous de la même façon.
  ...both({
    name: 'déplacé des deux côtés, puis supprimé par qui n’en voit plus qu’un',
    content: LIST,
    a: (e) => intoList(e, 'Texte'),
    b: (e) => toEnd(e, 'Texte'),
    then: (e) => remove(e, 'Texte'),
  }),
  ...both({
    name: 'déplacé des deux côtés, puis une frappe dans l’exemplaire qui reste',
    content: LIST,
    a: (e) => intoList(e, 'Texte'),
    b: (e) => toEnd(e, 'Texte'),
    then: (e) => typeIn(e, 'Texte', ' encore'),
  }),
  ...both({
    name: 'déplacé des deux côtés, puis déplacé de nouveau',
    content: LIST,
    a: (e) => intoList(e, 'Texte'),
    b: (e) => toEnd(e, 'Texte'),
    then: (e) => drop(e, 'Texte', 0),
  }),
  ...both({
    name: 'déplacé des deux côtés, une frappe de chaque côté avant et après',
    content: LIST,
    a: (e) => {
      typeIn(e, 'Texte', ' rouge');
      intoList(e, 'Texte rouge');
      typeIn(e, 'Texte rouge', ' vif');
    },
    b: (e) => {
      typeIn(e, 'Texte', ' bleu');
      toEnd(e, 'Texte bleu');
      typeIn(e, 'Texte bleu', ' pâle');
    },
  }),
  ...both({
    name: 'déplacé des deux côtés, l’exemplaire perdant déplacé de nouveau avant l’échange',
    content: LIST,
    a: (e) => {
      intoList(e, 'Texte');
      typeIn(e, 'Texte', ' ici');
      drop(e, 'Texte ici', 0);
    },
    b: (e) => {
      toEnd(e, 'Texte');
      typeIn(e, 'Texte', ' là-bas');
      drop(e, 'Texte là-bas', 0);
    },
  }),
  ...both({
    name: 'recréés puis échangés ici, l’un d’eux sorti là-bas',
    content: [callout(p('Un'), p('Deux')), p('Trois'), p('Quatre'), p('Cinq'), p('Fin')],
    a: (e) => {
      // « Trois » monté au-dessus de l'encadré : il est recréé, puis ses deux blocs échangés.
      shift(e, 'Trois', -1);
      shift(e, 'Un', 1);
    },
    b: (e) => shift(e, 'Deux', 1),
  }),
  ...both({
    name: 'transformé en encadré ici, déplacé là-bas',
    content: [p('Début'), p('Texte'), p('Milieu'), p('Fin')],
    a: (e) => transform(e, 'Texte', 'callout'),
    b: (e) => toEnd(e, 'Texte'),
  }),
  {
    name: 'exemplaire perdant seul dans un encadré d’avant',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e) => {
      tab(e, 'Texte');
      remove(e, 'Encadré');
    },
    b: (e) => toEnd(e, 'Texte'),
  },
  // Deux voisins seuls dans leur conteneur : leurs textes sont réécrits sur place.
  ...both({
    name: 'deux voisins échangés sur place des deux côtés, une frappe de chaque côté avant',
    content: [p('Un'), p('Deux')],
    a: (e) => {
      typeIn(e, 'Un', ' rouge');
      shift(e, 'Un rouge', 1);
    },
    b: (e) => {
      typeIn(e, 'Un', ' bleu');
      shift(e, 'Un bleu', 1);
    },
  }),
  ...both({
    name: 'deux voisins échangés sur place ici, recréés là-bas',
    content: [callout(p('Un'), p('Deux')), p('Trois'), p('Fin')],
    a: (e) => shift(e, 'Un', 1),
    b: (e) => shift(e, 'Un', -1),
  }),
  ...both({
    name: 'échangés sur place puis l’un sorti ici, l’autre sorti là-bas',
    content: [callout(p('Un'), p('Deux')), p('Trois'), p('Fin')],
    a: (e) => {
      shift(e, 'Un', 1);
      shift(e, 'Un', 1);
    },
    b: (e) => shift(e, 'Un', -1),
  }),
  {
    name: 'texte resté en place, recopié ensuite avec la frappe arrivée entre-temps',
    content: [bullets(item(p('Un')), item(p('Deux'))), p('Fin')],
    a: (e) => typeIn(e, 'Un', ' ici'),
    b: (e) => shift(e, 'Un', 1),
    then: (e) => shift(e, 'Un', -1),
  },
  {
    name: 'bloc entré dans un conteneur déplacé ailleurs au même moment',
    content: [p('Début'), callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e) => {
      tab(e, 'Texte');
      typeIn(e, 'Texte', ' ici');
    },
    b: (e) => {
      const at = blockPos(e, 'Début');
      const from = at + e.state.doc.nodeAt(at)!.nodeSize;
      const node = e.state.doc.nodeAt(from)!;
      const line = { top: 0, left: 0, width: 0 };
      moveBlock(e.view, { pos: from, node }, { pos: e.state.doc.content.size, node, line }, false);
    },
  },
  // Le doute d'un appareil n'annule pas le retrait fait par l'autre (seconde relecture de #592) :
  // le premier appareil ne reçoit rien avant la fin, et en sait alors plus que celui qui a réglé.
  ...both({
    name: 'doublon réglé là-bas, puis le gagnant ressorti de sa liste : la frappe faite ici dans le perdant le rejoint',
    content: LIST,
    a: (e) => {
      toEnd(e, 'Texte');
      typeIn(e, 'Texte', ' ici');
    },
    b: (e) => intoList(e, 'Texte'),
    then: (e) => drop(e, startingWith(e, 'Texte'), 0),
    late: true,
  }),
  ...both({
    name: 'doublon réglé là-bas, le perdant échangé ici avec son voisin entre-temps : le voisin est reposé',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e) => tab(e, 'Texte'),
    b: (e) => toEnd(e, 'Texte'),
    more: (e) => shift(e, 'Texte', -1),
    late: true,
  }),
  ...both({
    name: 'doublon réglé là-bas, puis le gagnant échangé avec son voisin : le saut de ligne tapé ici dans le perdant revient avec son élément de liste',
    content: [callout(p('Encadré')), p('Texte'), bullets(item(p('Un'))), p('Fin')],
    // Un saut de ligne n'est pas du texte : il ne se reporte pas dans un texte réécrit sur place.
    a: (e) => {
      intoList(e, 'Texte');
      typeIn(e, 'Texte', ' ici');
      e.commands.setHardBreak();
      e.commands.insertContent('suite');
    },
    b: (e) => tab(e, 'Texte'),
    then: (e) => shift(e, startingWith(e, 'Texte'), -1),
    late: true,
  }),
  ...both({
    name: 'doublon réglé là-bas en vidant le paragraphe resté seul, échangé ici avec un bloc venu entre-temps : son texte est reposé',
    content: [callout(p('Encadré')), p('Texte'), p('Autre'), p('Fin')],
    // Le perdant reste seul dans l'encadré : celui qui règle le vide au lieu de le retirer.
    a: (e) => {
      tab(e, 'Texte');
      toEnd(e, 'Encadré');
    },
    b: (e) => toEnd(e, 'Texte'),
    more: (e) => {
      const at = blockPos(e, 'Texte');
      drop(e, 'Autre', at + e.state.doc.nodeAt(at)!.nodeSize);
      shift(e, 'Texte', 1);
    },
    late: true,
  }),
  // Registre abîmé : l'entrée est ignorée des deux côtés, comme avant le registre.
  {
    name: 'texte resté en place, recopié avec la frappe arrivée entre-temps, les deux déplacements reçus ensemble',
    content: [bullets(item(p('Un')), item(p('Deux'))), p('Fin')],
    a: (e, doc) => {
      typeIn(e, 'Un', ' ici');
      typed = Y.encodeStateAsUpdate(doc);
    },
    // Le second appareil sort le paragraphe, reçoit la frappe dans l'élément vidé, puis recrée la
    // liste : le premier reçoit les deux déplacements d'un coup.
    b: (e, doc) => {
      shift(e, 'Un', 1);
      Y.applyUpdate(doc, typed);
      shift(e, 'Un', -1);
    },
  },
  {
    name: 'voisins échangés sur place par deux autres appareils, reçus ensemble par celui qui a tapé',
    content: [p('Un'), p('Deux')],
    a: (e, doc) => {
      typeIn(e, 'Un', ' vert');
      typed = Y.encodeStateAsUpdate(doc);
    },
    // Le second appareil ne fait que relayer deux autres, sans rien régler lui-même : celui dont
    // l'exemplaire perdra connaissait la frappe, l'autre non.
    b: (_, doc) => {
      const untyped = Y.encodeStateAsUpdate(doc);
      relaySwap(doc, 302, untyped, 'Un');
      relaySwap(doc, 301, typed, 'Un vert');
    },
  },
  {
    name: 'voisins échangés sur place par deux autres appareils, le gagnant reçu d’abord par celui qui a tapé',
    content: [p('Un'), p('Deux')],
    a: (e, doc) => {
      typeIn(e, 'Un', ' vert');
      typed = Y.encodeStateAsUpdate(doc);
    },
    b: (_, doc) => {
      relay = doc;
      relaySwap(doc, 302, Y.encodeStateAsUpdate(doc), 'Un');
    },
    then: () => relaySwap(relay, 301, typed, 'Un vert'),
  },
  {
    name: 'entrée du registre sans `by` lisible',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e, doc) => {
      toEnd(e, 'Texte');
      const moves = doc.getMap<MoveEntry>(MOVES);
      for (const [key, entry] of [...moves.entries()])
        moves.set(key, { to: entry.to, known: entry.known } as MoveEntry);
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'entrée du registre dont `by` contredit sa clé',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e, doc) => {
      toEnd(e, 'Texte');
      const moves = doc.getMap<MoveEntry>(MOVES);
      for (const [key, entry] of [...moves.entries()])
        moves.set(key, { ...entry, by: [entry.by[0], entry.by[1] + 1, entry.by[2]] });
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  // Une forme abîmée par cas, lue de la même façon des deux côtés (seconde relecture de #592).
  // Dans `known`, un client ou une horloge illisible est lu comme inconnu de l'auteur : ce que le
  // premier appareil avait tapé avant le déplacement est reporté une seconde fois, rien n'est perdu.
  {
    name: 'entrée du registre dont une horloge de `known` n’est pas un entier',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: knownBefore,
    b: (e, doc) => {
      Y.applyUpdate(doc, typed);
      toEnd(e, 'Texte avant');
      tamper(doc, (entry) => ({
        ...entry,
        known: { ...entry.known, [CLIENTS[0]]: entry.known[CLIENTS[0]] - 0.5 },
      }));
    },
  },
  {
    name: 'entrée du registre dont un client de `known` est écrit avec un zéro de tête',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: knownBefore,
    b: (e, doc) => {
      Y.applyUpdate(doc, typed);
      toEnd(e, 'Texte avant');
      tamper(doc, (entry) => {
        const { [CLIENTS[0]]: clock, ...known } = entry.known;
        return { ...entry, known: { ...known, [`0${CLIENTS[0]}`]: clock } };
      });
    },
  },
  {
    name: 'entrée du registre dont le client de `to` dépasse 53 bits',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e, doc) => {
      toEnd(e, 'Texte');
      tamper(doc, (entry) => ({ ...entry, to: `9007199254740993:${entry.to.split(':')[1]}` }));
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  {
    name: 'entrée du registre dont la fin de `by` dépasse 32 bits',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e, doc) => {
      toEnd(e, 'Texte');
      tamper(doc, (entry) => ({ ...entry, by: [entry.by[0], entry.by[1], 2 ** 32] }));
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  // Provenance illisible : l'entrée se lit sans elle, la frappe suit le bloc…
  {
    name: 'entrée du registre dont la provenance porte une horloge de plus de 32 bits',
    content: [callout(p('Encadré')), p('Texte'), p('Milieu'), p('Fin')],
    a: (e, doc) => {
      toEnd(e, 'Texte');
      tamper(doc, beyondClocks);
    },
    b: (e) => typeIn(e, 'Texte', ' modifié'),
  },
  // … mais elle ne règle aucun doublon : rien ne dit ce que la copie perdante a recopié.
  ...both({
    name: 'même bloc déplacé des deux côtés, provenance illisible : les deux exemplaires restent',
    content: LIST,
    a: (e, doc) => {
      toEnd(e, 'Texte');
      tamper(doc, beyondClocks);
      typeIn(e, 'Texte', ' ici');
    },
    b: (e, doc) => {
      intoList(e, 'Texte');
      tamper(doc, beyondClocks);
      typeIn(e, 'Texte', ' là-bas');
    },
  }),
  // Déposé depuis la place voisine, l'éditeur recrée la liste entière avec un élément de plus : ce
  // que l'autre appareil a posé dans l'ancienne suit ses éléments dans la neuve.
  ...RECREATED.flatMap(both),
  ...GUARDS.flatMap(both),
];

/** Les cas en file : les mêmes gestes, livrés une mise à jour à la fois. */
const QUEUED: Scenario[] = [
  ...RECREATED.flatMap(both),
  ...GUARDS.flatMap(both),
  // Le règlement fait là-bas retire l'exemplaire perdant avec la liste qu'il y voyait vide ; ici,
  // un autre élément y était entré entre-temps : la liste revient avec lui.
  ...both({
    name: 'élément sorti de sa liste ici, déposé en fin de liste là-bas sous un bloc passé au-dessus d’elle',
    content: PAIR,
    a: (e) => tab(e, 'Un', true),
    b: (e) => {
      shift(e, 'Trois', -1);
      endOfList(e, 'Un');
      typeIn(e, 'Un', ' là-bas');
    },
  }),
  // Sorti de sa liste puis redéposé à sa fin ici, pendant que là-bas la liste est recréée : là-bas,
  // le règlement retire l'exemplaire de la liste neuve, puis le dépôt arrive dans l'ancienne, déjà
  // remplacée. L'exemplaire gagnant, arrivé mort, est reposé en entier.
  ...both({
    name: 'élément sorti de sa liste puis redéposé à sa fin, pendant que l’autre recrée la liste',
    content: [p('Début'), bullets(item(p('Un')), item(p('Deux'))), p('Fin')],
    a: (e) => {
      tab(e, 'Deux', true);
      endOfList(e, 'Deux');
    },
    b: (e) => shift(e, 'Un', -1),
  }),
  // La frappe reste dans le bloc vidé là-bas, qui l'échange ensuite avec son voisin ; ici, le même
  // échange l'a déjà emportée : la copie de là-bas est la seule qui reste après le règlement.
  ...both({
    name: 'deux voisins échangés des deux côtés, après une frappe restée dans le bloc vidé là-bas',
    content: [callout(p('Un')), p('Deux'), p('Fin')],
    a: (e, doc) => {
      typeIn(e, 'Un', ' ici');
      tab(e, 'Deux');
      typed = Y.encodeStateAsUpdate(doc);
      shift(e, 'Un ici', 1);
    },
    b: (e, doc) => {
      dropAfter(e, 'Un', 'Deux');
      Y.applyUpdate(doc, typed);
      shift(e, 'Deux', -1);
    },
  }),
].map((scenario) => ({ ...scenario, name: `en file : ${scenario.name}` }));

/** Nombre de témoins de retrait au registre. */
const witnessesOf = (doc: Y.Doc) =>
  [...doc.getMap(MOVES).keys()].filter((key) => key.startsWith('!')).length;

/** Nombre d'entrées de déplacement au registre (ni témoin, ni `known` rangé pour une écriture). */
const entriesOf = (doc: Y.Doc) =>
  [...doc.getMap(MOVES).keys()].filter((key) => !key.startsWith('!') && !key.startsWith('@'))
    .length;

/** Une suite à trois appareils : ce que chacun fait, et quand il reçoit les autres. */
interface Script {
  name: string;
  content: JSONContent[];
  /** Clients Yjs des trois appareils ; le premier écrit le contenu de départ, sauf `seed`. */
  clients: [number, number, number];
  /** Client qui écrit le contenu de départ, s'il n'est pas le premier appareil. */
  seed?: number;
  /** `send` : un sens ; `both` : les deux sens d'un coup, comme `exchange`. */
  run: (
    editors: Editor[],
    send: (from: number, to: number) => void,
    both: (i: number, j: number) => void,
  ) => void;
}

/** L'état tel qu'un document neuf le relit, comme yrs : ce qui est supprimé y est nettoyé. */
function reread(state: Uint8Array): Uint8Array {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return Y.encodeStateAsUpdate(doc);
}

/** Les fusions d'une suite qui apportent quelque chose au registre, une par une. */
function buildReceptions(script: Script): Reception[] {
  const docs = script.clients.map((client) => {
    const doc = new Y.Doc();
    doc.clientID = client;
    return doc;
  });
  const editors = docs.map(editorOn);
  if (script.seed === undefined) {
    editors[0].commands.setContent({ type: 'doc', content: script.content });
    for (const doc of docs.slice(1)) Y.applyUpdate(doc, Y.encodeStateAsUpdate(docs[0]));
  } else {
    const seed = new Y.Doc();
    seed.clientID = script.seed;
    editorOn(seed).commands.setContent({ type: 'doc', content: script.content });
    for (const doc of docs) Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed));
  }
  const out: Reception[] = [];
  const give = (to: number, update: Uint8Array, from: number) => {
    const doc = docs[to];
    const had = new Set(doc.getMap(MOVES).keys());
    // L'état d'un éditeur ouvert garde les conteneurs supprimés (son historique les retient) ; le
    // cœur ne reçoit que des états relus par yrs, nettoyés. Les deux sont gardés quand ils
    // diffèrent : le cœur doit donner la même fusion.
    const raw = Y.encodeStateAsUpdate(doc);
    const state = reread(raw);
    Y.applyUpdate(doc, update);
    if (![...docs[from].getMap(MOVES).keys()].some((key) => !had.has(key))) return;
    out.push({
      name: `${script.name} : ${'abc'[to]} reçoit ${'abc'[from]} (${out.length + 1})`,
      state: b64(state),
      ...(b64(raw) === b64(state) ? {} : { raw: b64(raw) }),
      update: b64(update),
      own: doc.clientID,
      after: yDocToJson(doc),
      witnesses: witnessesOf(doc),
      entries: entriesOf(doc),
    });
  };
  /** Un sens : `to` reçoit ce que `from` a de plus. */
  const send = (from: number, to: number) =>
    give(to, Y.encodeStateAsUpdate(docs[from], Y.encodeStateVector(docs[to])), from);
  /** Les deux sens, comme `sync` : chacun reçoit ce que l'autre avait, jusqu'au repos. */
  const settle = (i: number, j: number) => {
    for (let pass = 0; pass < 6; pass++) {
      const toJ = Y.encodeStateAsUpdate(docs[i], Y.encodeStateVector(docs[j]));
      const toI = Y.encodeStateAsUpdate(docs[j], Y.encodeStateVector(docs[i]));
      give(j, toJ, i);
      give(i, toI, j);
      if (Y.equalSnapshots(Y.snapshot(docs[i]), Y.snapshot(docs[j]))) return;
    }
  };
  /** Les deux sens d'un coup : chacun reçoit ce que l'autre avait avant l'échange. */
  const both = (i: number, j: number) => {
    const toJ = Y.encodeStateAsUpdate(docs[i], Y.encodeStateVector(docs[j]));
    const toI = Y.encodeStateAsUpdate(docs[j], Y.encodeStateVector(docs[i]));
    give(j, toJ, i);
    give(i, toI, j);
  };
  script.run(editors, send, both);
  for (let round = 0; round < 3; round++)
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) settle(i, j);
  for (const doc of docs.slice(1))
    expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(yDocToJson(docs[0])));
  return out;
}

function build(scenario: Scenario): Case {
  const clients: [number, number] = scenario.swap ? [CLIENTS[1], CLIENTS[0]] : CLIENTS;
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  [a.clientID, b.clientID] = clients;
  // L'état commun vient d'un troisième client, comme une page ouverte avant sur un autre appareil.
  const seed = new Y.Doc();
  seed.clientID = 1;
  editorOn(seed).commands.setContent({ type: 'doc', content: scenario.content });
  const base = Y.encodeStateAsUpdate(seed);
  const [ea, eb] = [editorOn(a), editorOn(b)];
  Y.applyUpdate(a, base);
  Y.applyUpdate(b, base);
  const common = Y.encodeStateVector(a);
  scenario.a(ea, a);
  scenario.b(eb, b);
  const [fromA, fromB] = [Y.encodeStateAsUpdate(a, common), Y.encodeStateAsUpdate(b, common)];
  if (!scenario.late) Y.applyUpdate(a, fromB);
  const written = Y.getState(b.store, b.clientID);
  Y.applyUpdate(b, fromA);
  const onB = yDocToJson(b);
  let then: string | undefined;
  if (scenario.then) {
    // La suite ne se rejoue dans le cœur que si la fusion a écrit la même chose des deux côtés au
    // nom de cet appareil : rien, ou les seuls témoins de ses retraits (une clé chacun).
    const witnesses = [...b.getMap(MOVES).keys()].filter(
      (key) => key.startsWith('!') && key.split('/')[1].startsWith(`${b.clientID}:`),
    );
    expect(Y.getState(b.store, b.clientID) - written).toBe(witnesses.length);
    const before = Y.encodeStateVector(b);
    scenario.then(eb);
    then = b64(Y.encodeStateAsUpdate(b, before));
  }
  let more: string | undefined;
  if (scenario.late) {
    if (scenario.more) {
      const before = Y.encodeStateVector(a);
      scenario.more(ea);
      more = b64(Y.encodeStateAsUpdate(a, before));
    }
    // Le premier appareil reçoit d'un coup tout ce que le second a écrit et réglé.
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
  }
  const onA = yDocToJson(a);
  sync(a, b);
  expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(yDocToJson(a)));
  const built: Case = {
    name: scenario.name,
    base: b64(base),
    a: b64(fromA),
    b: b64(fromB),
    ...(then ? { then } : {}),
    ...(scenario.late ? { late: true } : {}),
    ...(more ? { more } : {}),
    clients,
    onA,
    onB,
    merged: yDocToJson(a),
    witnesses: witnessesOf(a),
  };
  if (!scenario.late) return built;
  const split = inTwoSteps(built);
  const same = JSON.stringify(normalizePm(split)) === JSON.stringify(normalizePm(built.merged));
  return same ? built : { ...built, split };
}

function buildQueued(scenario: Scenario): Queued {
  const clients: [number, number] = scenario.swap ? [CLIENTS[1], CLIENTS[0]] : CLIENTS;
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  [a.clientID, b.clientID] = clients;
  const seed = new Y.Doc();
  seed.clientID = 1;
  editorOn(seed).commands.setContent({ type: 'doc', content: scenario.content });
  const base = Y.encodeStateAsUpdate(seed);
  const [ea, eb] = [editorOn(a), editorOn(b)];
  Y.applyUpdate(a, base);
  Y.applyUpdate(b, base);
  // Astuce Yjs : `update` est émis une fois par transaction, avec ce qu'elle a écrit et supprimé.
  const [fromA, fromB]: Uint8Array[][] = [[], []];
  const [keepA, keepB] = [(u: Uint8Array) => fromA.push(u), (u: Uint8Array) => fromB.push(u)];
  a.on('update', keepA);
  b.on('update', keepB);
  scenario.a(ea, a);
  scenario.b(eb, b);
  a.off('update', keepA);
  b.off('update', keepB);
  for (const update of fromA) Y.applyUpdate(b, update);
  const onB = yDocToJson(b);
  for (const update of fromB) Y.applyUpdate(a, update);
  const onA = yDocToJson(a);
  sync(a, b);
  expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(yDocToJson(a)));
  return {
    name: scenario.name,
    base: b64(base),
    a: fromA.map(b64),
    b: fromB.map(b64),
    clients,
    onA,
    onB,
    merged: yDocToJson(a),
    witnesses: witnessesOf(a),
  };
}

/** Un appareil rejoué depuis les octets du cas : son état, puis ce qu'il reçoit de l'autre. */
function replay(base: string, own: string[], client: number, remote?: string): Y.Doc {
  const doc = new Y.Doc();
  // Le fragment est déclaré comme le fait l'éditeur en s'y branchant.
  doc.getXmlFragment(FRAGMENT);
  Y.applyUpdate(doc, bytes(base));
  for (const update of own) Y.applyUpdate(doc, bytes(update));
  // Après coup : Yjs change d'identifiant quand il reçoit des éléments au nom du sien.
  doc.clientID = client;
  if (remote === undefined) return doc;
  const stop = watch(doc);
  Y.applyUpdate(doc, bytes(remote));
  stop();
  return doc;
}

/**
 * Un cas tardif en deux temps, comme le journal du coffre l'applique : le premier appareil reçoit
 * d'abord le déplacement du second, seul, puis son règlement (le retrait et son témoin) dans une
 * mise à jour à part. Rend le document au repos, le même sur les deux.
 */
function inTwoSteps(c: Case): JSONContent {
  const b = replay(c.base, [c.b], c.clients[1], c.a);
  if (c.then) Y.applyUpdate(b, bytes(c.then));
  const a = replay(c.base, c.more ? [c.a, c.more] : [c.a], c.clients[0], c.b);
  const stops = [watch(a), watch(b)];
  sync(a, b);
  stops.forEach((stop) => stop());
  expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(yDocToJson(a)));
  return yDocToJson(a);
}

describe('blocs déplacés : cas partagés avec le cœur', () => {
  if (process.env.INKOI_BLESS) {
    it('réécrit les cas', { timeout: 60_000 }, () => {
      const cases = SCENARIOS.map(build);
      const queued = QUEUED.map(buildQueued);
      const receptions = SCRIPTS.flatMap(buildReceptions);
      writeFileSync(FIXTURE, JSON.stringify({ cases, queued, receptions }, null, 2) + '\n');
    });
    return;
  }
  const { cases, queued } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
    cases: Case[];
    queued: Queued[];
  };

  it('la suite couvre tous les cas décrits ici', () => {
    expect(cases.map((c) => c.name)).toEqual(SCENARIOS.map((s) => s.name));
  });

  it.each(cases)('$name', (c) => {
    const b = replay(c.base, [c.b], c.clients[1], c.a);
    expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(c.onB));
    if (c.then) Y.applyUpdate(b, bytes(c.then));
    let a: Y.Doc;
    if (c.late) {
      a = replay(c.base, c.more ? [c.a, c.more] : [c.a], c.clients[0]);
      const stop = watch(a);
      Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
      stop();
    } else a = replay(c.base, [c.a], c.clients[0], c.b);
    expect(normalizePm(yDocToJson(a))).toEqual(normalizePm(c.onA));
    const stops = [watch(a), watch(b)];
    sync(a, b);
    stops.forEach((stop) => stop());
    expect(normalizePm(yDocToJson(a))).toEqual(normalizePm(c.merged));
    expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(c.merged));
    expect(witnessesOf(a)).toBe(c.witnesses);
    if (c.late) expect(normalizePm(inTwoSteps(c))).toEqual(normalizePm(c.split ?? c.merged));
  });

  it('la suite couvre tous les cas en file décrits ici', () => {
    expect(queued.map((c) => c.name)).toEqual(QUEUED.map((s) => s.name));
  });

  it.each(queued)('$name', (c) => {
    const b = replay(c.base, c.b, c.clients[1]);
    const a = replay(c.base, c.a, c.clients[0]);
    const stops = [watch(a), watch(b)];
    for (const update of c.a) Y.applyUpdate(b, bytes(update));
    expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(c.onB));
    for (const update of c.b) Y.applyUpdate(a, bytes(update));
    expect(normalizePm(yDocToJson(a))).toEqual(normalizePm(c.onA));
    sync(a, b);
    stops.forEach((stop) => stop());
    expect(normalizePm(yDocToJson(a))).toEqual(normalizePm(c.merged));
    expect(normalizePm(yDocToJson(b))).toEqual(normalizePm(c.merged));
    expect(witnessesOf(a)).toBe(c.witnesses);
  });
});

describe.skipIf(!!process.env.INKOI_BLESS)(
  'blocs déplacés : fusions d’une suite à trois appareils, partagées avec le cœur',
  () => {
    // Lu même quand la suite est réécrite (`INKOI_BLESS`) : la fixture d'avant peut ne pas en avoir.
    const { receptions = [] } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
      receptions?: Reception[];
    };

    it('chaque suite apporte des fusions', () => {
      for (const script of SCRIPTS)
        expect(
          receptions.filter((each) => each.name.startsWith(`${script.name} :`)).length,
        ).toBeGreaterThan(0);
    });

    it.each(receptions)('$name', (each) => {
      const doc = new Y.Doc();
      doc.getXmlFragment(FRAGMENT);
      Y.applyUpdate(doc, bytes(each.state));
      doc.clientID = each.own;
      const stop = watch(doc);
      Y.applyUpdate(doc, bytes(each.update));
      stop();
      expect(normalizePm(yDocToJson(doc))).toEqual(normalizePm(each.after));
      expect(witnessesOf(doc)).toBe(each.witnesses);
      expect(entriesOf(doc)).toBe(each.entries);
    });
  },
);

interface EntryCase {
  name: string;
  key: string;
  value: unknown;
  others?: Record<string, unknown>;
  read: { to: string; by: number[]; known: Record<string, number>; src?: number[] } | null;
}

interface OriginCase {
  name: string;
  lists: number[][];
  /** Client et horloge d'un caractère de la copie, puis de celui qu'il recopie (ou `null`). */
  asks: [number, number, number | null, number | null][];
}

describe('registre des déplacements : lecture d’une entrée, partagée avec le cœur', () => {
  const { cases, origins, notes } = JSON.parse(readFileSync(ENTRIES, 'utf8')) as {
    cases: EntryCase[];
    origins: OriginCase[];
    notes: { name: string; key: string; source: string | null }[];
  };

  it.each(notes.map((each) => [each.name, each] as const))(
    'témoin de retrait : %s',
    (_, { key, source }) => {
      expect(notedSource(key)).toBe(source);
    },
  );

  it.each(origins.map((each) => [each.name, each] as const))(
    'origine d’un caractère : %s',
    (_, { lists, asks }) => {
      const origin = runsReader(lists);
      for (const [client, clock, fromClient, fromClock] of asks) {
        const found = origin(Y.createID(client, clock));
        expect(found && [found.client, found.clock]).toEqual(
          fromClient === null ? null : [fromClient, fromClock],
        );
      }
    },
  );

  it('la table couvre chaque forme', () => {
    expect(cases.length).toBeGreaterThanOrEqual(38);
    expect(new Set(cases.map((each) => each.name)).size).toBe(cases.length);
  });

  /** Les entiers écrits en BigInt : le cœur les reçoit comme des entiers ordinaires. */
  const big = (value: unknown): unknown => {
    if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : value;
    if (Array.isArray(value)) return value.map(big);
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, big(each)]));
    return value;
  };

  describe.each([
    ['en nombres', (value: unknown) => value],
    ['en BigInt', big],
  ])('entiers écrits %s', (_, write) => {
    it.each(cases.map((each) => [each.name, each] as const))(
      '%s',
      (_, { key, value, others, read }) => {
        // L'entrée passe par un vrai `Y.Doc`, encodée puis relue, comme celle d'un coffre.
        const writer = new Y.Doc();
        const written = writer.getMap<unknown>(MOVES);
        written.set(key, write(value));
        for (const [other, content] of Object.entries(others ?? {}))
          written.set(other, write(content));
        const doc = new Y.Doc();
        Y.applyUpdate(doc, Y.encodeStateAsUpdate(writer));
        const moves = doc.getMap<unknown>(MOVES);
        const entry = readEntry(key, moves.get(key), moves);
        expect(entry && { ...entry, damaged: entry.damaged ?? false }).toEqual(read);
      },
    );
  });
});
