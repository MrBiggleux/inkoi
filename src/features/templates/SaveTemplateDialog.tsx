import { useEffect, useState } from 'react';
import { getFullPage } from '@/features/export/fullPage';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { saveUserTemplate } from './userTemplates';

/** Enregistre une page comme modèle personnel (dans les réglages locaux). */
export function SaveTemplateDialog({ pageId }: { pageId: string }) {
  const t = useT();
  const setDialog = useUiStore((s) => s.setDialog);
  const [page, setPage] = useState<Page | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [awaiting, setAwaiting] = useState(false);

  useEffect(() => {
    // Page complète : un modèle tiré d'un carnet garde toutes ses pages (#2).
    void getFullPage(pageId).then((p) => {
      setPage(p);
      setName(p.title || t('templates.save.defaultName'));
    });
  }, [pageId, t]);
  // Page reçue d'un autre appareil avant son journal (#646) : ce qui n'est pas encore arrivé ici
  // ne sera pas dans le modèle. Dit avant d'enregistrer, comme le fait l'export d'un tableau.
  useEffect(() => {
    let live = true;
    void backend
      .awaitsJournal(pageId)
      .then((waits) => live && setAwaiting(waits))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pageId]);

  const close = () => setDialog(null);
  const save = async () => {
    if (!page) return;
    await saveUserTemplate({
      name: name.trim() || t('templates.save.defaultName'),
      description,
      icon: page.icon,
      kind: page.kind,
      content: page.content,
    });
    toast(t('templates.save.saved'), 'success');
    close();
  };

  return (
    <Modal open onClose={close} title={t('templates.save.title')}>
      <div className="modal-body">
        {awaiting && (
          <p className="page-notice" role="note">
            {t('templates.save.awaiting')}
          </p>
        )}
        <label className="field">
          <span>{t('templates.save.name')}</span>
          <input
            className="input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
          />
        </label>
        <label className="field">
          <span>{t('templates.save.description')}</span>
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button className="btn" onClick={close}>
            {t('templates.save.cancel')}
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!page}>
            {t('templates.save.submit')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
