import { useT } from '@/i18n';
import { comboKeys, comboOf, SHORTCUT_GROUPS, SHORTCUTS, type ShortcutName } from '@/lib/shortcuts';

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

/**
 * Tous les raccourcis, par groupe (#73) : réglages › Général, et l'aide (#74). La liste vient de
 * `SHORTCUT_GROUPS` ; un test vérifie qu'aucun raccourci n'y manque.
 */
export function ShortcutList() {
  const t = useT();
  return (
    <div className="shortcut-list">
      {SHORTCUT_GROUPS.map((group) => (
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
