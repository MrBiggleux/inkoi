import { Search } from 'lucide-react';
import { useState } from 'react';
import { ShortcutList } from '@/components/ShortcutList';
import { useT } from '@/i18n';

/**
 * Réglages › Raccourcis clavier : la liste complète des raccourcis, par groupe, avec un filtre
 * par action ou par touche (« gras », « ctrl b », « F2 »). Les touches suivent le système : ⌘ et ⌥
 * sur macOS.
 */
export function ShortcutsSettings() {
  const t = useT();
  const [query, setQuery] = useState('');
  return (
    <div className="section shortcuts-settings">
      <h3>{t('shortcuts.title')}</h3>
      <p className="hint">{t('shortcuts.hint')}</p>
      <label className="shortcuts-filter">
        <Search size={14} aria-hidden className="faint" />
        <input
          className="input"
          type="search"
          value={query}
          placeholder={t('shortcuts.filterPlaceholder')}
          aria-label={t('shortcuts.filter')}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <ShortcutList query={query} />
    </div>
  );
}
