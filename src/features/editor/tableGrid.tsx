import type { Editor } from '@tiptap/core';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { insertTable } from './blocks';
import { GRID_COLS, GRID_ROWS, useTableGrid } from './tableGridStore';

/**
 * Grille « Insérer un tableau » (#316) : le survol choisit le nombre de lignes et de colonnes, un
 * clic insère. Au clavier : flèches pour agrandir ou réduire, Entrée pour insérer, Échap pour
 * fermer.
 */
export function TableGrid({
  onPick,
  onCancel,
  autoFocus = false,
}: {
  onPick: (rows: number, cols: number) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const t = useT();
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) grid.current?.focus();
  }, [autoFocus]);
  const clamp = (n: number, max: number) => Math.min(max, Math.max(1, n));
  const onKeyDown = (e: KeyboardEvent) => {
    const step: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (step[e.key]) {
      e.preventDefault();
      const [dr, dc] = step[e.key];
      setSize((s) => ({
        rows: clamp(s.rows + dr, GRID_ROWS),
        cols: clamp(s.cols + dc, GRID_COLS),
      }));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick(size.rows, size.cols);
    } else if (e.key === 'Escape' && onCancel) {
      e.preventDefault();
      // La grille seule se ferme, pas la fiche ouverte dessous.
      e.stopPropagation();
      onCancel();
    }
  };
  const label = t('editor.tableGrid.size', { rows: size.rows, cols: size.cols });
  return (
    <div className="table-grid-picker">
      <div
        ref={grid}
        className="table-grid"
        role="slider"
        tabIndex={0}
        aria-label={t('editor.tableGrid.label')}
        aria-valuetext={label}
        aria-valuemin={1}
        aria-valuemax={GRID_ROWS * GRID_COLS}
        aria-valuenow={size.rows * size.cols}
        onKeyDown={onKeyDown}
        style={{ gridTemplateColumns: `repeat(${GRID_COLS}, 1fr)` }}
      >
        {Array.from({ length: GRID_ROWS * GRID_COLS }, (_, i) => {
          const row = Math.floor(i / GRID_COLS) + 1;
          const col = (i % GRID_COLS) + 1;
          const on = row <= size.rows && col <= size.cols;
          return (
            <span
              key={i}
              className={`table-grid-cell${on ? ' on' : ''}`}
              onMouseEnter={() => setSize({ rows: row, cols: col })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(row, col)}
            />
          );
        })}
      </div>
      <p className="table-grid-size" aria-hidden>
        {label}
      </p>
    </div>
  );
}

/** Grille ouverte au curseur par « / Tableau », fermée par Échap ou un clic à côté. */
export function TableGridHost({ editor }: { editor: Editor }) {
  const at = useTableGrid((s) => (s.editor === editor ? s.at : null));
  const close = useTableGrid((s) => s.close);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [at, close]);
  if (!at) return null;
  const left = Math.min(at.left, window.innerWidth - 240);
  // Astuce React : un portail sort la grille du volet d'une fiche, dont l'animation (`transform`)
  // fausserait `position: fixed` ; ses événements remontent quand même par l'arbre React.
  return createPortal(
    <div ref={box} className="table-grid-popover" style={{ left, top: at.top }}>
      <TableGrid
        autoFocus
        onPick={(rows, cols) => {
          close();
          insertTable(editor, rows, cols);
        }}
        onCancel={() => {
          close();
          editor.commands.focus();
        }}
      />
    </div>,
    document.body,
  );
}
