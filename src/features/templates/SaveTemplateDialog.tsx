import { useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { saveUserTemplate } from './userTemplates';

/** Enregistre une page comme modèle personnel (dans les réglages locaux). */
export function SaveTemplateDialog({ pageId }: { pageId: string }) {
  const setDialog = useUiStore((s) => s.setDialog);
  const [page, setPage] = useState<Page | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    void backend.getPage(pageId).then((p) => {
      setPage(p);
      setName(p.title || 'Mon modèle');
    });
  }, [pageId]);

  const close = () => setDialog(null);
  const save = async () => {
    if (!page) return;
    await saveUserTemplate({
      name: name.trim() || 'Mon modèle',
      description,
      icon: page.icon,
      kind: page.kind,
      content: page.content,
    });
    toast('Modèle enregistré dans « Mes modèles »', 'success');
    close();
  };

  return (
    <Modal open onClose={close} title="Enregistrer comme modèle">
      <div className="modal-body">
        <label className="field">
          <span>Nom du modèle</span>
          <input
            className="input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
          />
        </label>
        <label className="field">
          <span>Description (facultative)</span>
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button className="btn" onClick={close}>
            Annuler
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!page}>
            Enregistrer
          </button>
        </div>
      </div>
    </Modal>
  );
}
