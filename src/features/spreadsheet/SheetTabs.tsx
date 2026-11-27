import { Plus } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import type { Workbook } from './model';
import {
  addSheet,
  deleteSheet,
  freeSheetName,
  moveSheet,
  renameSheet,
  sheetNameProblem,
  MAX_SHEET_NAME,
} from './workbook';

interface Props {
  workbook: Workbook;
  defaultName: (n: number) => string;
  onShow: (index: number) => void;
  onChange: (fn: (w: Workbook) => Workbook) => void;
}

/**
 * Onglets des feuilles, sous la grille comme dans Excel : un clic affiche la feuille, un
 * double-clic (ou F2) la renomme sur place, le clic droit (ou la touche Menu) ouvre ses options.
 * Au clavier, les flèches passent d'un onglet à l'autre (`tablist`).
 */
export function SheetTabs({ workbook, defaultName, onShow, onChange }: Props) {
  const t = useT();
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  const problem = renaming && sheetNameProblem(workbook, renaming.value, renaming.index);

  const finishRename = (keep: boolean) => {
    if (keep && renaming && !problem)
      onChange((w) => renameSheet(w, renaming.index, renaming.value));
    setRenaming(null);
  };

  const remove = async (index: number) => {
    const ok = await askConfirm({
      title: t('spreadsheet.sheets.deleteTitle', { name: workbook.sheets[index].name }),
      message: t('spreadsheet.sheets.deleteMessage'),
      confirmLabel: t('spreadsheet.sheets.delete'),
      danger: true,
    });
    if (ok) onChange((w) => deleteSheet(w, index));
  };

  const items = (index: number): MenuItem[] => [
    {
      label: t('spreadsheet.sheets.rename'),
      shortcut: 'F2',
      onClick: () => setRenaming({ index, value: workbook.sheets[index].name }),
    },
    {
      label: t('spreadsheet.sheets.moveLeft'),
      disabled: index === 0,
      onClick: () => onChange((w) => moveSheet(w, index, index - 1)),
    },
    {
      label: t('spreadsheet.sheets.moveRight'),
      disabled: index === workbook.sheets.length - 1,
      onClick: () => onChange((w) => moveSheet(w, index, index + 1)),
    },
    '-',
    {
      label: t('spreadsheet.sheets.delete'),
      danger: true,
      disabled: workbook.sheets.length <= 1,
      onClick: () => void remove(index),
    },
  ];

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const go = (to: number) => {
      e.preventDefault();
      const next = (to + workbook.sheets.length) % workbook.sheets.length;
      onShow(next);
      // Le focus suit l'onglet choisi (motif « tablist » de l'ARIA).
      requestAnimationFrame(() =>
        e.currentTarget.parentElement
          ?.querySelector<HTMLButtonElement>(`[data-sheet-index="${next}"]`)
          ?.focus(),
      );
    };
    if (e.key === 'ArrowRight') go(index + 1);
    else if (e.key === 'ArrowLeft') go(index - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(workbook.sheets.length - 1);
    else if (e.key === 'F2') {
      e.preventDefault();
      setRenaming({ index, value: workbook.sheets[index].name });
    } else if (e.key === 'Delete' && workbook.sheets.length > 1) {
      e.preventDefault();
      void remove(index);
    } else if (isMenuKey(e)) {
      e.preventDefault();
      openMenuFrom(e.currentTarget, items(index));
    }
  };

  return (
    <div className="sheet-tabs">
      <div
        className="sheet-tab-list"
        role="tablist"
        aria-label={t('spreadsheet.sheets.listLabel')}
        title={t('spreadsheet.sheets.switchHint', {
          previous: shortcutText('sheetPrev', t),
          next: shortcutText('sheetNext', t),
        })}
      >
        {workbook.sheets.map((sheet, index) =>
          renaming?.index === index ? (
            <span key={sheet.id} className="sheet-tab renaming">
              <input
                className="input"
                autoFocus
                value={renaming.value}
                maxLength={MAX_SHEET_NAME}
                aria-label={t('spreadsheet.sheets.renameLabel')}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? 'sheet-name-problem' : undefined}
                onChange={(e) => setRenaming({ index, value: e.target.value })}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') finishRename(true);
                  if (e.key === 'Escape') finishRename(false);
                }}
                onBlur={() => finishRename(true)}
              />
              {problem && (
                <span id="sheet-name-problem" className="sheet-name-problem" role="alert">
                  {t(`spreadsheet.sheets.nameProblems.${problem}`)}
                </span>
              )}
            </span>
          ) : (
            <button
              key={sheet.id}
              role="tab"
              data-sheet-index={index}
              className={`sheet-tab${index === workbook.active ? ' active' : ''}`}
              aria-selected={index === workbook.active}
              tabIndex={index === workbook.active ? 0 : -1}
              onClick={() => onShow(index)}
              onDoubleClick={() => setRenaming({ index, value: sheet.name })}
              onContextMenu={(e) => openMenu(e, items(index))}
              onKeyDown={(e) => onTabKeyDown(e, index)}
            >
              {sheet.name}
            </button>
          ),
        )}
      </div>
      <button
        className="icon-btn sheet-add"
        title={t('spreadsheet.sheets.add')}
        aria-label={t('spreadsheet.sheets.add')}
        onClick={() => onChange((w) => addSheet(w, freeSheetName(w, defaultName)))}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}
