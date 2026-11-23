import { useT } from '@/i18n';
import {
  comboKeys,
  comboOf,
  matchesQuery,
  SHORTCUT_GROUPS,
  SHORTCUTS,
  type ShortcutName,
} from '@/lib/shortcuts';

/**
 * Touches d'un raccourci nommé (`lib/shortcuts.ts`), une `<kbd>` par touche, puis sa variante
 * inverse éventuelle (« Alt+↑ / Alt+↓ »). Repris de Gitsune (`ShortcutKeys`).
 */
export function ShortcutKeys({ name }: { name: ShortcutName }) {
  const t = useT();
  const def = SHORTCUTS[name];
  const combos = [comboOf(name), ...(def.also ? [def.also] : [])];
  return (
    <span className="shortcut-keys">
      {combos.map((combo, i) => (
        <span key={i} className="shortcut-combo">
          {i > 0 && <span className="faint">/</span>}
          {comboKeys(combo, t).map((key, j) => (
            <kbd key={j} className="kbd">
              {key}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

/** Touches affichées d'un raccourci (et de sa variante), pour le filtre. */
function keysOf(name: ShortcutName, t: ReturnType<typeof useT>): string[] {
  const def = SHORTCUTS[name];
  return [comboOf(name), ...(def.also ? [def.also] : [])].flatMap((combo) => comboKeys(combo, t));
}

/**
 * Tous les raccourcis, par groupe (#73) : réglages › Raccourcis clavier, avec un filtre (`query`),
 * et l'aide (#74). La liste vient de `SHORTCUT_GROUPS` ; un test vérifie qu'aucun n'y manque.
 */
export function ShortcutList({ query = '' }: { query?: string }) {
  const t = useT();
  const groups = SHORTCUT_GROUPS.map((group) => ({
    ...group,
    names: group.names.filter((name) =>
      matchesQuery(query, t(`shortcuts.names.${name}`), keysOf(name, t)),
    ),
  })).filter((group) => group.names.length > 0);
  if (!groups.length) return <p className="hint">{t('shortcuts.noMatch')}</p>;
  return (
    <div className="shortcut-list">
      {groups.map((group) => (
        <section key={group.id} aria-labelledby={`shortcuts-${group.id}`}>
          <h4 id={`shortcuts-${group.id}`}>{t(`shortcuts.groups.${group.id}`)}</h4>
          <dl>
            {group.names.map((name) => (
              <div key={name} className="shortcut-row">
                <dt>{t(`shortcuts.names.${name}`)}</dt>
                <dd>
                  <ShortcutKeys name={name} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
