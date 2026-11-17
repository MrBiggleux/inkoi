import { RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { DEFAULT_TRASH_RETENTION_DAYS, TRASH_RETENTION_KEY, type TrashEntry } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { EmptyState } from '@/components/Illustration';

/** Délais proposés, en jours ; 0 : jamais vidée automatiquement. */
const RETENTIONS = ['7', '30', '90', '365', '0'] as const;

/**
 * Corbeille : pages supprimées avec leurs sous-pages, à restaurer ou à supprimer pour de bon.
 * Le cœur les vide après le délai choisi (`trash.retentionDays`).
 */
export function TrashDialog() {
  const t = useT();
  const locale = useLocale();
  const open = useUiStore((s) => s.trashOpen);
  const setOpen = useUiStore((s) => s.setTrashOpen);
  const restore = useWorkspace((s) => s.restore);
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [retention, setRetention] = useState(DEFAULT_TRASH_RETENTION_DAYS);

  const reload = useCallback(async () => {
    setEntries(await backend.listTrash());
  }, []);

  useEffect(() => {
    if (!open) return;
    void backend.listTrash().then(setEntries);
    void backend
      .getSetting<number>(TRASH_RETENTION_KEY)
      .then((days) => setRetention(days ?? DEFAULT_TRASH_RETENTION_DAYS));
  }, [open, reload]);

  // Une action échouée (page revenue entre-temps…) s'affiche, la liste est relue.
  const attempt = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      toast(describeError(error), 'error');
    }
    await reload();
  };

  const title = (entry: TrashEntry) => entry.title || t('trash.untitled');
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

  const restoreEntry = (entry: TrashEntry) =>
    attempt(async () => {
      await restore(entry.pageId);
      toast(t('trash.restored', { title: title(entry) }), 'success');
    });

  const deleteEntry = async (entry: TrashEntry) => {
    const ok = await askConfirm({
      title: t('trash.deleteForeverTitle', { title: title(entry) }),
      message: t('trash.deleteForeverBody'),
      confirmLabel: t('trash.deleteForever'),
      danger: true,
    });
    if (ok) await attempt(() => backend.deleteFromTrash(entry.pageId));
  };

  const emptyAll = async () => {
    const ok = await askConfirm({
      title: t('trash.emptyTitle'),
      message: t('trash.emptyBody'),
      confirmLabel: t('trash.emptyTrash'),
      danger: true,
    });
    if (ok) await attempt(() => backend.emptyTrash());
  };

  const changeRetention = async (value: string) => {
    const days = Number(value);
    setRetention(days);
    await backend.setSetting(TRASH_RETENTION_KEY, days);
    await reload();
  };

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title={t('trash.title')}
      closeLabel={t('common.close')}
      className="trash-dialog"
      width={560}
      footer={
        <div className="trash-footer">
          <label className="trash-retention">
            <span>{t('trash.retention')}</span>
            <Select
              aria-label={t('trash.retention')}
              value={String(retention)}
              options={RETENTIONS.map((days) => ({
                value: days,
                label:
                  days === '0'
                    ? t('trash.retentionNever')
                    : t('trash.retentionDays', { count: Number(days) }),
              }))}
              onChange={(value) => void changeRetention(value)}
            />
          </label>
          <button
            type="button"
            className="btn danger"
            disabled={!entries?.length}
            onClick={() => void emptyAll()}
          >
            {t('trash.emptyTrash')}
          </button>
        </div>
      }
    >
      <div className="modal-body">
        <p className="muted trash-intro">
          {retention > 0 ? t('trash.intro', { count: retention }) : t('trash.introNever')}
        </p>
        {entries && entries.length === 0 && (
          <EmptyState kind="trash" compact title={t('trash.empty')} />
        )}
        {!!entries?.length && (
          <ul className="trash-list">
            {entries.map((entry) => (
              <li key={entry.pageId} className="trash-item">
                <PageIcon kind={entry.kind} icon={entry.icon} size={18} />
                <div className="trash-item-text">
                  <span className="trash-item-title">{title(entry)}</span>
                  <span className="faint">
                    {t('trash.deletedAt', { date: date.format(new Date(entry.deletedAt)) })}
                    {entry.pages > 1 && ` · ${t('common.pages', { count: entry.pages })}`}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void restoreEntry(entry)}
                  aria-label={t('trash.restoreNamed', { title: title(entry) })}
                >
                  <RotateCcw size={14} aria-hidden /> {t('trash.restore')}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={t('trash.deleteForever')}
                  aria-label={t('trash.deleteForeverNamed', { title: title(entry) })}
                  onClick={() => void deleteEntry(entry)}
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
