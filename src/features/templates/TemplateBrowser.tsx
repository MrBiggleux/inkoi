import { LayoutTemplate, Search, Sparkles, Trash2, User } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { KIND_INFO } from '@/components/kinds';
import { describeError, useT } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CATEGORIES, TEMPLATES, type TemplateCategory } from './catalog';
import { instantiate } from './instantiate';
import { TemplatePreview } from './TemplatePreview';
import { deleteUserTemplate, listUsableTemplates, type UserTemplate } from './userTemplates';
import './templates.css';
import { foldedIncludes, foldQuery, foldText } from '@/lib/fold';

type Filter = 'all' | TemplateCategory | 'mine';

/** Pages des modèles du catalogue, construites dans la langue courante (`language` : clé du cache). */
const buildPreviews = (_language: string) =>
  new Map(TEMPLATES.map((t) => [t.id, t.build()] as const));

export function TemplateBrowser() {
  const tr = useT();
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen);
  const { pages, currentId } = useWorkspace();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [mine, setMine] = useState<UserTemplate[]>([]);

  useEffect(() => void listUsableTemplates().then(setMine), []);

  // Le modèle est créé dans le dossier ouvert, sinon à la racine.
  const current = pages.find((p) => p.id === currentId);
  const target = current?.kind === 'folder' ? current : null;
  const close = () => setTemplatesOpen(false);

  // Recalculé à chaque rendu (une vingtaine de modèles) : les noms sont lus dans la langue
  // courante, et `useT` redessine le composant quand elle change. Astuce React : un `useMemo`
  // ne verrait pas ce changement, ses dépendances ne mentionnant pas la langue.
  const q = foldQuery(query);
  // Aperçus (#117) : chaque modèle construit une fois à l'ouverture, et de nouveau si la langue
  // change (titres traduits). Astuce React : la langue est passée au calcul pour figurer dans les
  // dépendances du `useMemo` ; sans elle, le cache garderait les titres de l'ancienne langue.
  const language = useLanguageStore((s) => s.language);
  const previews = useMemo(() => buildPreviews(language), [language]);
  // Le type de la page se cherche aussi (« tableau blanc », « tabla ») : c'est la pastille de la
  // carte, et le seul mot qui réunisse les modèles d'un même type.
  const visible = TEMPLATES.filter(
    (t) =>
      (filter === 'all' || filter === t.category) &&
      (!q ||
        foldedIncludes(
          `${t.name} ${t.description} ${t.features.join(' ')} ${KIND_INFO[t.kind].label}`,
          q,
        )),
  );

  const visibleMine = mine.filter(
    (t) => !q || foldedIncludes(`${t.name} ${t.description} ${KIND_INFO[t.kind].label}`, q),
  );
  const createFromMine = (t: UserTemplate) =>
    void create(
      () => ({ kind: t.kind, title: t.name, icon: t.icon ?? undefined, content: t.content }),
      t.name,
    );

  const create = async (build: () => Parameters<typeof instantiate>[0], name: string) => {
    close();
    // Refusée (tableau hors des bornes, disque plein…) : dite. Un tableau blanc dont l'écriture
    // est refusée reste ouvert, vide (`instantiate`) : le message dit pourquoi. Astuce React : une
    // promesse lancée par un gestionnaire (`void create(…)`) n'est attrapée par aucune
    // `ErrorBoundary` ; sans ce `catch`, l'échec ne se verrait que dans la console.
    try {
      await instantiate(build(), target?.id ?? null);
    } catch (error) {
      return toast(describeError(error), 'error');
    }
    toast(
      target
        ? tr('templates.createdIn', { name, folder: target.title })
        : tr('templates.created', { name }),
      'success',
    );
  };

  return (
    <Modal
      open
      onClose={close}
      title={
        <>
          <LayoutTemplate size={17} /> {tr('templates.title')}
        </>
      }
      className="templates-modal"
    >
      <div className="templates-layout">
        <nav className="templates-nav">
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
            <Sparkles size={14} /> {tr('templates.all')}
          </button>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              className={filter === c.id ? 'active' : ''}
              onClick={() => setFilter(c.id)}
            >
              {tr(`templates.categories.${c.id}`)}
              <span className="faint">{TEMPLATES.filter((t) => t.category === c.id).length}</span>
            </button>
          ))}
          <button className={filter === 'mine' ? 'active' : ''} onClick={() => setFilter('mine')}>
            <User size={14} /> {tr('templates.mine')}
            <span className="faint">{mine.length}</span>
          </button>
        </nav>
        <div className="templates-main">
          <div className="search">
            <Search size={14} />
            <input
              className="input"
              autoFocus
              placeholder={tr('templates.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {target && (
            <p className="faint templates-target">
              {tr('templates.target', { folder: target.title })}
            </p>
          )}
          <div className="templates-grid">
            {filter !== 'mine' &&
              visible.map((t, index) => (
                <motion.button
                  key={t.id}
                  className="tpl-card"
                  onClick={() => void create(t.build, t.name)}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.02 }}
                >
                  <TemplatePreview page={previews.get(t.id) ?? t.build()} />
                  <div className="tpl-body">
                    <strong>
                      <span>{t.icon}</span> {t.name}
                    </strong>
                    <p>{t.description}</p>
                    <div className="tpl-chips">
                      <span className={`kind-pill kind-${t.kind}`}>
                        <span className="kind-pill-label">{KIND_INFO[t.kind].label}</span>
                      </span>
                      {t.features
                        .filter((f) => !foldedIncludes(KIND_INFO[t.kind].label, foldText(f)))
                        .map((f) => (
                          <span key={f} className="tpl-chip">
                            {f}
                          </span>
                        ))}
                    </div>
                  </div>
                </motion.button>
              ))}
            {(filter === 'mine' || filter === 'all') &&
              visibleMine.map((t) => (
                <div
                  key={t.id}
                  className="tpl-card mine"
                  role="button"
                  tabIndex={0}
                  onClick={() => createFromMine(t)}
                  // Une carte s'ouvre aussi au clavier (docs/UI.md § 4). Elle porte un bouton
                  // (supprimer) : seules les touches frappées sur la carte même la concernent.
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' '))
                      return;
                    e.preventDefault();
                    createFromMine(t);
                  }}
                >
                  <TemplatePreview
                    page={{ kind: t.kind, title: t.name, icon: t.icon, content: t.content }}
                  />
                  <div className="tpl-body">
                    <strong>
                      <span>{t.icon}</span> {t.name}
                    </strong>
                    <p>{t.description || tr('templates.personal')}</p>
                    <div className="tpl-chips">
                      <span className={`kind-pill kind-${t.kind}`}>
                        <span className="kind-pill-label">{KIND_INFO[t.kind].label}</span>
                      </span>
                      <span className="spacer" />
                      <button
                        className="icon-btn small"
                        title={tr('templates.deleteMine')}
                        aria-label={tr('templates.deleteMine')}
                        onClick={async (e) => {
                          e.stopPropagation();
                          await deleteUserTemplate(t.id);
                          setMine(await listUsableTemplates());
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
          </div>
          {filter === 'mine' && !mine.length && (
            <p className="muted templates-empty">{tr('templates.emptyMine')}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
