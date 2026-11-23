import { Pencil, Trash2 } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { EmptyState } from '@/components/Illustration';
import { PageIcon } from '@/components/PageIcon';
import { describeError, useLocale, useT } from '@/i18n';
import { isMac } from '@/lib/platform';
import type { PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useInScope } from '@/store/spaces';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { cleanTag, pagesWithTags, tagColor, tagCounts, tagKey, type TagCount } from './model';
import { useTagUi } from './store';
import './tags.css';

/**
 * Panneau Étiquettes : les étiquettes de l'espace affiché avec leur nombre de pages. En choisir
 * une (ou plusieurs : les pages qui les portent toutes) liste ses pages ; une étiquette seule se
 * renomme ou se retire de toutes ses pages, en une transaction du cœur.
 */
export function TagsPanel() {
  const t = useT();
  const locale = useLocale();
  const metas = useLibrary((s) => s.metas);
  const pages = useWorkspace((s) => s.pages);
  const inScope = useInScope();
  const selected = useTagUi((s) => s.selected);
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);

  // Pages connues de l'arbre (pas la corbeille), dans l'espace affiché.
  const byId = useMemo(() => {
    const map = new Map<string, PageSummary>();
    for (const page of pages) if (inScope(page.spaceId)) map.set(page.id, page);
    return map;
  }, [pages, inScope]);
  const visible = useMemo(() => (id: string) => byId.has(id), [byId]);
  const counts = useMemo(() => tagCounts(metas, visible, locale), [metas, visible, locale]);
  // Une étiquette choisie qui n'existe plus (renommée ailleurs, synchronisée) est oubliée.
  const chosen = selected.filter((tag) => counts.some((c) => tagKey(c.tag) === tagKey(tag)));
  const shown = useMemo(() => {
    const key = tagKey(filter);
    return key ? counts.filter((c) => tagKey(c.tag).includes(key)) : counts;
  }, [counts, filter]);
  const tagged = useMemo(
    () =>
      pagesWithTags(metas, chosen, visible)
        .map((id) => byId.get(id)!)
        .sort((a, b) => a.title.localeCompare(b.title, locale, { sensitivity: 'base' })),
    [metas, chosen, visible, byId, locale],
  );

  if (!counts.length) return <EmptyState kind="folder" compact title={t('tags.panel.empty')} />;

  const toggle = (tag: string, add: boolean) => {
    const on = chosen.some((c) => tagKey(c) === tagKey(tag));
    const next = add
      ? on
        ? chosen.filter((c) => tagKey(c) !== tagKey(tag))
        : [...chosen, tag]
      : on && chosen.length === 1
        ? []
        : [tag];
    useTagUi.getState().select(next);
  };

  const remove = async (tag: string) => {
    const count = counts.find((c) => tagKey(c.tag) === tagKey(tag))?.count ?? 0;
    const ok = await askConfirm({
      title: t('tags.panel.deleteTitle', { tag }),
      message: t('tags.panel.deleteMessage', { pages: t('common.pages', { count }) }),
      confirmLabel: t('tags.panel.delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await useLibrary.getState().renameTag(tag, null);
      useTagUi.getState().select([]);
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  return (
    <div className="side-panel tags-panel">
      <input
        className="input tags-filter"
        type="search"
        value={filter}
        placeholder={t('tags.panel.filter')}
        aria-label={t('tags.panel.filter')}
        onChange={(e) => setFilter(e.target.value)}
      />
      <p className="hint">{t('tags.panel.hint', { mod: isMac ? '⌘' : t('common.keys.ctrl') })}</p>
      <ul className="tags-list" aria-label={t('tags.panel.title')}>
        {shown.map((entry) => (
          <TagRow
            key={entry.tag}
            entry={entry}
            on={chosen.some((c) => tagKey(c) === tagKey(entry.tag))}
            onToggle={toggle}
          />
        ))}
      </ul>
      {chosen.length > 0 && (
        <section
          className="tags-pages"
          aria-label={t('tags.panel.pagesOf', { tags: chosen.join(', ') })}
        >
          <header className="tags-pages-head">
            <strong>{t('tags.panel.pagesOf', { tags: chosen.join(' + ') })}</strong>
            {chosen.length === 1 && (
              <span className="tags-pages-actions">
                <button
                  type="button"
                  className="icon-btn"
                  title={t('tags.panel.rename')}
                  aria-label={t('tags.panel.rename')}
                  onClick={() => setRenaming(chosen[0])}
                >
                  <Pencil size={14} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={t('tags.panel.delete')}
                  aria-label={t('tags.panel.delete')}
                  onClick={() => void remove(chosen[0])}
                >
                  <Trash2 size={14} aria-hidden />
                </button>
              </span>
            )}
          </header>
          {tagged.length ? (
            <ul className="tags-page-list">
              {tagged.map((page) => (
                <li key={page.id}>
                  <button
                    type="button"
                    className="tags-page"
                    onClick={() => useWorkspace.getState().open(page.id)}
                  >
                    <PageIcon kind={page.kind} icon={page.icon} size={15} />
                    <span className="tags-page-title">{page.title || t('common.untitled')}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">{t('tags.panel.noPages')}</p>
          )}
        </section>
      )}
      {renaming && (
        <RenameDialog
          tag={renaming}
          known={counts}
          onClose={() => setRenaming(null)}
          onDone={(to) => useTagUi.getState().select([to])}
        />
      )}
    </div>
  );
}

/** Une étiquette du panneau : clic pour la choisir seule, Ctrl / ⌘ + clic pour l'ajouter. */
const TagRow = memo(function TagRow({
  entry,
  on,
  onToggle,
}: {
  entry: TagCount;
  on: boolean;
  onToggle: (tag: string, add: boolean) => void;
}) {
  const t = useT();
  return (
    <li>
      <button
        type="button"
        className={`tags-row${on ? ' on' : ''}`}
        aria-pressed={on}
        onClick={(e) => onToggle(entry.tag, e.ctrlKey || e.metaKey || e.shiftKey)}
      >
        <span className="tag" data-color={tagColor(entry.tag)}>
          {entry.tag}
        </span>
        <span className="tags-count" aria-label={t('common.pages', { count: entry.count })}>
          {entry.count}
        </span>
      </button>
    </li>
  );
});

/** Renommer une étiquette sur toutes ses pages ; vers une étiquette existante, les fusionne. */
function RenameDialog({
  tag,
  known,
  onClose,
  onDone,
}: {
  tag: string;
  known: readonly TagCount[];
  onClose: () => void;
  onDone: (to: string) => void;
}) {
  const t = useT();
  const [value, setValue] = useState(tag);
  const [busy, setBusy] = useState(false);
  const to = cleanTag(value);
  const merge =
    !!to && tagKey(to) !== tagKey(tag) && known.some((k) => tagKey(k.tag) === tagKey(to));
  const submit = async () => {
    if (!to || to === tag) return onClose();
    setBusy(true);
    try {
      const count = await useLibrary.getState().renameTag(tag, to);
      toast(t('tags.panel.renamed', { pages: t('common.pages', { count }) }), 'success');
      onDone(to);
      onClose();
    } catch (e) {
      toast(describeError(e), 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('tags.panel.renameTitle', { tag })}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button type="submit" form="tag-rename" className="btn primary" disabled={busy || !to}>
            {merge ? t('tags.panel.merge') : t('tags.panel.rename')}
          </button>
        </>
      }
    >
      <form
        id="tag-rename"
        className="tag-rename"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t('tags.panel.newName')}</span>
          <input
            className="input"
            value={value}
            maxLength={60}
            autoFocus
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        {merge && <p className="hint">{t('tags.panel.mergeHint', { tag: to })}</p>}
      </form>
    </Modal>
  );
}
