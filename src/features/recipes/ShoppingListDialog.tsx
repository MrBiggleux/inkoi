import { Minus, Plus, ShoppingCart } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { hasRecipe, readRecipe, type RecipeDoc } from './cooking';
import { useKitchen } from './kitchen';
import {
  AISLES,
  aisleOf,
  appendBlocks,
  buildShoppingList,
  byAisle,
  isAisle,
  shoppingBlocks,
  shoppingLine,
  type Aisle,
  type AisleMap,
} from './shopping';
import './cooking.css';

/**
 * Liste de courses d'un livre de recettes (D7.6) : choix des recettes et de leurs personnes,
 * ingrédients additionnés et classés par rayon, puis une page de cases à cocher (nouvelle, ou à
 * la fin d'une page existante). Tout reste dans Inkoi : aucun service extérieur.
 */

/** Rayons retenus par ingrédient : commodité de ce poste, jamais synchronisée. */
const AISLES_KEY = 'notylus.recipes.aisles';

function readAisles(): AisleMap {
  try {
    const raw = JSON.parse(localStorage.getItem(AISLES_KEY) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => isAisle(v))) as AisleMap;
  } catch {
    return {};
  }
}

function writeAisles(aisles: AisleMap) {
  try {
    localStorage.setItem(AISLES_KEY, JSON.stringify(aisles));
  } catch {
    // Stockage indisponible : rayons gardés le temps de la fenêtre.
  }
}

const NEW_PAGE = '';

export function ShoppingListDialog() {
  const t = useT();
  const locale = useLocale();
  const shopping = useKitchen((s) => s.shopping);
  const close = useKitchen((s) => s.closeShopping);
  const pages = useWorkspace((s) => s.pages);
  const [recipes, setRecipes] = useState<Record<string, RecipeDoc> | null>(null);
  const [chosen, setChosen] = useState<Record<string, number | null>>({});
  const [aisles, setAisles] = useState<AisleMap>(readAisles);
  const [target, setTarget] = useState(NEW_PAGE);
  const [busy, setBusy] = useState(false);

  // Contenus des fiches lus une fois, en un appel (`getRowContents`).
  useEffect(() => {
    if (!shopping) return;
    let alive = true;
    void backend
      .getRowContents(shopping.pageId)
      .then((contents) => {
        if (!alive) return;
        const read: Record<string, RecipeDoc> = {};
        for (const { id } of shopping.recipes) read[id] = readRecipe(contents[id]);
        setRecipes(read);
        setChosen(
          Object.fromEntries(
            shopping.selected.filter((id) => read[id]).map((id) => [id, read[id].servings]),
          ),
        );
      })
      .catch((e) => alive && toast(describeError(e), 'error'));
    return () => {
      alive = false;
    };
  }, [shopping]);

  const available = useMemo(
    () => (shopping?.recipes ?? []).filter((r) => recipes?.[r.id] && hasRecipe(recipes[r.id])),
    [shopping, recipes],
  );
  const list = useMemo(
    () =>
      buildShoppingList(
        available
          .filter((r) => r.id in chosen)
          .map((r) => ({ title: r.title, recipe: recipes![r.id], people: chosen[r.id] })),
      ),
    [available, chosen, recipes],
  );
  const groups = byAisle(list, aisles);
  const aisleName = (aisle: Aisle) => t(`recipes.shopping.aisles.${aisle}`);
  const aisleOptions = AISLES.map((a) => ({ value: a, label: aisleName(a) }));
  const targets = [
    { value: NEW_PAGE, label: t('recipes.shopping.newPage') },
    ...pages
      .filter((p) => p.kind === 'document')
      .map((p) => ({ value: p.id, label: p.title || t('common.untitled') })),
  ];

  const toggle = (id: string) =>
    setChosen((c) => {
      const next = { ...c };
      if (id in next) delete next[id];
      else next[id] = recipes?.[id]?.servings ?? null;
      return next;
    });

  const setAisle = (name: string, aisle: Aisle) => {
    const next = { ...aisles, [name]: aisle };
    setAisles(next);
    writeAisles(next);
  };

  const send = async () => {
    if (!list.length || busy) return;
    setBusy(true);
    try {
      const blocks = shoppingBlocks(list, aisles, locale, aisleName);
      const workspace = useWorkspace.getState();
      if (target === NEW_PAGE) {
        const date = new Date().toLocaleDateString(locale, { day: 'numeric', month: 'long' });
        await workspace.create('document', null, {
          title: t('recipes.shopping.pageTitle', { date }),
          icon: '🛒',
          content: { type: 'doc', content: blocks },
        });
      } else {
        const page = await backend.getPage(target);
        await workspace.updateContent(target, appendBlocks(page.content, blocks));
        workspace.open(target);
      }
      toast(t('recipes.shopping.done', { count: list.length }), 'success');
      close();
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!shopping}
      onClose={close}
      className="shopping"
      width={760}
      resizable="shopping-list"
      title={t('recipes.shopping.title')}
      closeLabel={t('common.close')}
      footer={
        <>
          <label className="shopping-target">
            <span>{t('recipes.shopping.target')}</span>
            <Select
              value={target}
              options={targets}
              onChange={setTarget}
              aria-label={t('recipes.shopping.target')}
            />
          </label>
          <button className="btn" onClick={close}>
            {t('common.kit.cancel')}
          </button>
          <button
            className="btn primary"
            disabled={!list.length || busy}
            onClick={() => void send()}
          >
            <ShoppingCart size={15} aria-hidden /> {t('recipes.shopping.send')}
          </button>
        </>
      }
    >
      <div className="shopping-body">
        <section aria-labelledby="shopping-recipes">
          <h3 id="shopping-recipes">{t('recipes.shopping.recipes')}</h3>
          {!recipes ? (
            <div className="loading-bar" />
          ) : available.length === 0 ? (
            <p className="hint">{t('recipes.shopping.noRecipe')}</p>
          ) : (
            <ul className="shopping-recipes">
              {available.map((r) => {
                const recipe = recipes[r.id];
                const on = r.id in chosen;
                const people = chosen[r.id] ?? recipe.servings;
                return (
                  <li key={r.id} className={on ? 'on' : ''}>
                    <label>
                      <input type="checkbox" checked={on} onChange={() => toggle(r.id)} />
                      <span>{r.title || t('common.untitled')}</span>
                    </label>
                    {on && recipe.servings && people ? (
                      <span
                        className="shopping-people"
                        role="group"
                        aria-label={t('editor.recipe.servings')}
                      >
                        <button
                          className="icon-btn"
                          aria-label={t('editor.recipe.fewer')}
                          disabled={people <= 1}
                          onClick={() => setChosen((c) => ({ ...c, [r.id]: people - 1 }))}
                        >
                          <Minus size={14} aria-hidden />
                        </button>
                        <span aria-live="polite">
                          {t('editor.recipe.forPeople', { count: people })}
                        </span>
                        <button
                          className="icon-btn"
                          aria-label={t('editor.recipe.more')}
                          onClick={() => setChosen((c) => ({ ...c, [r.id]: people + 1 }))}
                        >
                          <Plus size={14} aria-hidden />
                        </button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section aria-labelledby="shopping-list">
          <h3 id="shopping-list">{t('recipes.shopping.list', { count: list.length })}</h3>
          {list.length === 0 ? (
            <p className="hint">{t('recipes.shopping.empty')}</p>
          ) : (
            groups.map(({ aisle, items }) => (
              <div key={aisle} className="shopping-aisle">
                <h4>{aisleName(aisle)}</h4>
                <ul>
                  {items.map((entry) => (
                    <li key={entry.key}>
                      <span title={entry.recipes.join(' · ')}>{shoppingLine(entry, locale)}</span>
                      <Select
                        value={aisleOf(entry, aisles)}
                        options={aisleOptions}
                        onChange={(a) => setAisle(entry.name, a)}
                        aria-label={t('recipes.shopping.aisleOf', {
                          item: shoppingLine(entry, locale),
                        })}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      </div>
    </Modal>
  );
}
