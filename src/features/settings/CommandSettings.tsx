import { useEffect } from 'react';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { SHELLS, useCommandSettings } from '@/features/commands/model';
import { useT } from '@/i18n';
import type { CommandShell } from '@/lib/shell';

/**
 * Blocs de commande (#318) : désactivés par défaut, sur cet appareil seulement (jamais repris
 * d'une archive). Activés, ils ne font toujours rien d'eux-mêmes : chaque commande attend un
 * appui sur son bouton, et une confirmation la première fois.
 */
export function CommandSettings() {
  const t = useT();
  const loaded = useCommandSettings((s) => s.loaded);
  const enabled = useCommandSettings((s) => s.enabled);
  const shell = useCommandSettings((s) => s.shell);
  const approved = useCommandSettings((s) => s.approved.length);
  useEffect(() => {
    if (!loaded) void useCommandSettings.getState().load();
  }, [loaded]);
  return (
    <>
      <h3>{t('settings.commands.title')}</h3>
      <Setting title={t('settings.commands.enabled')} desc={t('settings.commands.enabledHint')}>
        <Switch
          on={enabled}
          label={t('settings.commands.enabled')}
          onChange={(on) => void useCommandSettings.getState().save({ enabled: on })}
        />
      </Setting>
      <label className="field">
        <span>{t('settings.commands.shell')}</span>
        <Select<CommandShell>
          className="setting-select wide"
          value={shell}
          disabled={!enabled}
          aria-label={t('settings.commands.shell')}
          options={SHELLS.map((value) => ({
            value,
            label: value === 'auto' ? t('settings.commands.shellAuto') : value,
          }))}
          onChange={(value) => void useCommandSettings.getState().save({ shell: value })}
        />
      </label>
      <Setting
        title={t('settings.commands.approved', { count: approved })}
        desc={t('settings.commands.approvedHint')}
      >
        <button
          type="button"
          className="btn"
          disabled={approved === 0}
          onClick={() => void useCommandSettings.getState().save({ approved: [] })}
        >
          {t('settings.commands.forget')}
        </button>
      </Setting>
    </>
  );
}
