import { CheckSquare, Square } from 'lucide-react';
import { useT } from '@/i18n';

/** Tout cocher / tout décocher, au-dessus d'un arbre de choix (Notion, OneNote). */
export function SelectionButtons({
  onSelectAll,
  onClear,
  disabled,
  canClear,
}: {
  onSelectAll: () => void;
  onClear: () => void;
  disabled: boolean;
  canClear: boolean;
}) {
  const t = useT();
  return (
    <div className="notion-import-selection">
      <button className="btn" onClick={onSelectAll} disabled={disabled}>
        <CheckSquare size={15} aria-hidden /> {t('common.selectAll')}
      </button>
      <button className="btn" onClick={onClear} disabled={disabled || !canClear}>
        <Square size={15} aria-hidden /> {t('common.unselectAll')}
      </button>
    </div>
  );
}
