import { Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { kindInfo } from '@/components/kinds';
import { PageIcon } from '@/components/PageIcon';
import { useLocale, useT } from '@/i18n';
import { hasView, PAGE_KINDS } from '@/lib/pageKinds';
import type { PageKind } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useSmartFolderPages, useSmartFolders } from '@/store/smartFolders';
import { allTags, SMART_PERIODS, type SmartFolder, type SmartPeriod } from './model';
import './smartFolders.css';

const EMPTY: Omit<SmartFolder, 'id'> = { name: '', tags: [], kinds: [], updated: 'any', text: '' };

/**
 * Création et modification d'un dossier intelligent (#99) : nom, texte, types, étiquettes et
 * date de modification. Le nombre de pages trouvées se met à jour pendant la saisie.
 */
export function SmartFolderDialog() {
  const t = useT();
  const editing = useSmartFolders((s) => s.editing);
  const close = () => useSmartFolders.getState().edit(null);
  return (
    <Modal
      open={editing !== null}
      onClose={close}
      title={editing === 'new' ? t('smartFolders.dialogNew') : t('smartFolders.dialogEdit')}
      width={520}
    >
      {editing !== null && (
        <Editor
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? null : editing}
          onDone={close}
        />
      )}
    </Modal>
  );
}

function Editor({ initial, onDone }: { initial: SmartFolder | null; onDone: () => void }) {
  const t = useT();
  const locale = useLocale();
  const metas = useLibrary((s) => s.metas);
  const loaded = useLibrary((s) => s.loaded);
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);
  const [draft, setDraft] = useState<Omit<SmartFolder, 'id'>>(initial ?? EMPTY);
  const preview = useSmartFolderPages({ ...draft, id: initial?.id ?? 'brouillon' });
  const tags = allTags(metas, locale);
  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    const id = useSmartFolders.getState().save({ ...draft, id: initial?.id });
    useLibrary.getState().setSmartFolder(id);
    onDone();
  };
  const remove = async () => {
    if (!initial) return;
    const ok = await askConfirm({
      title: t('smartFolders.deleteConfirm.title', { name: initial.name }),
      message: t('smartFolders.deleteConfirm.message'),
      confirmLabel: t('smartFolders.delete'),
      danger: true,
    });
    if (!ok) return;
    useSmartFolders.getState().remove(initial.id);
    onDone();
  };

  return (
    <form className="smart-editor" onSubmit={submit}>
      <label className="field">
        <span>{t('smartFolders.name')}</span>
        <input
          className="input"
          autoFocus
          required
          maxLength={80}
          value={draft.name}
          placeholder={t('smartFolders.namePlaceholder')}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="field">
        <span>{t('smartFolders.text')}</span>
        <input
          className="input"
          type="search"
          value={draft.text}
          placeholder={t('smartFolders.textPlaceholder')}
          onChange={(e) => setDraft({ ...draft, text: e.target.value })}
        />
      </label>
      <fieldset className="field">
        <legend>{t('smartFolders.kinds')}</legend>
        <div className="smart-chips" role="group" aria-label={t('smartFolders.kinds')}>
          {/* Un type sans vue dans cette version (`hasView`) ne se propose pas. */}
          {PAGE_KINDS.filter(hasView).map((kind: PageKind) => (
            <button
              key={kind}
              type="button"
              className={`chip${draft.kinds.includes(kind) ? ' on' : ''}`}
              aria-pressed={draft.kinds.includes(kind)}
              onClick={() => setDraft({ ...draft, kinds: toggle(draft.kinds, kind) })}
            >
              <PageIcon kind={kind} size={13} /> {kindInfo(kind).label}
            </button>
          ))}
        </div>
        <p className="hint">{t('smartFolders.kindsHint')}</p>
      </fieldset>
      <fieldset className="field">
        <legend>{t('smartFolders.tags')}</legend>
        {tags.length === 0 ? (
          <p className="hint">{t('smartFolders.noTags')}</p>
        ) : (
          <>
            <div className="smart-chips" role="group" aria-label={t('smartFolders.tags')}>
              {tags.map((tag) => {
                const on = draft.tags.some((x) => x.toLowerCase() === tag.toLowerCase());
                return (
                  <button
                    key={tag}
                    type="button"
                    className={`chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        tags: on
                          ? draft.tags.filter((x) => x.toLowerCase() !== tag.toLowerCase())
                          : [...draft.tags, tag],
                      })
                    }
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
            <p className="hint">{t('smartFolders.tagsHint')}</p>
          </>
        )}
      </fieldset>
      <label className="field">
        <span>{t('smartFolders.updated')}</span>
        <Select<SmartPeriod>
          aria-label={t('smartFolders.updated')}
          value={draft.updated}
          options={SMART_PERIODS.map((p) => ({ value: p, label: t(`smartFolders.periods.${p}`) }))}
          onChange={(updated) => setDraft({ ...draft, updated })}
        />
      </label>
      <p className="smart-preview" aria-live="polite">
        {preview === null
          ? t('smartFolders.searching')
          : t('smartFolders.count', { count: preview.length })}
      </p>
      <div className="smart-actions">
        {initial && (
          <button type="button" className="btn ghost danger" onClick={() => void remove()}>
            <Trash2 size={14} aria-hidden /> {t('smartFolders.delete')}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onDone}>
          {t('smartFolders.cancel')}
        </button>
        <button type="submit" className="btn primary" disabled={!draft.name.trim()}>
          {t('smartFolders.save')}
        </button>
      </div>
    </form>
  );
}
