import { Globe, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Setting, Switch } from '@/components/ui';
import { useDatabase } from '@/features/database/context';
import { addRow } from '@/features/database/ops';
import { describeError, t as translate, useT, type MessageKey } from '@/i18n';
import { fr } from '@/i18n/locales/fr';
import { backend } from '@/lib/backend';
import { RECIPES_WEB_IMPORT_KEY, type WebRecipe } from '@/lib/recipes';
import { toast } from '@/store/toasts';
import { recipeCells, recipeContent, type PropertyNames, type RecipeRow } from './webRecipe';
import './cooking.css';

/**
 * Import d'une recette depuis une page web (D7.7) : l'adresse est lue par le cœur, seulement à la
 * demande et si l'utilisateur l'a permis (réglage désactivé par défaut) ; un aperçu montre ce qui
 * a été lu et ce qui manque, puis la recette devient une fiche du livre ouvert (photo en
 * couverture, lien vers la source dans la fiche).
 */

/** Noms des propriétés du livre : ceux du modèle, dans la langue de l'interface et en français. */
function propertyNames(): PropertyNames {
  const both = (key: 'servings' | 'prep' | 'cook' | 'category') => [
    translate(`samples.recipes.props.${key}`),
    fr.samples.recipes.props[key],
  ];
  return {
    servings: both('servings'),
    prep: both('prep'),
    cook: both('cook'),
    category: both('category'),
  };
}

const MISSING: Record<string, MessageKey> = {
  title: 'recipes.web.fields.title',
  photo: 'recipes.web.fields.photo',
  servings: 'recipes.web.fields.servings',
  times: 'recipes.web.fields.times',
  ingredients: 'recipes.web.fields.ingredients',
  steps: 'recipes.web.fields.steps',
  category: 'recipes.web.fields.category',
};

/** Lignes des informations qui n'ont pas trouvé de propriété dans le livre. */
const leftoverLines = (row: RecipeRow['leftover'], yieldText: string | null) => [
  ...(row.servings ? [translate('recipes.web.notes.servings', { count: row.servings })] : []),
  ...(row.prep ? [translate('recipes.web.notes.prep', { minutes: row.prep })] : []),
  ...(row.cook ? [translate('recipes.web.notes.cook', { minutes: row.cook })] : []),
  ...(row.total ? [translate('recipes.web.notes.total', { minutes: row.total })] : []),
  ...(row.category ? [translate('recipes.web.notes.category', { category: row.category })] : []),
  ...(yieldText ? [translate('recipes.web.notes.yield', { text: yieldText })] : []),
];

export function WebRecipeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { db, change, stageContent, openRow } = useDatabase();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [url, setUrl] = useState('');
  const [recipe, setRecipe] = useState<WebRecipe | null>(null);
  const [keepPhoto, setKeepPhoto] = useState(true);
  const [busy, setBusy] = useState<'read' | 'add' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void backend
      .getSetting<{ enabled?: boolean }>(RECIPES_WEB_IMPORT_KEY)
      .then((v) => alive && setEnabled(v?.enabled === true))
      .catch(() => alive && setEnabled(false));
    return () => {
      alive = false;
    };
  }, [open]);

  const allow = async (on: boolean) => {
    setEnabled(on);
    await backend.setSetting(RECIPES_WEB_IMPORT_KEY, { enabled: on });
  };

  const read = async (event: FormEvent) => {
    event.preventDefault();
    if (!url.trim() || busy) return;
    setBusy('read');
    setError(null);
    setRecipe(null);
    try {
      setRecipe(await backend.recipesFetch(url.trim()));
      setKeepPhoto(true);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const add = async () => {
    if (!recipe || busy) return;
    setBusy('add');
    try {
      let cover: string | null = null;
      if (recipe.image && keepPhoto) {
        try {
          cover = await backend.recipesSavePhoto(recipe.image);
        } catch (e) {
          // Sans photo, la recette s'ajoute quand même ; l'échec est dit.
          toast(t('recipes.web.photoFailed', { error: describeError(e) }), 'error');
        }
      }
      const row = recipeCells(db, recipe, propertyNames());
      const content = recipeContent(recipe, row, {
        ingredients: t('samples.recipes.sections.ingredients'),
        steps: t('samples.recipes.sections.steps'),
        notes: t('samples.recipes.sections.notes'),
        source: t('recipes.web.source'),
        leftover: leftoverLines,
      });
      let id = '';
      change((d) => {
        const [next, created] = addRow(d, row.cells);
        id = created.id;
        return cover
          ? { ...next, rows: next.rows.map((r) => (r.id === id ? { ...r, cover } : r)) }
          : next;
      });
      stageContent(id, content);
      toast(t('recipes.web.added', { title: recipe.title || t('database.untitled') }), 'success');
      onClose();
      openRow(id);
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const times = recipe
    ? [
        recipe.prepMinutes && t('recipes.web.notes.prep', { minutes: recipe.prepMinutes }),
        recipe.cookMinutes && t('recipes.web.notes.cook', { minutes: recipe.cookMinutes }),
        recipe.totalMinutes && t('recipes.web.notes.total', { minutes: recipe.totalMinutes }),
      ].filter(Boolean)
    : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      className="web-recipe"
      width={720}
      title={t('recipes.web.title')}
      closeLabel={t('common.close')}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button
            className="btn primary"
            disabled={!recipe || busy !== null}
            onClick={() => void add()}
          >
            {t('recipes.web.add')}
          </button>
        </>
      }
    >
      <div className="web-recipe-body">
        <div className="web-recipe-privacy">
          <ShieldCheck size={16} aria-hidden />
          <p>{t('recipes.web.privacy')}</p>
        </div>
        <Setting title={t('recipes.web.allow')} desc={t('recipes.web.allowHint')}>
          <Switch
            on={enabled === true}
            disabled={enabled === null}
            onChange={(on) => void allow(on)}
            label={t('recipes.web.allow')}
          />
        </Setting>
        <form className="web-recipe-form" onSubmit={(e) => void read(e)}>
          <label className="field">
            <span>{t('recipes.web.address')}</span>
            <input
              className="input"
              type="url"
              inputMode="url"
              placeholder="https://…"
              value={url}
              disabled={!enabled}
              data-autofocus
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <button type="submit" className="btn" disabled={!enabled || !url.trim() || busy !== null}>
            <Globe size={15} aria-hidden />
            {busy === 'read' ? t('recipes.web.reading') : t('recipes.web.read')}
          </button>
        </form>
        {error && (
          <p className="web-recipe-error" role="alert">
            {error}
          </p>
        )}
        {recipe && (
          <section className="web-recipe-preview" aria-label={t('recipes.web.preview')}>
            {recipe.image && (
              <figure>
                <img src={recipe.image} alt="" referrerPolicy="no-referrer" />
                <label>
                  <input
                    type="checkbox"
                    checked={keepPhoto}
                    onChange={(e) => setKeepPhoto(e.target.checked)}
                  />
                  {t('recipes.web.keepPhoto')}
                </label>
              </figure>
            )}
            <h3>{recipe.title || t('database.untitled')}</h3>
            <p className="hint">
              {[
                recipe.servings && t('editor.recipe.forPeople', { count: recipe.servings }),
                ...times,
                recipe.category,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {recipe.description && <p className="web-recipe-description">{recipe.description}</p>}
            {recipe.missing.length > 0 && (
              <div className="web-recipe-missing" role="note">
                <TriangleAlert size={15} aria-hidden />
                <p>
                  {t('recipes.web.missing', {
                    fields: recipe.missing.map((m) => (MISSING[m] ? t(MISSING[m]) : m)).join(', '),
                  })}
                </p>
              </div>
            )}
            <div className="web-recipe-columns">
              <div>
                <h4>{t('samples.recipes.sections.ingredients')}</h4>
                <ul>
                  {recipe.ingredients.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h4>{t('samples.recipes.sections.steps')}</h4>
                <ol>
                  {recipe.steps.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ol>
              </div>
            </div>
            <p className="hint web-recipe-source">
              {t('recipes.web.source')} {recipe.url}
            </p>
          </section>
        )}
      </div>
    </Modal>
  );
}
