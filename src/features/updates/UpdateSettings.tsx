import { CircleArrowUp, LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { Setting, Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
import { useUpdates } from '@/store/updates';

/** Réglages › Général › Mises à jour (#72) : version installée, recherche, préversions. */
export function UpdateSettings() {
  const t = useT();
  const auto = useUpdates((s) => s.auto);
  const prerelease = useUpdates((s) => s.prerelease);
  const checking = useUpdates((s) => s.checking);
  const checked = useUpdates((s) => s.checked);
  const info = useUpdates((s) => s.info);
  const skipped = useUpdates((s) => s.skipped);
  const error = useUpdates((s) => s.error);
  const { check, set } = useUpdates.getState();
  // Réglages relus si la fenêtre s'ouvre avant la première recherche automatique.
  useEffect(() => {
    void useUpdates.getState().load();
  }, []);

  return (
    <>
      <h3>{t('updates.title')}</h3>
      <Setting
        title={t('updates.settings.current', { version: __APP_VERSION__ })}
        desc={
          error != null
            ? describeError(error)
            : info
              ? t('updates.settings.available', { version: info.version })
              : checked
                ? t('updates.settings.upToDate')
                : ''
        }
      >
        <div className="update-actions">
          {info && (
            <button
              type="button"
              className="btn primary"
              onClick={() => useUpdates.getState().showDialog(true)}
            >
              <CircleArrowUp size={14} aria-hidden /> {t('updates.settings.show')}
            </button>
          )}
          <button type="button" className="btn" disabled={checking} onClick={() => void check()}>
            {checking ? (
              <LoaderCircle size={14} className="spin" aria-hidden />
            ) : (
              <RefreshCw size={14} aria-hidden />
            )}
            {t(checking ? 'updates.settings.checking' : 'updates.settings.check')}
          </button>
        </div>
      </Setting>
      <Setting title={t('updates.settings.auto')} desc={t('updates.settings.autoDesc')}>
        <Switch on={auto} onChange={(on) => set({ auto: on })} label={t('updates.settings.auto')} />
      </Setting>
      <Setting title={t('updates.settings.prerelease')} desc={t('updates.settings.prereleaseDesc')}>
        <Switch
          on={prerelease}
          onChange={(on) => {
            set({ prerelease: on });
            void check();
          }}
          label={t('updates.settings.prerelease')}
        />
      </Setting>
      {skipped && (
        <Setting title={t('updates.settings.skipped', { version: skipped })}>
          <button type="button" className="btn" onClick={() => set({ skipped: null })}>
            {t('updates.settings.unskip')}
          </button>
        </Setting>
      )}
    </>
  );
}
