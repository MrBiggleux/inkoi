import { Package } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { exportPack, packCollections } from './packActions';
// La liste à cases est celle de l'aperçu d'un import (`ImageLibrary.tsx`).
import '@/features/decor/decor.css';

type Collections = Awaited<ReturnType<typeof packCollections>>;

/**
 * Choix des collections d'images qu'un pack emporte (#663). Une collection importée d'un zip ou
 * d'un lot de fichiers est décochée d'office : elle est souvent sous licence personnelle. Sans
 * collection dans la bibliothèque, l'export se fait sans cette fenêtre (`ThemeEditor`).
 */
function PackExportDialog({
  collections,
  onClose,
}: {
  collections: Collections;
  onClose: () => void;
}) {
  const t = useT();
  const [checked, setChecked] = useState(
    () => new Set(collections.filter((c) => c.included).map((c) => c.name)),
  );
  const toggle = (name: string) =>
    setChecked((before) => {
      const next = new Set(before);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const confirm = () => {
    onClose();
    void exportPack([...checked]);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('appearance.packs.exportDialog.title')}
      width={480}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('appearance.packs.exportDialog.cancel')}
          </button>
          <button type="button" className="btn primary" data-autofocus onClick={confirm}>
            {t('appearance.packs.exportDialog.confirm')}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <p className="hint">{t('appearance.packs.exportDialog.hint')}</p>
        <ul
          className="decor-import-groups"
          aria-label={t('appearance.packs.exportDialog.collections')}
        >
          {collections.map((collection) => (
            <li key={collection.name}>
              <label className="decor-import-group">
                <input
                  type="checkbox"
                  checked={checked.has(collection.name)}
                  onChange={() => toggle(collection.name)}
                />
                <span className="decor-import-folder">
                  {t('appearance.packs.exportDialog.collection', {
                    name: collection.name,
                    count: collection.count,
                  })}
                </span>
                {collection.fromFiles && (
                  <span className="decor-import-detail">
                    {t('appearance.packs.exportDialog.fromFiles')}
                  </span>
                )}
              </label>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

/**
 * Bouton « Exporter un pack » : exporte aussitôt une bibliothèque sans collection, sinon demande
 * lesquelles joindre. Astuce React : la fenêtre n'est montée que le temps du choix, son état
 * (les cases) repart donc de zéro à chaque ouverture, sans effet de remise à zéro.
 */
export function PackExportButton() {
  const t = useT();
  const [collections, setCollections] = useState<Collections | null>(null);
  const start = async () => {
    const found = await packCollections().catch((): Collections => []);
    if (found.length) setCollections(found);
    else void exportPack();
  };
  return (
    <>
      <button type="button" className="btn small" onClick={() => void start()}>
        <Package size={13} /> {t('appearance.packs.export')}
      </button>
      {collections && (
        <PackExportDialog collections={collections} onClose={() => setCollections(null)} />
      )}
    </>
  );
}
