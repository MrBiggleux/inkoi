import { Check, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Popover } from '@/components/Popover';
import { useT } from '@/i18n';
import { toggleIn } from './issuesModel';
import { foldedIncludes, foldQuery } from '@/lib/fold';

export interface NameOption {
  name: string;
  /** Couleur de l'étiquette chez GitHub (hexadécimal sans `#`) : une donnée du service. */
  color?: string;
  hint?: string | null;
}

/**
 * Choix de plusieurs noms (étiquettes, personnes) dans une liste avec recherche. Le choix est
 * rendu à la fermeture seulement, et seulement s'il a changé : une seule modification part vers
 * GitHub, quel que soit le nombre de cases cochées.
 *
 * Astuce React : `useRef` garde la sélection de départ sans redessiner ; `useState` porte celle
 * en cours, que la liste affiche.
 */
export function NamePicker({
  anchor,
  options,
  value,
  label,
  onClose,
}: {
  anchor: HTMLElement;
  options: readonly NameOption[];
  value: readonly string[];
  label: string;
  onClose: (next: string[] | null) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>([...value]);
  const initial = useRef([...value]);
  const shown = useMemo(() => {
    const q = foldQuery(query);
    return options.filter((o) => !q || foldedIncludes(o.name, q)).slice(0, 100);
  }, [options, query]);
  const isChosen = (name: string) => chosen.some((c) => c.toLowerCase() === name.toLowerCase());
  const close = () => {
    const before = [...initial.current].map((v) => v.toLowerCase()).sort();
    const after = [...chosen].map((v) => v.toLowerCase()).sort();
    onClose(before.join('\n') === after.join('\n') ? null : chosen);
  };

  return (
    <Popover anchor={anchor} onClose={close} className="option-picker gh-picker">
      <label className="gh-picker-search">
        <Search size={13} aria-hidden />
        <input
          className="input"
          autoFocus
          placeholder={t('github.issues.pickerSearch')}
          aria-label={label}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && shown[0]) setChosen((c) => toggleIn(c, shown[0].name));
          }}
        />
      </label>
      <div className="option-list" role="listbox" aria-multiselectable aria-label={label}>
        {shown.map((o) => (
          <button
            key={o.name}
            type="button"
            role="option"
            aria-selected={isChosen(o.name)}
            className="menu-item"
            onClick={() => setChosen((c) => toggleIn(c, o.name))}
          >
            {o.color && (
              <span
                className="gh-label-dot"
                style={{ '--label-color': `#${o.color}` } as React.CSSProperties}
                aria-hidden
              />
            )}
            <span className="label">{o.name}</span>
            <span className="spacer" />
            {isChosen(o.name) && <Check size={14} aria-hidden />}
          </button>
        ))}
        {!shown.length && <p className="faint option-empty">{t('github.issues.pickerEmpty')}</p>}
      </div>
    </Popover>
  );
}
