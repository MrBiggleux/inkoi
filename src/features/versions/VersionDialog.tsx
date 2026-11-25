import { useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useVersions } from '@/store/versions';
import { settleWrites } from '@/store/workspace';

/**
 * « Enregistrer une version… » (sans `versionId`) ou « Nommer » une version existante (V1.3).
 * Un nom vide enregistre une version sans nom, ou retire celui de la version.
 */
export function VersionDialog({
  pageId,
  versionId,
  label,
}: {
  pageId: string;
  versionId?: string;
  label?: string | null;
}) {
  const t = useT();
  const [name, setName] = useState(label ?? '');
  const [busy, setBusy] = useState(false);
  const close = () => useUiStore.getState().setDialog(null);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const value = name.trim() || null;
      if (versionId) {
        await backend.labelVersion(versionId, value);
        toast(t('versions.dialog.named'), 'success');
      } else {
        // Ce qui est encore à l'écran part d'abord dans la base : la version garde la page entière.
        flushPendingSaves();
        await settleWrites();
        await backend.createVersion(pageId, { origin: 'manual', label: value });
        toast(t('versions.dialog.saved'), 'success');
      }
      useVersions.getState().changed();
      close();
    } catch (error) {
      toast(describeError(error), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={close}
      title={versionId ? t('versions.dialog.nameTitle') : t('versions.dialog.saveTitle')}
    >
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t('versions.dialog.name')}</span>
          <input
            className="input"
            autoFocus
            maxLength={120}
            value={name}
            placeholder={t('versions.dialog.placeholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <p className="faint">{t('versions.dialog.hint')}</p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={close}>
            {t('versions.dialog.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {t('versions.dialog.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
