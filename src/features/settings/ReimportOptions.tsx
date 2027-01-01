import { Setting, Switch } from '@/components/ui';
import { useT } from '@/i18n';
import type { Reimport } from '@/lib/notionImport';
import { CRAFT_TEXTS, type ReimportTexts } from './reimportTexts';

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
  texts = CRAFT_TEXTS,
}: {
  value: Reimport | undefined;
  onChange: (value: Reimport | undefined) => void;
  disabled?: boolean;
  /** Textes des deux réglages : ceux de Craft par défaut, ceux des carnets pour Goodnotes. */
  texts?: ReimportTexts;
}) {
  const t = useT();
  return (
    <div className="reimport-options">
      <Setting title={t(texts.update)} desc={t(texts.updateHint)}>
        <Switch
          on={value !== undefined}
          disabled={disabled}
          label={t(texts.update)}
          onChange={(on) => onChange(on ? 'update' : undefined)}
        />
      </Setting>
      {value !== undefined && (
        <Setting title={t(texts.replace)} desc={t(texts.replaceHint)}>
          <Switch
            on={value === 'replace'}
            disabled={disabled}
            label={t(texts.replace)}
            onChange={(on) => onChange(on ? 'replace' : 'update')}
          />
        </Setting>
      )}
    </div>
  );
}
