import { LayoutTemplate, Search, Sparkles, Trash2, User } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/Modal';
import { KIND_INFO } from '@/components/PageIcon';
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

export function TemplateBrowser() {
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

  const visible = useMemo(() => {
    const q = normalize(query.trim());
    return TEMPLATES.filter(
      (t) =>
        (filter === 'all' || filter === t.category) &&
        (!q || normalize(`${t.name} ${t.description} ${t.features.join(' ')}`).includes(q)),
    );
  }, [filter, query]);

  const visibleMine = mine.filter(
    (t) => !query || normalize(`${t.name} ${t.description}`).includes(normalize(query)),
  );

  const use = async (build: () => Parameters<typeof instantiate>[0], name: string) => {
    close();
    await instantiate(build(), target?.id ?? null);
    toast(`« ${name} » créé${target ? ` dans « ${target.title} »` : ''}`, 'success');
  };

  return (
    <Modal
      open
      onClose={close}
      title={
        <>
          <LayoutTemplate size={17} /> Modèles
        </>
      }
      className="templates-modal"
    >
      <div className="templates-layout">
        <nav className="templates-nav">
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
            <Sparkles size={14} /> Tous
          </button>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              className={filter === c.id ? 'active' : ''}
              onClick={() => setFilter(c.id)}
            >
              {c.label}
              <span className="faint">{TEMPLATES.filter((t) => t.category === c.id).length}</span>
            </button>
          ))}
          <button className={filter === 'mine' ? 'active' : ''} onClick={() => setFilter('mine')}>
            <User size={14} /> Mes modèles
            <span className="faint">{mine.length}</span>
          </button>
        </nav>
        <div className="templates-main">
          <div className="search">
            <Search size={14} />
            <input
              className="input"
              autoFocus
              placeholder="Rechercher un modèle…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {target && (
            <p className="faint templates-target">
              Les pages seront créées dans le dossier « {target.title} ».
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
                  <TemplatePreview
                    kind={t.kind}
                    content={t.kind === 'notebook' ? t.build().content : undefined}
                  />
                  <div className="tpl-body">
                    <strong>
                      <span>{t.icon}</span> {t.name}
                    </strong>
                    <p>{t.description}</p>
                    <div className="tpl-chips">
                      <span className={`kind-pill kind-${t.kind}`}>{KIND_INFO[t.kind].label}</span>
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
                  <TemplatePreview kind={t.kind} content={t.content} />
                  <div className="tpl-body">
                    <strong>
                      <span>{t.icon}</span> {t.name}
                    </strong>
                    <p>{t.description || 'Modèle personnel'}</p>
                    <div className="tpl-chips">
                      <span className={`kind-pill kind-${t.kind}`}>{KIND_INFO[t.kind].label}</span>
                      <span className="spacer" />
                      <button
                        className="icon-btn small"
                        title="Supprimer ce modèle"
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
            <p className="muted templates-empty">
              Aucun modèle personnel. Ouvrez une page, puis « ⋯ › Enregistrer comme modèle » pour la
              réutiliser.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
