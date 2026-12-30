/**
 * Raccourcis clavier nommés (#73, repris de Gitsune `src/lib/shortcuts.ts`). Affichés selon le
 * système : symboles sur macOS (⌘⇧Z, comme les menus d'Apple), noms de touches traduits sous
 * Windows et Linux (Ctrl+Maj+Z). Aucun texte de l'interface n'écrit une touche en dur : il
 * reçoit `shortcutText(nom)`, et la liste complète s'affiche dans les réglages (et l'aide, #74).
 *
 * Écarts avec Gitsune : `aliases` (autres touches acceptées pour le même geste, comme
 * Ctrl+Maj+Z pour rétablir) et `matchesShortcut`, qui compare tous les modificateurs.
 */
import type { MessageKey, Translate } from '@/i18n';
import { isMac } from './platform';
import { foldText } from './fold';

export interface Combo {
  /** Ctrl (Windows, Linux) ou ⌘ (macOS). */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** Touche (`KeyboardEvent.key`, insensible à la casse) ou nom de `NAMED`. */
  key: string;
}

/** Touches nommées : symbole macOS et clé de traduction (`common.keys.*`) ailleurs. */
const NAMED: Record<string, { mac?: string; key: MessageKey }> = {
  Enter: { mac: '↩', key: 'common.keys.enter' },
  Escape: { mac: '⎋', key: 'common.keys.escape' },
  Tab: { mac: '⇥', key: 'common.keys.tab' },
  Space: { mac: '␣', key: 'common.keys.space' },
  Delete: { mac: '⌦', key: 'common.keys.delete' },
  ArrowUp: { mac: '↑', key: 'common.keys.up' },
  ArrowDown: { mac: '↓', key: 'common.keys.down' },
  ArrowLeft: { mac: '←', key: 'common.keys.left' },
  ArrowRight: { mac: '→', key: 'common.keys.right' },
  PageUp: { mac: '⇞', key: 'common.keys.pageUp' },
  PageDown: { mac: '⇟', key: 'common.keys.pageDown' },
  // Pas de symbole pour un clic : le mot traduit, aussi sur macOS.
  Click: { key: 'common.keys.click' },
  Wheel: { key: 'common.keys.wheel' },
};

/** Touches d'un raccourci, une par une (pour des `<kbd>` séparés). */
export function comboKeys(combo: Combo, t: Translate, mac = isMac): string[] {
  const named = NAMED[combo.key];
  if (mac) {
    return [
      ...(combo.mod ? ['⌘'] : []),
      ...(combo.alt ? ['⌥'] : []),
      ...(combo.shift ? ['⇧'] : []),
      named ? (named.mac ?? t(named.key)) : combo.key.toUpperCase(),
    ];
  }
  return [
    ...(combo.mod ? [t('common.keys.ctrl')] : []),
    ...(combo.alt ? [t('common.keys.alt')] : []),
    ...(combo.shift ? [t('common.keys.shift')] : []),
    named ? t(named.key) : combo.key.toUpperCase(),
  ];
}

/** Raccourci en texte : « ⌘⇧Z » sur macOS, « Ctrl+Maj+Z » ailleurs. */
export const formatShortcut = (combo: Combo, t: Translate, mac = isMac) =>
  comboKeys(combo, t, mac).join(mac ? '' : '+');

export interface ShortcutDef {
  combo: Combo;
  /** Variante macOS (affichée et reconnue sur macOS à la place de `combo`). */
  mac?: Combo;
  /** Autres touches reconnues pour le même geste, non affichées (Ctrl+Maj+Z pour rétablir). */
  aliases?: Combo[];
  /** Seconde touche du même geste, dans l'autre sens, affichée après « / » (↑ après ↓). */
  also?: Combo;
}

/**
 * Raccourcis d’Inkoi, par nom. Libellés : `shortcuts.names.<nom>` ; groupes :
 * `SHORTCUT_GROUPS`. Les gestionnaires restent dans les vues (App, éditeurs, arbre…), qui
 * reconnaissent la touche par `matchesShortcut`.
 */
const DEFS = {
  // Application
  palette: { combo: { mod: true, key: 'K' } },
  help: {
    combo: { key: 'F1' },
    mac: { mod: true, shift: true, key: '?' },
    aliases: [{ key: 'F1' }],
  },
  sidebar: { combo: { mod: true, key: '\\' } },
  settings: { combo: { mod: true, key: ',' } },
  focus: { combo: { mod: true, shift: true, key: 'F' } },
  library: { combo: { mod: true, shift: true, key: 'L' } },
  home: { combo: { mod: true, shift: true, key: 'H' } },
  /** Espaces (E1.4) : choisir l'espace affiché dans l'arbre, à côté de la palette (⌘K). */
  switchSpace: { combo: { mod: true, shift: true, key: 'K' } },
  /** Journal (#110) : ouvre la page du jour, ou la crée. */
  journal: { combo: { mod: true, alt: true, key: 'J' } },
  /** Versions (V1.3) : enregistre une version de la page ouverte, avec un nom si on veut. */
  saveVersion: { combo: { mod: true, alt: true, key: 'S' } },
  uiLarger: { combo: { mod: true, key: '+' }, aliases: [{ mod: true, key: '=' }] },
  uiSmaller: { combo: { mod: true, key: '-' } },
  uiReset: { combo: { mod: true, key: '0' } },
  // Édition (documents, tableur, diagrammes, carnets)
  undo: { combo: { mod: true, key: 'Z' } },
  redo: {
    combo: { mod: true, key: 'Y' },
    mac: { mod: true, shift: true, key: 'Z' },
    aliases: [
      { mod: true, shift: true, key: 'Z' },
      { mod: true, key: 'Y' },
    ],
  },
  bold: { combo: { mod: true, key: 'B' } },
  italic: { combo: { mod: true, key: 'I' } },
  /**
   * Mise en forme sans la barre (ADR 0019 §2) : raccourcis de TipTap, nommés ici pour être affichés
   * (onglet Format, réglages, aide). Pas de citation : Ctrl+Maj+B y est pris par le gras.
   */
  underline: { combo: { mod: true, key: 'U' } },
  strike: { combo: { mod: true, shift: true, key: 'S' } },
  inlineCode: { combo: { mod: true, key: 'E' } },
  /**
   * Exposant et indice (`textMarks.ts`) : une lettre, pas une ponctuation. « . » se tape avec Maj
   * sur AZERTY et « ; » sur QWERTZ, et ⌘/Ctrl + Maj + « . » ou « , » migrent ou planifient une
   * entrée du bullet journal. Ceux de Word (« = ») agrandissent l'interface, ceux de LibreOffice
   * (Maj + P et B) sont la priorité du bullet journal et le gras. A comme « au-dessus », N comme
   * « en dessous » ; ni l'un ni l'autre n'est pris par macOS, Windows, WebView2 ni WebKitGTK.
   */
  superscript: { combo: { mod: true, shift: true, key: 'A' } },
  subscript: { combo: { mod: true, shift: true, key: 'N' } },
  /**
   * Effacer la mise en forme des caractères. Ctrl + M de LibreOffice (« M » comme mise en forme),
   * avec Maj : ⌘M réduit la fenêtre sous macOS. Une lettre, sans AltGr sur AZERTY ni QWERTZ ; pas
   * Ctrl + Espace de Word (Spotlight, changement de méthode de saisie sous Linux), ni Ctrl + Maj + U
   * (saisie Unicode de GTK), ni « \ » de Google Docs (AltGr).
   */
  clearFormatting: { combo: { mod: true, shift: true, key: 'M' } },
  /** Espace insécable (U+00A0), comme dans Word et LibreOffice. */
  nbsp: { combo: { mod: true, shift: true, key: 'Space' } },
  /** Changer la casse (minuscules, MAJUSCULES, Chaque Mot), comme Maj + F3 de Word. */
  changeCase: { combo: { shift: true, key: 'F3' } },
  paragraph: { combo: { mod: true, alt: true, key: '0' } },
  heading1: { combo: { mod: true, alt: true, key: '1' } },
  heading2: { combo: { mod: true, alt: true, key: '2' } },
  heading3: { combo: { mod: true, alt: true, key: '3' } },
  orderedList: { combo: { mod: true, shift: true, key: '7' } },
  bulletList: { combo: { mod: true, shift: true, key: '8' } },
  taskList: { combo: { mod: true, shift: true, key: '9' } },
  paste: { combo: { mod: true, key: 'V' } },
  duplicate: { combo: { mod: true, key: 'D' } },
  submit: { combo: { mod: true, key: 'Enter' } },
  openLink: { combo: { mod: true, key: 'Click' } },
  copyBlock: { combo: { alt: true, key: 'Click' } },
  /** Format des blocs (#317) : la même touche une seconde fois revient à gauche. */
  alignCenter: { combo: { mod: true, shift: true, key: 'E' } },
  alignRight: { combo: { mod: true, shift: true, key: 'R' } },
  alignJustify: { combo: { mod: true, shift: true, key: 'J' } },
  /** Orthographe (#103) : faute suivante et ses suggestions, comme dans les traitements de texte. */
  spelling: { combo: { key: 'F7' } },
  /** Bullet journal (#113) : sorte, état et signe de l'entrée au curseur (`bulletJournal.ts`). */
  bulletTask: { combo: { mod: true, shift: true, key: '1' } },
  bulletEvent: { combo: { mod: true, shift: true, key: '2' } },
  bulletNote: { combo: { mod: true, shift: true, key: '3' } },
  bulletDone: { combo: { mod: true, key: 'Enter' } },
  bulletMigrate: { combo: { mod: true, shift: true, key: '.' } },
  bulletSchedule: { combo: { mod: true, shift: true, key: ',' } },
  bulletCancel: { combo: { mod: true, shift: true, key: 'X' } },
  bulletPriority: { combo: { mod: true, shift: true, key: 'P' } },
  // Pas Maj + I : les outils de développement de la WebView le prennent.
  bulletInspiration: { combo: { mod: true, shift: true, key: 'O' } },
  /** Recherche (et remplacement) dans la page, au-dessus de la page (barre affichée ou non). */
  findInPage: { combo: { mod: true, key: 'F' } },
  /** Détails de la tâche au curseur : échéance, rappel, répétition, priorité, indicateur. */
  taskDetails: { combo: { mod: true, alt: true, key: 'T' } },
  /** Note de bas de page (L1.1), comme dans Word. */
  footnote: { combo: { mod: true, alt: true, key: 'F' } },
  /** Définition par l'IA du mot ou de la sélection (pas ⌘⌥D : il masque le Dock de macOS). */
  define: { combo: { mod: true, shift: true, key: 'D' } },
  /** Partie précédente ou suivante d'un livre, depuis une de ses pages. */
  bookPrevPart: { combo: { alt: true, key: 'PageUp' } },
  bookNextPart: { combo: { alt: true, key: 'PageDown' } },
  /** Tableur : feuille précédente ou suivante du classeur (Ctrl+Page change d'onglet). */
  sheetPrev: { combo: { alt: true, key: 'PageUp' } },
  sheetNext: { combo: { alt: true, key: 'PageDown' } },
  /** Tableur : recopier vers le bas ou vers la droite (comme Excel). */
  fillDown: { combo: { mod: true, key: 'D' } },
  fillRight: { combo: { mod: true, key: 'R' } },
  /** Terme de l'index du livre (L1.7), comme « Marquer l'entrée » de Word. */
  indexTerm: { combo: { alt: true, shift: true, key: 'X' } },
  /** Carnets (#2) : zoom sous le pointeur. */
  notebookZoom: { combo: { mod: true, key: 'Wheel' } },
  /** Carnets (#562) : retour à la page quittée en suivant un lien du PDF, comme dans un lecteur. */
  notebookBack: { combo: { alt: true, key: 'ArrowLeft' } },
  // Arbre des pages
  rename: { combo: { key: 'F2' } },
  pageMenu: { combo: { shift: true, key: 'F10' } },
  movePage: {
    combo: { alt: true, key: 'ArrowUp' },
    also: { alt: true, key: 'ArrowDown' },
  },
  nestPage: {
    combo: { alt: true, key: 'ArrowRight' },
    also: { alt: true, key: 'ArrowLeft' },
  },
  // Onglets (#292) : Ctrl+Page suivante / précédente comme les navigateurs ; sur macOS, ⌘⌥→ / ⌘⌥←
  // et ⌘⌥W (⌘W ferme la fenêtre dans le menu du système).
  nextTab: {
    combo: { mod: true, key: 'PageDown' },
    mac: { mod: true, alt: true, key: 'ArrowRight' },
  },
  prevTab: {
    combo: { mod: true, key: 'PageUp' },
    mac: { mod: true, alt: true, key: 'ArrowLeft' },
  },
  closeTab: { combo: { mod: true, key: 'W' }, mac: { mod: true, alt: true, key: 'W' } },
  reopenTab: { combo: { mod: true, shift: true, key: 'T' } },
  /** Onglet neuf sur l'Accueil (#518), comme dans un navigateur ; aussi le bouton « + ». */
  newTab: { combo: { mod: true, key: 'T' } },
  /**
   * Ouvrir une page dans un nouvel onglet (#518), partout où une page s'ouvre : Ctrl / ⌘ + clic,
   * ou Ctrl / ⌘ + Entrée sur l'élément qui a le focus (aussi le clic du milieu, dit par l'aide).
   */
  openInNewTab: { combo: { mod: true, key: 'Click' }, also: { mod: true, key: 'Enter' } },
  /** Cartes mentales (#120) : tout au clavier, comme dans un plan (`mindmap.ts`). */
  mindChild: { combo: { key: 'Tab' } },
  mindSibling: { combo: { key: 'Enter' } },
  mindOutdent: { combo: { shift: true, key: 'Tab' } },
  mindFold: { combo: { key: 'Space' } },
  mindEdit: { combo: { key: 'F2' } },
  mindReorder: {
    combo: { alt: true, key: 'ArrowUp' },
    also: { alt: true, key: 'ArrowDown' },
  },
  mindLevel: {
    combo: { alt: true, key: 'ArrowRight' },
    also: { alt: true, key: 'ArrowLeft' },
  },
  /** Tableau blanc (#122) : une lettre par outil, comme dans les logiciels de dessin. */
  boardSelect: { combo: { key: 'V' } },
  boardPen: { combo: { key: 'P' } },
  boardHighlighter: { combo: { key: 'H' } },
  boardEraser: { combo: { key: 'E' } },
  boardLasso: { combo: { key: 'L' } },
  /**
   * Page Tableau blanc (ADR 0023 § 6) : les lettres d'outil ci-dessus, plus la main et la vue.
   * `M` pour la main : `H` est déjà le surligneur. Maj + 1 et Maj + 2 se reconnaissent à la
   * touche physique (`event.code`), le caractère produit changeant d'un clavier à l'autre.
   */
  whiteboardHand: { combo: { key: 'M' } },
  whiteboardPan: { combo: { key: 'Space' } },
  whiteboardZoom: { combo: { key: '+' }, also: { key: '-' } },
  whiteboardZoomReset: { combo: { key: '0' } },
  whiteboardFit: { combo: { shift: true, key: '1' } },
  whiteboardFitSelection: { combo: { shift: true, key: '2' } },
  whiteboardNext: { combo: { key: 'Tab' }, also: { shift: true, key: 'Tab' } },
  /**
   * Objets du tableau (ADR 0023 § 6 et § 7, lot W1.3) : une lettre par outil de pose, les flèches
   * pour déplacer l'objet choisi (Maj : grand pas), Entrée pour écrire dedans, et Alt + F10 pour
   * aller à la barre de la sélection (Tab, lui, passe à l'objet suivant).
   */
  whiteboardNote: { combo: { key: 'N' } },
  whiteboardShape: { combo: { key: 'R' } },
  whiteboardFrame: { combo: { key: 'F' } },
  whiteboardText: { combo: { key: 'T' } },
  /**
   * Connecteur (lot W1.4) : la lettre prend l'outil ; avec un objet choisi seul, elle commence un
   * lien depuis lui, que Tab (l'autre objet) et Entrée finissent.
   */
  whiteboardConnector: { combo: { key: 'C' } },
  whiteboardMove: { combo: { key: 'ArrowRight' }, also: { shift: true, key: 'ArrowRight' } },
  whiteboardEdit: { combo: { key: 'Enter' } },
  whiteboardBar: { combo: { alt: true, key: 'F10' } },
  /** Coche ou décoche la ligne au curseur, dans le texte d'un objet (⌘/Ctrl + Entrée le ferme). */
  boardCheck: { combo: { mod: true, shift: true, key: 'Enter' } },
  /** Note rapide (#298) : aussi raccourci global si le réglage l'active (`quick_note.rs`). */
  quickNote: { combo: { mod: true, alt: true, key: 'N' } },
} satisfies Record<string, ShortcutDef>;

export type ShortcutName = keyof typeof DEFS;
export const SHORTCUTS: Record<ShortcutName, ShortcutDef> = DEFS;

/** Groupes de la liste des raccourcis (réglages, aide), dans l'ordre d'affichage. */
export const SHORTCUT_GROUPS: {
  id:
    | 'app'
    | 'editing'
    | 'tasks'
    | 'book'
    | 'spreadsheet'
    | 'notebook'
    | 'mindmap'
    | 'board'
    | 'tree'
    | 'tabs';
  names: ShortcutName[];
}[] = [
  {
    id: 'app',
    names: [
      'palette',
      'quickNote',
      'help',
      'sidebar',
      'focus',
      'library',
      'home',
      'switchSpace',
      'journal',
      'saveVersion',
      'settings',
      'uiLarger',
      'uiSmaller',
      'uiReset',
    ],
  },
  {
    id: 'editing',
    names: [
      'undo',
      'redo',
      'bold',
      'italic',
      'underline',
      'strike',
      'superscript',
      'subscript',
      'inlineCode',
      'clearFormatting',
      'changeCase',
      'nbsp',
      'paragraph',
      'heading1',
      'heading2',
      'heading3',
      'bulletList',
      'orderedList',
      'taskList',
      'paste',
      'duplicate',
      'submit',
      'openLink',
      'copyBlock',
      'findInPage',
      'alignCenter',
      'alignRight',
      'alignJustify',
      'spelling',
      'footnote',
      'define',
    ],
  },
  {
    id: 'tasks',
    names: [
      'taskDetails',
      'bulletTask',
      'bulletEvent',
      'bulletNote',
      'bulletDone',
      'bulletMigrate',
      'bulletSchedule',
      'bulletCancel',
      'bulletPriority',
      'bulletInspiration',
    ],
  },
  { id: 'book', names: ['indexTerm', 'bookPrevPart', 'bookNextPart'] },
  { id: 'spreadsheet', names: ['sheetPrev', 'sheetNext', 'fillDown', 'fillRight'] },
  { id: 'notebook', names: ['notebookZoom', 'notebookBack'] },
  {
    id: 'mindmap',
    names: [
      'mindChild',
      'mindSibling',
      'mindOutdent',
      'mindFold',
      'mindEdit',
      'mindReorder',
      'mindLevel',
    ],
  },
  {
    id: 'board',
    names: [
      'boardSelect',
      'boardPen',
      'boardHighlighter',
      'boardEraser',
      'boardLasso',
      'whiteboardHand',
      'whiteboardPan',
      'whiteboardZoom',
      'whiteboardZoomReset',
      'whiteboardFit',
      'whiteboardFitSelection',
      'whiteboardNext',
      'whiteboardNote',
      'whiteboardShape',
      'whiteboardFrame',
      'whiteboardText',
      'whiteboardConnector',
      'whiteboardMove',
      'whiteboardEdit',
      'whiteboardBar',
      'boardCheck',
    ],
  },
  { id: 'tree', names: ['rename', 'pageMenu', 'movePage', 'nestPage'] },
  {
    id: 'tabs',
    names: ['newTab', 'openInNewTab', 'nextTab', 'prevTab', 'closeTab', 'reopenTab'],
  },
];

/**
 * Filtre de la page Raccourcis : un mot du libellé ou une touche (« gras », « ctrl b », « F2 »),
 * par la règle commune du repli (casse, accents, caractères spéciaux). Tous les mots doivent se
 * trouver.
 */
export function matchesQuery(query: string, label: string, keys: readonly string[]): boolean {
  const haystack = foldText(`${label} ${keys.join(' ')} ${keys.join('')}`);
  return foldText(query)
    .split(/[ +]+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** Touches d'un raccourci nommé sur ce système (variante macOS comprise). */
export function comboOf(name: ShortcutName, mac = isMac): Combo {
  const def: ShortcutDef = SHORTCUTS[name];
  return (mac && def.mac) || def.combo;
}

/** Raccourci nommé en texte (« Ctrl+K », « ⌘⇧Z », « Alt+↑ / Alt+↓ »). */
export function shortcutText(name: ShortcutName, t: Translate, mac = isMac): string {
  const def: ShortcutDef = SHORTCUTS[name];
  const main = formatShortcut(comboOf(name, mac), t, mac);
  return def.also ? `${main} / ${formatShortcut(def.also, t, mac)}` : main;
}

/** Touches lues dans un évènement clavier (sous-ensemble de `KeyboardEvent`). */
export type KeyInput = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

function comboMatches(combo: Combo, e: KeyInput): boolean {
  const mod = e.ctrlKey || e.metaKey;
  // Maj produit « + » sur certains claviers : elle n'est exigée que si le raccourci la demande.
  const shiftFree = combo.key === '+';
  // Espace : « Space » dans le registre (pour l'affichage), une espace dans l'évènement.
  const key = combo.key === 'Space' ? ' ' : combo.key;
  return (
    !!combo.mod === mod &&
    !!combo.alt === e.altKey &&
    (shiftFree || !!combo.shift === e.shiftKey) &&
    e.key.toLowerCase() === key.toLowerCase()
  );
}

/**
 * Vrai si l'évènement est le raccourci `name` : touche **et** modificateurs exacts. Ctrl+Maj+Z
 * n'est donc plus pris pour Ctrl+Z (annuler), mais reconnu comme rétablir.
 */
export function matchesShortcut(e: KeyInput, name: ShortcutName, mac = isMac): boolean {
  const def: ShortcutDef = SHORTCUTS[name];
  return [comboOf(name, mac), def.combo, ...(def.aliases ?? [])].some((c) => comboMatches(c, e));
}
