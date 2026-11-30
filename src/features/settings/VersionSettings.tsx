import { History } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { useLighten } from '@/features/lighten/lighten';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { VersionPolicy, VersionsUsage } from '@/lib/types';
import { toast } from '@/store/toasts';

/** Réglage de conservation des versions (V1.2), lu et écrit par le cœur. */
const POLICY_KEY = 'versions.retention';
/** Durées proposées (jours ; 0 : toujours) et budgets (Mo). */
const HORIZONS = [90, 365, 0];
const BUDGETS = [250, 500, 1024, 2048, 5120];

/**
 * Historique des versions dans Réglages › Données : durée de conservation des versions
 * automatiques, budget de place, place prise, et le signalement quand le budget a été atteint.
 */
export function VersionSettings() {
  const t = useT();
  const locale = useLocale();
  const [usage, setUsage] = useState<VersionsUsage | null>(null);

  // « Alléger les pages » garde une version de chaque page et peut en retirer pour tenir le
  // budget : la place prise est relue à la fin de chaque passage.
  const lightened = useLighten((s) => s.report);
  useEffect(() => {
    void backend.versionsUsage().then(setUsage, () => setUsage(null));
  }, [lightened]);

  const save = async (patch: Partial<VersionPolicy>) => {
    if (!usage) return;
    const policy = { ...usage.policy, ...patch };
    setUsage({ ...usage, policy });
    try {
      await backend.setSetting(POLICY_KEY, policy);
    } catch (error) {
      toast(describeError(error), 'error');
    }
  };

  if (!usage) return null;
  const size = (bytes: number) =>
    new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: bytes >= 1e9 ? 'gigabyte' : 'megabyte',
      maximumFractionDigits: 1,
    }).format(bytes >= 1e9 ? bytes / 1e9 : bytes / 1e6);
  const budget = (mb: number) => size(mb * 1e6);
  const reached = usage.budgetReachedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
        new Date(usage.budgetReachedAt),
      )
    : null;

  return (
    <div className="card data-versions">
      <div className="data-legacy-head">
        <History size={16} aria-hidden />
        <strong>{t('settings.data.versions.title')}</strong>
      </div>
      <p className="muted">{t('settings.data.versions.hint')}</p>
      <div className="data-versions-fields">
        <label className="field">
          <span>{t('settings.data.versions.horizon')}</span>
          <Select
            aria-label={t('settings.data.versions.horizon')}
            value={String(usage.policy.horizonDays)}
            options={HORIZONS.map((days) => ({
              value: String(days),
              label:
                days === 0
                  ? t('settings.data.versions.forever')
                  : days === 365
                    ? t('settings.data.versions.oneYear')
                    : t('settings.data.versions.months', { count: Math.round(days / 30) }),
            }))}
            onChange={(value) => void save({ horizonDays: Number(value) })}
          />
        </label>
        <label className="field">
          <span>{t('settings.data.versions.budget')}</span>
          <Select
            aria-label={t('settings.data.versions.budget')}
            value={String(usage.policy.budgetMb)}
            options={BUDGETS.map((mb) => ({ value: String(mb), label: budget(mb) }))}
            onChange={(value) => void save({ budgetMb: Number(value) })}
          />
        </label>
      </div>
      <p className="hint">
        {t('settings.data.versions.usage', {
          size: size(usage.bytes),
          budget: budget(usage.policy.budgetMb),
          count: usage.versions,
        })}
      </p>
      {reached && (
        <p className="hint data-versions-reached" role="status">
          {t('settings.data.versions.reached', { date: reached })}
        </p>
      )}
    </div>
  );
}
