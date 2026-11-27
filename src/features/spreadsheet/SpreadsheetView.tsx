import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BarChart3,
  Bold,
  ChevronDown,
  Italic,
  ListFilter,
  Plus,
  Rows3,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Segmented } from '@/components/ui';
import {
  colToLetters,
  formatValue,
  parseRef,
  FUNCTIONS_HELP,
  isError,
  referencedCells,
  toRef,
  type ErrorCode,
  type FormulaError,
} from '@/lib/formula';
import { uid } from '@/lib/id';
import type { Page } from '@/lib/types';
import { usePageSaver } from '@/store/workspace';
import { CellColorMenu } from './CellColorMenu';
import { Chart } from './Chart';
import { inkOn, type CellLook } from './conditional';
import type { ChartType, SheetCell, SheetContent, Workbook, WorkbookContent } from './model';
import {
  addChart,
  bounds,
  chartData,
  clearValues,
  deleteChart,
  formatSelection,
  fillRange,
  pasteTsv,
  selectionRange,
  setCells,
  toTsv,
  updateChart,
  type Bounds,
  type CellPos,
  type Selection,
} from './ops';
import { RulesDialog } from './RulesDialog';
import { SheetTabs } from './SheetTabs';
import {
  activeSheet,
  readWorkbook,
  sheetLooks,
  shiftStructure,
  withActive,
  workbookContent,
  workbookValues,
} from './workbook';
import './sheet.css';
import {
  openMenu,
  openMenuBelow,
  isMenuKey,
  openMenuFrom,
  type MenuItem,
} from '@/bestiaire/contextMenu';
import { Select } from '@/bestiaire/Select';
import { useLocale, useT, type MessageKey, type Translate } from '@/i18n';
import { matchesShortcut, shortcutText } from '@/lib/shortcuts';

const NUMBER_FORMAT_KEYS: Record<NonNullable<SheetCell['format']>, MessageKey> = {
  auto: 'spreadsheet.numberFormats.auto',
  number: 'spreadsheet.numberFormats.number',
  currency: 'spreadsheet.numberFormats.currency',
  percent: 'spreadsheet.numberFormats.percent',
  date: 'spreadsheet.numberFormats.date',
};
const numberFormatOptions = (t: Translate) =>
  (Object.keys(NUMBER_FORMAT_KEYS) as NonNullable<SheetCell['format']>[]).map((value) => ({
    value,
    label: t(NUMBER_FORMAT_KEYS[value]),
  }));

const DEFAULT_WIDTH = 110;
const HISTORY = 100;
const CHART_KEYS: Record<ChartType, MessageKey> = {
  bar: 'spreadsheet.chart.types.bar',
  line: 'spreadsheet.chart.types.line',
  area: 'spreadsheet.chart.types.area',
  pie: 'spreadsheet.chart.types.pie',
};

const ERROR_KEYS: Record<ErrorCode, MessageKey> = {
  '#DIV/0!': 'spreadsheet.errors.divZero',
  '#REF!': 'spreadsheet.errors.ref',
  '#NAME?': 'spreadsheet.errors.name',
  '#VALUE!': 'spreadsheet.errors.value',
  '#CYCLE!': 'spreadsheet.errors.cycle',
  '#ERROR!': 'spreadsheet.errors.error',
  '#N/A': 'spreadsheet.errors.na',
  '#NUM!': 'spreadsheet.errors.num',
};

/**
 * Infobulle d'une cellule en erreur. Le moteur (`src/lib/formula`) donne un détail en français
 * (« Fonction inconnue : FOO ») : il est gardé en français, et remplacé ailleurs par le message
 * traduit de son code.
 */
const errorTitle = (t: Translate, locale: string, error: FormulaError) =>
  (locale.startsWith('fr') && error.message) || t(ERROR_KEYS[error.code]);

/**
 * Clé de la description de chaque nom de fonction : celle du premier nom de sa définition
 * (`SUM` → `SOMME`, `NB.SI` → `NB_SI`). Les noms d'une même fonction partagent sa description.
 */
const FUNCTION_KEYS = (() => {
  const first = new Map<string, string>();
  const keys = new Map<string, MessageKey>();
  for (const f of FUNCTIONS_HELP) {
    if (!first.has(f.description)) first.set(f.description, f.name.replace(/\./g, '_'));
    keys.set(f.name, `spreadsheet.functions.${first.get(f.description)}` as MessageKey);
  }
  return keys;
})();

/** Description traduite d'une fonction (celle du moteur, en français, si elle manque). */
function functionDescription(t: Translate, f: (typeof FUNCTIONS_HELP)[number]): string {
  const key = FUNCTION_KEYS.get(f.name);
  const text = key ? t(key) : f.description;
  return text === key ? f.description : text;
}

const single = (pos: CellPos): Selection => ({ anchor: pos, focus: pos });

/**
 * Couleurs d'une cellule en variables locales (couleurs de contenu : choisies, ou données par une
 * règle conditionnelle, qui l'emporte) ; `sheet.css` les applique, sauf en contraste élevé. Un
 * fond sans couleur de texte reçoit l'encre la plus lisible.
 */
function cellColors(cell: SheetCell | undefined, look: CellLook | undefined) {
  const fill = look?.fill ?? cell?.fill;
  const ink = look?.color ?? cell?.color ?? (fill ? inkOn(fill) : undefined);
  const vars: Record<string, string> = {};
  if (fill) vars['--cell-fill'] = fill;
  if (ink) vars['--cell-ink'] = ink;
  if (look?.bar) {
    vars['--cell-bar'] = look.bar.color;
    vars['--cell-bar-size'] = `${Math.round(look.bar.ratio * 100)}%`;
  }
  return vars;
}

export function SpreadsheetView({ page }: { page: Page }) {
  const t = useT();
  const locale = useLocale();
  const defaultName = useCallback((n: number) => t('spreadsheet.sheets.defaultName', { n }), [t]);
  const [workbook, setWorkbook] = useState<Workbook>(() => readWorkbook(page.content, defaultName));
  const bookRef = useRef(workbook);
  const sheet = activeSheet(workbook);
  const history = useRef<{ undo: Workbook[]; redo: Workbook[] }>({ undo: [], redo: [] });
  const [selection, setSelection] = useState<Selection>(single({ col: 0, row: 0 }));
  const [editing, setEditing] = useState<{ ref: string; value: string } | null>(null);
  const [resizing, setResizing] = useState<{ col: number; width: number } | null>(null);
  const dragging = useRef(false);
  /** Dernière copie faite dans la grille : collée, ses formules suivent le déplacement. */
  const copied = useRef<{ text: string; from: CellPos; cut: boolean } | null>(null);
  /** Zone visée par la poignée de recopie, pendant le glisser. */
  const [fillTarget, setFillTarget] = useState<Bounds | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const save = usePageSaver<WorkbookContent>(page, 500);

  const commit = useCallback(
    (next: Workbook, record = true) => {
      if (next === bookRef.current) return;
      if (record)
        history.current = {
          undo: [...history.current.undo.slice(-HISTORY), bookRef.current],
          redo: [],
        };
      // Autre feuille affichée (annuler, rétablir, onglets) : la sélection repart de A1.
      if (next.sheets[next.active]?.id !== activeSheet(bookRef.current).id) {
        setSelection(single({ col: 0, row: 0 }));
        setEditing(null);
      }
      bookRef.current = next;
      setWorkbook(next);
      save(workbookContent(next));
    },
    [save],
  );
  /** Modifie la feuille active. */
  const change = (fn: (s: SheetContent) => SheetContent) => {
    const book = bookRef.current;
    const next = fn(activeSheet(book));
    if (next !== activeSheet(book)) commit(withActive(book, next));
  };
  /** Modifie le classeur (feuilles, structure). */
  const changeBook = (fn: (w: Workbook) => Workbook) => commit(fn(bookRef.current));

  const undo = () => {
    const previous = history.current.undo.pop();
    if (!previous) return;
    history.current.redo.push(bookRef.current);
    commit(previous, false);
  };
  const redo = () => {
    const next = history.current.redo.pop();
    if (!next) return;
    history.current.undo.push(bookRef.current);
    commit(next, false);
  };
  /** Feuille affichée : pas d'entrée dans l'historique, mais enregistrée avec la page. */
  const showSheet = (index: number) => {
    const book = bookRef.current;
    if (index < 0 || index >= book.sheets.length || index === book.active) return;
    commit({ ...book, active: index }, false);
    gridRef.current?.focus();
  };

  // astuce React : un seul calcul pour tout le classeur, refait seulement quand il change ; les
  // formules d'une feuille peuvent lire les autres (`Ventes!B3`).
  const allValues = useMemo(() => workbookValues(workbook), [workbook]);
  const values = allValues[workbook.active];
  // Mise en forme conditionnelle : recalculée avec les valeurs ; les formules des règles lisent
  // tout le classeur (`Ventes!B3`).
  const looks = useMemo(
    () => sheetLooks(workbook, allValues, workbook.active),
    [workbook, allValues],
  );
  const active = selection.focus;
  const activeRef = toRef(active.col, active.row);
  const activeCell = sheet.cells[activeRef];
  const b = bounds(selection);
  const highlighted = useMemo(
    () => new Set(editing?.value.startsWith('=') ? referencedCells(editing.value) : []),
    [editing],
  );
  const width = (col: number) =>
    resizing?.col === col ? resizing.width : (sheet.colWidths?.[col] ?? DEFAULT_WIDTH);

  const move = (dc: number, dr: number, extend = false) => {
    const focus = {
      col: Math.min(Math.max(0, active.col + dc), sheet.cols - 1),
      row: Math.min(Math.max(0, active.row + dr), sheet.rows - 1),
    };
    setSelection(extend ? { anchor: selection.anchor, focus } : single(focus));
    gridRef.current
      ?.querySelector(`[data-ref="${toRef(focus.col, focus.row)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const finishEdit = (moveBy?: [number, number]) => {
    if (editing) {
      if ((sheet.cells[editing.ref]?.v ?? '') !== editing.value)
        change((s) => setCells(s, { [editing.ref]: { v: editing.value } }));
      setEditing(null);
    }
    if (moveBy) move(...moveBy);
    gridRef.current?.focus();
  };

  const onGridKeyDown = (e: KeyboardEvent) => {
    if (editing) return;
    const run = (action: () => void) => {
      e.preventDefault();
      action();
    };
    if (matchesShortcut(e, 'fillDown')) return run(() => fillFromEdge('down'));
    if (matchesShortcut(e, 'fillRight')) return run(() => fillFromEdge('right'));
    if (matchesShortcut(e, 'sheetPrev')) return run(() => showSheet(workbook.active - 1));
    if (matchesShortcut(e, 'sheetNext')) return run(() => showSheet(workbook.active + 1));
    if (isMenuKey(e))
      return run(() => gridRef.current && openMenuFrom(gridRef.current, structureItems()));
    if (matchesShortcut(e, 'undo')) return run(undo);
    if (matchesShortcut(e, 'redo')) return run(redo);
    if (matchesShortcut(e, 'bold')) return run(() => toggleFormat('bold'));
    if (matchesShortcut(e, 'italic')) return run(() => toggleFormat('italic'));
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    if (arrows[e.key]) {
      e.preventDefault();
      move(...arrows[e.key], e.shiftKey);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      move(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      setEditing({ ref: activeRef, value: activeCell?.v ?? '' });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      change((s) => clearValues(s, selection));
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      // Taper un caractère remplace le contenu, comme dans Excel.
      e.preventDefault();
      setEditing({ ref: activeRef, value: e.key });
    }
  };

  const toggleFormat = (key: 'bold' | 'italic') =>
    change((s) => formatSelection(s, selection, { [key]: !activeCell?.[key] }));
  const setFormat = (format: Partial<SheetCell>) =>
    change((s) => formatSelection(s, selection, format));

  const insertChart = () => {
    const oneCell = b.top === b.bottom && b.left === b.right;
    const range = oneCell ? guessRange() : selectionRange(selection);
    change((s) =>
      addChart(s, { id: uid(), type: 'bar', title: t('spreadsheet.chart.defaultTitle'), range }),
    );
  };

  /** Sans sélection : la zone remplie autour de A1. */
  const guessRange = () => {
    let right = 0;
    let bottom = 0;
    for (const ref of Object.keys(sheet.cells)) {
      const m = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!m || !sheet.cells[ref].v) continue;
      right = Math.max(
        right,
        m[1].split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1,
      );
      bottom = Math.max(bottom, Number(m[2]) - 1);
    }
    return `A1:${toRef(right, bottom)}`;
  };

  // Suggestions de fonctions pendant la saisie d'une formule.
  const suggestions = useMemo(() => {
    const match = editing?.value.startsWith('=') ? /([A-Za-zÀ-ÿ.]+)$/.exec(editing.value) : null;
    if (!match) return [];
    const typed = match[1].toUpperCase();
    return FUNCTIONS_HELP.filter((f) => f.name.startsWith(typed)).slice(0, 6);
  }, [editing]);

  const display = (ref: string) => {
    const value = values[ref];
    const cell = sheet.cells[ref];
    if (value === undefined || value === null) return '';
    return formatValue(value, cell?.format ?? 'auto', locale);
  };

  /**
   * Ctrl+D / Ctrl+R, comme Excel : la première ligne (ou colonne) de la sélection recopiée dans
   * le reste, sans suite ; une seule ligne sélectionnée reprend celle du dessus.
   */
  const fillFromEdge = (direction: 'down' | 'right') => {
    const down = direction === 'down';
    const single = down ? b.top === b.bottom : b.left === b.right;
    if (single && (down ? b.top === 0 : b.left === 0)) return;
    const source = down
      ? { ...b, top: single ? b.top - 1 : b.top, bottom: single ? b.top - 1 : b.top }
      : { ...b, left: single ? b.left - 1 : b.left, right: single ? b.left - 1 : b.left };
    const target = down ? { ...b, top: source.top } : { ...b, left: source.left };
    change((s) => fillRange(s, source, target, true));
  };

  /** Poignée de recopie : glisser vers le bas, le haut, la droite ou la gauche. */
  const startFill = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const source = b;
    let target: Bounds | null = null;
    const onMove = (e: PointerEvent) => {
      const cell = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest(
        'td[data-ref]',
      );
      const pos = cell && parseRef(cell.getAttribute('data-ref') ?? '');
      if (!pos) return;
      const down = pos.row - source.bottom;
      const up = source.top - pos.row;
      const right = pos.col - source.right;
      const left = source.left - pos.col;
      const vertical = Math.max(down, up);
      const horizontal = Math.max(right, left);
      if (vertical <= 0 && horizontal <= 0) target = null;
      else if (vertical >= horizontal)
        target = down > 0 ? { ...source, bottom: pos.row } : { ...source, top: pos.row };
      else target = right > 0 ? { ...source, right: pos.col } : { ...source, left: pos.col };
      setFillTarget(target);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setFillTarget(null);
      if (!target) return;
      const done = target;
      change((s) => fillRange(s, source, done));
      setSelection({
        anchor: { col: done.left, row: done.top },
        focus: { col: done.right, row: done.bottom },
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /** Lignes et colonnes de la sélection : insertion avant ou après, suppression. */
  const structureItems = (area = b, only?: 'rows' | 'cols'): MenuItem[] => {
    const rows = area.bottom - area.top + 1;
    const cols = area.right - area.left + 1;
    const shift = (kind: 'rows' | 'cols', at: number, count: number) => () => {
      changeBook((w) => shiftStructure(w, kind, at, count));
      if (count < 0) {
        // La sélection reste sur la première ligne (ou colonne) qui suit, dans la feuille.
        const left = Math.min(area.left, sheet.cols - 1 - (kind === 'cols' ? -count : 0));
        const top = Math.min(area.top, sheet.rows - 1 - (kind === 'rows' ? -count : 0));
        setSelection(single({ col: Math.max(0, left), row: Math.max(0, top) }));
      }
    };
    const rowItems: MenuItem[] = [
      {
        label: t('spreadsheet.structure.insertRowsAbove', { count: rows }),
        onClick: shift('rows', area.top, rows),
      },
      {
        label: t('spreadsheet.structure.insertRowsBelow', { count: rows }),
        onClick: shift('rows', area.bottom + 1, rows),
      },
      {
        label: t('spreadsheet.structure.deleteRows', { count: rows }),
        danger: true,
        disabled: rows >= sheet.rows,
        onClick: shift('rows', area.top, -rows),
      },
    ];
    const colItems: MenuItem[] = [
      {
        label: t('spreadsheet.structure.insertColsLeft', { count: cols }),
        onClick: shift('cols', area.left, cols),
      },
      {
        label: t('spreadsheet.structure.insertColsRight', { count: cols }),
        onClick: shift('cols', area.right + 1, cols),
      },
      {
        label: t('spreadsheet.structure.deleteCols', { count: cols }),
        danger: true,
        disabled: cols >= sheet.cols,
        onClick: shift('cols', area.left, -cols),
      },
    ];
    if (only === 'rows') return rowItems;
    if (only === 'cols') return colItems;
    return [...rowItems, '-', ...colItems];
  };

  const startResize = (col: number, event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = width(col);
    const onMove = (e: PointerEvent) =>
      setResizing({ col, width: Math.max(48, startWidth + e.clientX - startX) });
    const onUp = (e: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setResizing(null);
      const finalWidth = Math.max(48, startWidth + e.clientX - startX);
      change((s) => ({ ...s, colWidths: { ...s.colWidths, [col]: finalWidth } }));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="sheet">
      <div className="sheet-toolbar">
        <button
          className="icon-btn"
          title={t('spreadsheet.undo', { keys: shortcutText('undo', t) })}
          onClick={undo}
        >
          <Undo2 size={15} />
        </button>
        <button
          className="icon-btn"
          title={t('spreadsheet.redo', { keys: shortcutText('redo', t) })}
          onClick={redo}
        >
          <Redo2 size={15} />
        </button>
        <span className="toolbar-sep" />
        <button
          className={`icon-btn${activeCell?.bold ? ' active' : ''}`}
          title={t('spreadsheet.bold', { keys: shortcutText('bold', t) })}
          onClick={() => toggleFormat('bold')}
        >
          <Bold size={15} />
        </button>
        <button
          className={`icon-btn${activeCell?.italic ? ' active' : ''}`}
          title={t('spreadsheet.italic', { keys: shortcutText('italic', t) })}
          onClick={() => toggleFormat('italic')}
        >
          <Italic size={15} />
        </button>
        <Segmented
          value={activeCell?.align ?? 'auto'}
          options={[
            { value: 'left', label: <AlignLeft size={14} />, title: t('spreadsheet.alignLeft') },
            {
              value: 'center',
              label: <AlignCenter size={14} />,
              title: t('spreadsheet.alignCenter'),
            },
            { value: 'right', label: <AlignRight size={14} />, title: t('spreadsheet.alignRight') },
          ]}
          onChange={(align) => setFormat({ align: align as SheetCell['align'] })}
        />
        <Select
          value={activeCell?.format ?? 'auto'}
          onChange={(format) => setFormat({ format })}
          title={t('spreadsheet.numberFormat')}
          aria-label={t('spreadsheet.numberFormat')}
          options={numberFormatOptions(t)}
        />
        <CellColorMenu
          target="text"
          value={activeCell?.color}
          onChange={(color) => setFormat({ color })}
        />
        <CellColorMenu
          target="fill"
          value={activeCell?.fill}
          onChange={(fill) => setFormat({ fill })}
        />
        <button
          className={`icon-btn${sheet.rules?.length ? ' active' : ''}`}
          onClick={() => setRulesOpen(true)}
          title={t('spreadsheet.rules.menu')}
          aria-label={t('spreadsheet.rules.menu')}
          aria-haspopup="dialog"
        >
          <ListFilter size={15} />
        </button>
        <span className="toolbar-sep" />
        <button className="btn small" onClick={insertChart} title={t('spreadsheet.insertChart')}>
          <BarChart3 size={14} /> {t('spreadsheet.chart.label')}
        </button>
        <button
          className="btn small"
          aria-haspopup="menu"
          onClick={(e) => openMenuBelow(e.currentTarget, structureItems())}
        >
          <Rows3 size={14} /> {t('spreadsheet.structure.menu')} <ChevronDown size={12} />
        </button>
        <span className="spacer" />
        <button
          className="btn small ghost"
          onClick={() => change((s) => ({ ...s, rows: s.rows + 20 }))}
        >
          <Plus size={13} /> {t('spreadsheet.addRows', { count: 20 })}
        </button>
        <button
          className="btn small ghost"
          onClick={() => change((s) => ({ ...s, cols: s.cols + 1 }))}
        >
          <Plus size={13} /> {t('spreadsheet.addColumn')}
        </button>
      </div>

      <div className="formula-bar">
        <span className="name-box">{selectionRange(selection)}</span>
        <span className="fx">fx</span>
        <div className="formula-input">
          <input
            value={editing?.ref === activeRef ? editing.value : (activeCell?.v ?? '')}
            placeholder={t('spreadsheet.formulaPlaceholder')}
            onFocus={() => !editing && setEditing({ ref: activeRef, value: activeCell?.v ?? '' })}
            onChange={(e) => setEditing({ ref: activeRef, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finishEdit([0, 1]);
              if (e.key === 'Escape') {
                setEditing(null);
                gridRef.current?.focus();
              }
            }}
            onBlur={() => editing && finishEdit()}
          />
          {suggestions.length > 0 && (
            <div className="fn-suggestions">
              {suggestions.map((f) => (
                <button
                  key={f.name}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setEditing(
                      (ed) =>
                        ed && { ...ed, value: ed.value.replace(/[A-Za-zÀ-ÿ.]+$/, `${f.name}(`) },
                    );
                  }}
                >
                  <code>{f.signature}</code>
                  <span>{functionDescription(t, f)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div
        ref={gridRef}
        className="sheet-grid"
        tabIndex={0}
        onKeyDown={onGridKeyDown}
        onCopy={(e) => {
          if (editing) return;
          e.preventDefault();
          const text = toTsv(sheet, selection);
          e.clipboardData.setData('text/plain', text);
          copied.current = { text, from: { col: b.left, row: b.top }, cut: false };
        }}
        onCut={(e) => {
          if (editing) return;
          e.preventDefault();
          const text = toTsv(sheet, selection);
          e.clipboardData.setData('text/plain', text);
          // Couper puis coller déplace : les formules gardent leurs références.
          copied.current = { text, from: { col: b.left, row: b.top }, cut: true };
          change((s) => clearValues(s, selection));
        }}
        onPaste={(e) => {
          if (editing) return;
          e.preventDefault();
          const text = e.clipboardData.getData('text/plain');
          const memo = copied.current;
          const ours = memo && !memo.cut && memo.text === text.replace(/\r/g, '');
          const [next, pasted] = pasteTsv(
            sheet,
            { col: b.left, row: b.top },
            text,
            ours ? memo.from : undefined,
          );
          change(() => next);
          setSelection(pasted);
        }}
        onPointerUp={() => (dragging.current = false)}
      >
        <table>
          <colgroup>
            <col style={{ width: 44 }} />
            {Array.from({ length: sheet.cols }, (_, c) => (
              <col key={c} style={{ width: width(c) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="corner" />
              {Array.from({ length: sheet.cols }, (_, c) => (
                <th
                  key={c}
                  className={c >= b.left && c <= b.right ? 'in-selection' : ''}
                  onClick={() =>
                    setSelection({
                      anchor: { col: c, row: 0 },
                      focus: { col: c, row: sheet.rows - 1 },
                    })
                  }
                  onContextMenu={(e) => {
                    // Clic droit hors de la sélection : la colonne seule.
                    const inside = c >= b.left && c <= b.right;
                    const area = inside
                      ? { ...b, top: 0, bottom: sheet.rows - 1 }
                      : { left: c, right: c, top: 0, bottom: sheet.rows - 1 };
                    setSelection({
                      anchor: { col: area.left, row: 0 },
                      focus: { col: area.right, row: sheet.rows - 1 },
                    });
                    openMenu(e, structureItems(area, 'cols'));
                  }}
                >
                  {colToLetters(c)}
                  <span
                    className="col-resizer"
                    onPointerDown={(e) => startResize(c, e)}
                    onClick={(e) => e.stopPropagation()}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: sheet.rows }, (_, r) => (
              <tr key={r}>
                <th
                  className={r >= b.top && r <= b.bottom ? 'in-selection' : ''}
                  onClick={() =>
                    setSelection({
                      anchor: { col: 0, row: r },
                      focus: { col: sheet.cols - 1, row: r },
                    })
                  }
                  onContextMenu={(e) => {
                    const inside = r >= b.top && r <= b.bottom;
                    const area = inside
                      ? { ...b, left: 0, right: sheet.cols - 1 }
                      : { top: r, bottom: r, left: 0, right: sheet.cols - 1 };
                    setSelection({
                      anchor: { col: 0, row: area.top },
                      focus: { col: sheet.cols - 1, row: area.bottom },
                    });
                    openMenu(e, structureItems(area, 'rows'));
                  }}
                >
                  {r + 1}
                </th>
                {Array.from({ length: sheet.cols }, (_, c) => {
                  const ref = toRef(c, r);
                  const cell = sheet.cells[ref];
                  const value = values[ref];
                  const selected = c >= b.left && c <= b.right && r >= b.top && r <= b.bottom;
                  const isActive = c === active.col && r === active.row;
                  const align =
                    cell?.align ??
                    (typeof value === 'number'
                      ? 'right'
                      : typeof value === 'boolean'
                        ? 'center'
                        : 'left');
                  return (
                    <td
                      key={c}
                      data-ref={ref}
                      className={[
                        selected && 'selected',
                        isActive && 'active',
                        fillTarget &&
                          !selected &&
                          c >= fillTarget.left &&
                          c <= fillTarget.right &&
                          r >= fillTarget.top &&
                          r <= fillTarget.bottom &&
                          'fill-preview',
                        highlighted.has(ref) && 'referenced',
                        isError(value) && 'error',
                        cell?.v.startsWith('=') && 'formula',
                        (cell?.fill || cell?.color || looks.has(ref)) && 'tinted',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{
                        textAlign: align,
                        fontWeight: cell?.bold || looks.get(ref)?.bold ? 700 : undefined,
                        fontStyle: cell?.italic ? 'italic' : undefined,
                        ...cellColors(cell, looks.get(ref)),
                      }}
                      onPointerDown={(e) => {
                        if (editing && editing.ref !== ref) finishEdit();
                        dragging.current = true;
                        setSelection(
                          e.shiftKey
                            ? { anchor: selection.anchor, focus: { col: c, row: r } }
                            : single({ col: c, row: r }),
                        );
                      }}
                      onPointerEnter={() =>
                        dragging.current &&
                        setSelection((s) => ({ anchor: s.anchor, focus: { col: c, row: r } }))
                      }
                      onDoubleClick={() => setEditing({ ref, value: cell?.v ?? '' })}
                    >
                      {editing?.ref === ref ? (
                        <input
                          className="cell-editor"
                          autoFocus
                          value={editing.value}
                          onChange={(e) => setEditing({ ref, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              finishEdit([0, e.shiftKey ? -1 : 1]);
                            } else if (e.key === 'Tab') {
                              e.preventDefault();
                              finishEdit([e.shiftKey ? -1 : 1, 0]);
                            } else if (e.key === 'Escape') {
                              setEditing(null);
                              gridRef.current?.focus();
                            }
                          }}
                          onBlur={() => finishEdit()}
                        />
                      ) : (
                        <span title={isError(value) ? errorTitle(t, locale, value) : undefined}>
                          {display(ref)}
                        </span>
                      )}
                      {c === b.right && r === b.bottom && !editing && (
                        <span
                          className="fill-handle"
                          title={t('spreadsheet.fill.handle', {
                            down: shortcutText('fillDown', t),
                            right: shortcutText('fillRight', t),
                          })}
                          onPointerDown={startFill}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <RulesDialog
        open={rulesOpen}
        onClose={() => {
          setRulesOpen(false);
          gridRef.current?.focus();
        }}
        rules={sheet.rules ?? []}
        selection={selectionRange(selection)}
        rows={sheet.rows}
        cols={sheet.cols}
        onChange={(rules) => change((s) => ({ ...s, rules }))}
      />

      <SheetTabs
        workbook={workbook}
        defaultName={defaultName}
        onShow={showSheet}
        onChange={changeBook}
      />

      {sheet.charts.length > 0 && (
        <div className="sheet-charts">
          {sheet.charts.map((chart) => (
            <section key={chart.id} className="chart-card">
              <header>
                <input
                  className="input bare chart-title"
                  defaultValue={chart.title}
                  onBlur={(e) => change((s) => updateChart(s, chart.id, { title: e.target.value }))}
                />
                <button
                  className="icon-btn"
                  title={t('spreadsheet.chart.delete')}
                  onClick={() => change((s) => deleteChart(s, chart.id))}
                >
                  <Trash2 size={14} />
                </button>
              </header>
              <div className="chart-controls">
                <Segmented
                  value={chart.type}
                  options={(Object.keys(CHART_KEYS) as ChartType[]).map((type) => ({
                    value: type,
                    label: t(CHART_KEYS[type]),
                  }))}
                  onChange={(type) => change((s) => updateChart(s, chart.id, { type }))}
                />
                <input
                  className="input mono chart-range"
                  defaultValue={chart.range}
                  title={t('spreadsheet.chart.range')}
                  onBlur={(e) =>
                    change((s) =>
                      updateChart(s, chart.id, {
                        range: e.target.value.toUpperCase().trim() || chart.range,
                      }),
                    )
                  }
                />
              </div>
              <Chart type={chart.type} data={chartData(chart.range, values)} />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
