import { LayoutTemplate, Search, Sparkles, Trash2, User } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { KIND_INFO } from '@/components/kinds';
import { useT } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CATEGORIES, TEMPLATES, type TemplateCategory } from './catalog';
import { instantiate } from './instantiate';
import { TemplatePreview } from './TemplatePreview';
import { deleteUserTemplate, listUserTemplates, type UserTemplate } from './userTemplates';
import './templates.css';

type Filter = 'all' | TemplateCategory | 'mine';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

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

  useEffect(() => void listUserTemplates().then(setMine), []);

  // Le modèle est créé dans le dossier ouvert, sinon à la racine.
  const current = pages.find((p) => p.id === currentId);
  const target = current?.kind === 'folder' ? current : null;
  const close = () => setTemplatesOpen(false);

  // Recalculé à chaque rendu (une vingtaine de modèles) : les noms sont lus dans la langue
  // courante, et `useT` redessine le composant quand elle change. Astuce React : un `useMemo`
  // ne verrait pas ce changement, ses dépendances ne mentionnant pas la langue.
  const q = normalize(query.trim());
  // Aperçus (#117) : chaque modèle construit une fois à l'ouverture, et de nouveau si la langue
  // change (titres traduits). Astuce React : la langue est passée au calcul pour figurer dans les
  // dépendances du `useMemo` ; sans elle, le cache garderait les titres de l'ancienne langue.
  const language = useLanguageStore((s) => s.language);
  const previews = useMemo(() => buildPreviews(language), [language]);
  const visible = TEMPLATES.filter(
    (t) =>
      (filter === 'all' || filter === t.category) &&
      (!q || normalize(`${t.name} ${t.description} ${t.features.join(' ')}`).includes(q)),
  );

  const visibleMine = mine.filter(
    (t) => !query || normalize(`${t.name} ${t.description}`).includes(normalize(query)),
  );

  const use = async (build: () => Parameters<typeof instantiate>[0], name: string) => {
    close();
    await instantiate(build(), target?.id ?? null);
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
                  onClick={() => void use(t.build, t.name)}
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
                        .filter((f) => !normalize(KIND_INFO[t.kind].label).includes(normalize(f)))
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
                  onClick={() =>
                    void use(
                      () => ({
                        kind: t.kind,
                        title: t.name,
                        icon: t.icon ?? undefined,
                        content: t.content,
                      }),
                      t.name,
                    )
                  }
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
                        onClick={async (e) => {
                          e.stopPropagation();
                          await deleteUserTemplate(t.id);
                          setMine(await listUserTemplates());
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
