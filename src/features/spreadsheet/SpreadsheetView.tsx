import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BarChart3,
  Bold,
  Italic,
  Plus,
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
  evaluateSheet,
  formatValue,
  FUNCTIONS_HELP,
  isError,
  referencedCells,
  toRef,
} from '@/lib/formula';
import { uid } from '@/lib/id';
import type { Page } from '@/lib/types';
import { usePageSaver } from '@/store/workspace';
import { Chart } from './Chart';
import type { ChartType, SheetCell, SheetContent } from './model';
import {
  addChart,
  bounds,
  chartData,
  clearValues,
  deleteChart,
  formatSelection,
  pasteTsv,
  rawCells,
  readSheet,
  selectionRange,
  setCells,
  toTsv,
  updateChart,
  type CellPos,
  type Selection,
} from './ops';
import './sheet.css';

const DEFAULT_WIDTH = 110;
const HISTORY = 100;
const CHART_LABELS: Record<ChartType, string> = {
  bar: 'Barres',
  line: 'Courbes',
  area: 'Aires',
  pie: 'Anneau',
};

const single = (pos: CellPos): Selection => ({ anchor: pos, focus: pos });

export function SpreadsheetView({ page }: { page: Page }) {
  const [sheet, setSheet] = useState<SheetContent>(() => readSheet(page.content));
  const sheetRef = useRef(sheet);
  const history = useRef<{ undo: SheetContent[]; redo: SheetContent[] }>({ undo: [], redo: [] });
  const [selection, setSelection] = useState<Selection>(single({ col: 0, row: 0 }));
  const [editing, setEditing] = useState<{ ref: string; value: string } | null>(null);
  const [resizing, setResizing] = useState<{ col: number; width: number } | null>(null);
  const dragging = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const save = usePageSaver<SheetContent>(page, 500);

  const commit = useCallback(
    (next: SheetContent, record = true) => {
      if (next === sheetRef.current) return;
      if (record)
        history.current = {
          undo: [...history.current.undo.slice(-HISTORY), sheetRef.current],
          redo: [],
        };
      sheetRef.current = next;
      setSheet(next);
      save(next);
    },
    [save],
  );
  const change = (fn: (s: SheetContent) => SheetContent) => commit(fn(sheetRef.current));

  const undo = () => {
    const previous = history.current.undo.pop();
    if (!previous) return;
    history.current.redo.push(sheetRef.current);
    commit(previous, false);
  };
  const redo = () => {
    const next = history.current.redo.pop();
    if (!next) return;
    history.current.undo.push(sheetRef.current);
    commit(next, false);
  };

  const values = useMemo(() => evaluateSheet(rawCells(sheet)), [sheet]);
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
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') return (e.preventDefault(), redo());
    if (mod && e.key.toLowerCase() === 'b') return (e.preventDefault(), toggleFormat('bold'));
    if (mod && e.key.toLowerCase() === 'i') return (e.preventDefault(), toggleFormat('italic'));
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
    } else if (e.key.length === 1 && !mod) {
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
    change((s) => addChart(s, { id: uid(), type: 'bar', title: 'Graphique', range }));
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
    return formatValue(value, cell?.format ?? 'auto');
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
        <button className="icon-btn" title="Annuler (Ctrl+Z)" onClick={undo}>
          <Undo2 size={15} />
        </button>
        <button className="icon-btn" title="Rétablir (Ctrl+Y)" onClick={redo}>
          <Redo2 size={15} />
        </button>
        <span className="toolbar-sep" />
        <button
          className={`icon-btn${activeCell?.bold ? ' active' : ''}`}
          title="Gras (Ctrl+B)"
          onClick={() => toggleFormat('bold')}
        >
          <Bold size={15} />
        </button>
        <button
          className={`icon-btn${activeCell?.italic ? ' active' : ''}`}
          title="Italique (Ctrl+I)"
          onClick={() => toggleFormat('italic')}
        >
          <Italic size={15} />
        </button>
        <Segmented
          value={activeCell?.align ?? 'auto'}
          options={[
            { value: 'left', label: <AlignLeft size={14} />, title: 'À gauche' },
            { value: 'center', label: <AlignCenter size={14} />, title: 'Centré' },
            { value: 'right', label: <AlignRight size={14} />, title: 'À droite' },
          ]}
          onChange={(align) => setFormat({ align: align as SheetCell['align'] })}
        />
        {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
        <select
          className="select"
          value={activeCell?.format ?? 'auto'}
          onChange={(e) => setFormat({ format: e.target.value as SheetCell['format'] })}
          title="Format des nombres"
        >
          <option value="auto">Automatique</option>
          <option value="number">Nombre (2 déc.)</option>
          <option value="currency">Monétaire €</option>
          <option value="percent">Pourcentage</option>
        </select>
        <span className="toolbar-sep" />
        <button
          className="btn small"
          onClick={insertChart}
          title="Graphique à partir de la sélection"
        >
          <BarChart3 size={14} /> Graphique
        </button>
        <span className="spacer" />
        <button
          className="btn small ghost"
          onClick={() => change((s) => ({ ...s, rows: s.rows + 20 }))}
        >
          <Plus size={13} /> 20 lignes
        </button>
        <button
          className="btn small ghost"
          onClick={() => change((s) => ({ ...s, cols: s.cols + 1 }))}
        >
          <Plus size={13} /> Colonne
        </button>
      </div>

      <div className="formula-bar">
        <span className="name-box">{selectionRange(selection)}</span>
        <span className="fx">fx</span>
        <div className="formula-input">
          <input
            value={editing?.ref === activeRef ? editing.value : (activeCell?.v ?? '')}
            placeholder="Valeur ou formule, ex. =SOMME(B2:B10)"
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
                  <span>{f.description}</span>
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
          e.clipboardData.setData('text/plain', toTsv(sheet, selection));
        }}
        onCut={(e) => {
          if (editing) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', toTsv(sheet, selection));
          change((s) => clearValues(s, selection));
        }}
        onPaste={(e) => {
          if (editing) return;
          e.preventDefault();
          const [next, pasted] = pasteTsv(
            sheet,
            { col: b.left, row: b.top },
            e.clipboardData.getData('text/plain'),
          );
          commit(next);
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
                        highlighted.has(ref) && 'referenced',
                        isError(value) && 'error',
                        cell?.v.startsWith('=') && 'formula',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{
                        textAlign: align,
                        fontWeight: cell?.bold ? 700 : undefined,
                        fontStyle: cell?.italic ? 'italic' : undefined,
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
                        <span title={isError(value) ? value.message : undefined}>
                          {display(ref)}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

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
                  title="Supprimer le graphique"
                  onClick={() => change((s) => deleteChart(s, chart.id))}
                >
                  <Trash2 size={14} />
                </button>
              </header>
              <div className="chart-controls">
                <Segmented
                  value={chart.type}
                  options={(Object.keys(CHART_LABELS) as ChartType[]).map((t) => ({
                    value: t,
                    label: CHART_LABELS[t],
                  }))}
                  onChange={(type) => change((s) => updateChart(s, chart.id, { type }))}
                />
                <input
                  className="input mono chart-range"
                  defaultValue={chart.range}
                  title="Plage de données : libellés en 1re colonne, séries ensuite"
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
