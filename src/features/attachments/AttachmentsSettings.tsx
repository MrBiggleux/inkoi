import { Paperclip } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useT } from '@/i18n';

// Astuce React : `lazy` ne charge la vue (liste virtualisée, détail) qu'au premier clic.
const AttachmentsDialog = lazy(() => import('./AttachmentsDialog'));

/**
 * Carte « Pièces jointes » de Réglages › Données (M2.2). Rien n'est lu avant le clic : la vue
 * lit toute la base pour dire ce qui cite chaque fichier.
 */
export function AttachmentsSettings() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="card data-attachments">
      <div className="data-legacy-head">
        <Paperclip size={16} aria-hidden />
        <strong>{t('settings.data.attachments.title')}</strong>
      </div>
      <p className="muted">{t('settings.data.attachments.hint')}</p>
      <div>
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          {t('settings.data.attachments.open')}
        </button>
      </div>
      {open && (
        <Suspense fallback={null}>
          <AttachmentsDialog onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
