import { ChevronRight } from 'lucide-react';
import { useT } from '@/i18n';
import { useDatabase } from './context';
import { groupKey, toggleGroup } from './groups';
import type { Property, SelectOption } from './model';
import { Tag } from './OptionPicker';

/**
 * Titre repliable d'un groupe, commun aux vues regroupées (galerie, liste, blog, sections du
 * kanban, tableau) : pastille de l'option (ou « Sans … ») et nombre de lignes. L'état replié est
 * gardé dans la vue (`View.collapsed`), sous le même identifiant partout.
 */
export function GroupToggle({
  property,
  option,
  count,
  open,
  className,
}: {
  property: Property;
  option: SelectOption | null;
  count: number;
  open: boolean;
  className?: string;
}) {
  const { view, change } = useDatabase();
  // Astuce React : `useT` abonne le composant à la langue ; le titre « Sans … » la suit.
  const t = useT();
  return (
    <button
      className={className ? `card-group ${className}` : 'card-group'}
      aria-expanded={open}
      onClick={() => change((d) => toggleGroup(d, view.id, groupKey(option)))}
    >
      <ChevronRight size={14} className={open ? 'open' : ''} aria-hidden />
      {option ? (
        <Tag option={option} />
      ) : (
        <span className="faint">
          {t('database.board.noValue', { name: property.name.toLowerCase() })}
        </span>
      )}
      <span className="faint">{count}</span>
    </button>
  );
}
