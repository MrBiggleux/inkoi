import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { Popover } from '@/components/Popover';
import type { Property, SelectOption } from './model';
import { addOption } from './ops';
import { useDatabase } from './context';
import { useT } from '@/i18n';

export function Tag({ option }: { option: SelectOption }) {
  return (
    <span className="tag" data-color={option.color}>
      {option.name}
    </span>
  );
}

interface OptionPickerProps {
  property: Property;
  value: string | string[] | null;
  anchor: HTMLElement | null;
  onClose: () => void;
  onChange: (value: string | string[] | null) => void;
}

/** Choix d'une ou plusieurs options, avec création à la volée (« Créer “urgent” »). */
export function OptionPicker({ property, value, anchor, onClose, onChange }: OptionPickerProps) {
  const { change } = useDatabase();
  const t = useT();
  const [query, setQuery] = useState('');
  const multi = property.type === 'multiSelect';
  const selected = new Set(Array.isArray(value) ? value : value ? [value] : []);
  const options = property.options ?? [];
  const q = query.trim().toLowerCase();
  const filtered = options.filter((o) => o.name.toLowerCase().includes(q));
  const exact = options.some((o) => o.name.toLowerCase() === q);

  const toggle = (id: string) => {
    if (!multi) {
      onChange(selected.has(id) ? null : id);
      onClose();
      return;
    }
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };

  const create = () => {
    let created: SelectOption | undefined;
    change((db) => {
      const [next, option] = addOption(db, property.id, query.trim());
      created = option;
      return next;
    });
    if (created) toggle(created.id);
    setQuery('');
  };

  return (
    <Popover anchor={anchor} onClose={onClose} className="option-picker">
      <input
        className="input"
        autoFocus
        placeholder={t(
          multi ? 'database.optionPicker.searchTag' : 'database.optionPicker.searchOption',
        )}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (filtered[0] && (exact || !q)) toggle(filtered[0].id);
            else if (q) create();
          }
        }}
      />
      <div className="option-list">
        {filtered.map((o) => (
          <button key={o.id} className="menu-item" onClick={() => toggle(o.id)}>
            <Tag option={o} />
            <span className="spacer" />
            {selected.has(o.id) && <Check size={14} />}
          </button>
        ))}
        {q && !exact && (
          <button className="menu-item" onClick={create}>
            <Plus size={14} /> {t('database.optionPicker.create')}{' '}
            <span className="tag" data-color="gray">
              {query.trim()}
            </span>
          </button>
        )}
        {!filtered.length && !q && (
          <p className="faint option-empty">{t('database.optionPicker.none')}</p>
        )}
      </div>
      {selected.size > 0 && (
        <button
          className="btn small ghost option-clear"
          onClick={() => onChange(multi ? [] : null)}
        >
          {t('database.optionPicker.clearAll')}
        </button>
      )}
    </Popover>
  );
}
