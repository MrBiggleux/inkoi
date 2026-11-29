import { Setting, Switch } from '@/components/ui';
import { useT } from '@/i18n';
import type { Reimport } from '@/lib/notionImport';

/**
 * Ce qu'un import depuis Craft fait des pages déjà importées (export ou API Craft Connect) :
 * rien par défaut, les mettre à jour, ou remplacer aussi celles modifiées dans Inkoi. La règle
 * elle-même est dans le cœur (`inkoi_core::import::reimport`) ; dans tous les cas la version
 * d'avant est gardée.
 *
 * Astuce React : composant « contrôlé », comme un `[(ngModel)]` Angular. Il n'a pas d'état à lui,
 * le parent lui donne la valeur et reçoit chaque changement.
 */
export function ReimportOptions({
  value,
  onChange,
  disabled,
}: {
  value: Reimport | undefined;
  onChange: (value: Reimport | undefined) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div className="reimport-options">
      <Setting
        title={t('settings.imports.reimportUpdate')}
        desc={t('settings.imports.reimportUpdateHint')}
      >
        <Switch
          on={value !== undefined}
          disabled={disabled}
          label={t('settings.imports.reimportUpdate')}
          onChange={(on) => onChange(on ? 'update' : undefined)}
        />
      </Setting>
      {value !== undefined && (
        <Setting
          title={t('settings.imports.reimportReplace')}
          desc={t('settings.imports.reimportReplaceHint')}
        >
          <Switch
            on={value === 'replace'}
            disabled={disabled}
            label={t('settings.imports.reimportReplace')}
            onChange={(on) => onChange(on ? 'replace' : 'update')}
          />
        </Setting>
      )}
    </div>
  );
}
