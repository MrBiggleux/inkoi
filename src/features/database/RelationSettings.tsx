import { Select } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import { useWorkspace } from '@/store/workspace';
import { useDatabase } from './context';
import type { Property, RollupFn } from './model';
import { retargetRelation, updateProperty } from './ops';
import { isSelfRelation, relationTarget, useRelationVersion } from './relations';

/** Types qu'un cumul sait additionner : nombres, formules, cumuls, cases à cocher. */
const NUMERIC = new Set(['number', 'formula', 'rollup', 'checkbox']);
const FUNCTIONS: Exclude<RollupFn, 'count'>[] = ['sum', 'average', 'min', 'max'];
const COUNT = '__count';

/** Réglages d'une relation (#128) : la base liée ; la base elle-même sert aux dépendances. */
export function RelationSettings({ property }: { property: Property }) {
  const t = useT();
  const { pageId, change } = useDatabase();
  // Sélecteur étroit : la liste des bases, recalculée seulement si l'arborescence change.
  const pages = useWorkspace((s) => s.pages);
  const databases = pages.filter((p) => p.kind === 'database' && p.id !== pageId);
  // La base elle-même s'enregistre sans identifiant (valeur vide du choix).
  const current = isSelfRelation(property, pageId) ? '' : (property.relation?.databaseId ?? '');
  return (
    <label className="field padded-field">
      <span>{t('database.relation.target')}</span>
      <Select
        value={current}
        aria-label={t('database.relation.target')}
        onChange={(databaseId) => change((d) => retargetRelation(d, property.id, databaseId))}
        options={[
          { value: '', label: t('database.relation.self') },
          ...databases.map((p) => ({ value: p.id, label: p.title || t('database.untitled') })),
        ]}
      />
      <small className="faint">{t('database.relation.hint')}</small>
    </label>
  );
}

/** Réglages d'un cumul (#128) : relation suivie, propriété cumulée et calcul. */
export function RollupSettings({ property }: { property: Property }) {
  const t = useT();
  const { db, change } = useDatabase();
  useRelationVersion((s) => s.version);
  const relations = db.properties.filter((p) => p.type === 'relation');
  const config = property.rollup;
  const relation = relations.find((p) => p.id === config?.relationId);
  const target = relation && relationTarget(db, relation);
  const numeric = (target?.properties ?? []).filter(
    (p) => NUMERIC.has(p.type) && p.id !== property.id,
  );
  const set = (patch: Partial<NonNullable<Property['rollup']>>) =>
    change((d) =>
      updateProperty(d, property.id, {
        rollup: { relationId: relations[0]?.id ?? '', fn: 'count', ...config, ...patch },
      }),
    );

  if (!relations.length)
    return <p className="faint padded-field">{t('database.rollup.noRelation')}</p>;
  return (
    <div className="padded-field rollup-settings">
      <label className="field">
        <span>{t('database.rollup.relation')}</span>
        <Select
          value={relation?.id ?? ''}
          aria-label={t('database.rollup.relation')}
          placeholder={t('database.rollup.choose')}
          onChange={(relationId) => set({ relationId, propertyId: undefined, fn: 'count' })}
          options={relations.map((p) => ({ value: p.id, label: p.name }))}
        />
      </label>
      <label className="field">
        <span>{t('database.rollup.property')}</span>
        <Select
          value={config?.propertyId ?? COUNT}
          aria-label={t('database.rollup.property')}
          onChange={(value) =>
            value === COUNT
              ? set({ propertyId: undefined, fn: 'count' })
              : set({ propertyId: value, fn: config?.fn === 'count' ? 'sum' : config?.fn })
          }
          options={[
            { value: COUNT, label: t('database.rollup.count') },
            ...numeric.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      </label>
      {config?.propertyId && (
        <label className="field">
          <span>{t('database.rollup.calculate')}</span>
          <Select<Exclude<RollupFn, 'count'>>
            value={config.fn === 'count' ? 'sum' : config.fn}
            aria-label={t('database.rollup.calculate')}
            onChange={(fn) => set({ fn })}
            options={FUNCTIONS.map((fn) => ({ value: fn, label: t(`database.aggregates.${fn}`) }))}
          />
        </label>
      )}
    </div>
  );
}
