import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Combobox } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import {
  applyIndexTerm,
  indexTermsOf,
  removeIndexTerm,
  useIndexTermDialog,
  type IndexTermTarget,
} from './indexTerms';

/**
 * Fenêtre « Terme de l'index » (L1.7) : entrée (le texte marqué si elle reste vide) et
 * sous-entrée. Les entrées déjà employées dans le document sont proposées, pour écrire un même
 * terme de la même façon partout.
 */
export function IndexTermDialog() {
  const target = useIndexTermDialog((s) => s.target);
  if (!target) return null;
  // Astuce React : la clé remet les champs à zéro pour une autre plage.
  return <IndexTermForm key={`${target.from}-${target.to}`} target={target} />;
}

function IndexTermForm({ target }: { target: IndexTermTarget }) {
  const t = useT();
  const [entry, setEntry] = useState(target.entry);
  const [sub, setSub] = useState(target.sub);
  const close = () => useIndexTermDialog.setState({ target: null });
  const known = useMemo(() => {
    const terms = indexTermsOf(target.editor.state.doc);
    return {
      entries: [...new Set(terms.map((o) => o.entry))],
      subs: [...new Set(terms.flatMap((o) => (o.sub ? [o.sub] : [])))],
    };
  }, [target.editor]);
  const save = () => {
    applyIndexTerm(target, entry, sub);
    close();
  };

  return (
    <Modal open onClose={close} title={t('editor.indexTerm.title')} className="index-term-dialog">
      <form
        className="modal-body index-term-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <p className="hint">{t('editor.indexTerm.marked', { text: target.text })}</p>
        <label>
          <span>{t('editor.indexTerm.entry')}</span>
          <Combobox
            className="input"
            value={entry}
            onChange={setEntry}
            suggestions={known.entries}
            placeholder={t('editor.indexTerm.entryPlaceholder', { text: target.text })}
            autoFocus
          />
        </label>
        <label>
          <span>{t('editor.indexTerm.sub')}</span>
          <Combobox
            className="input"
            value={sub}
            onChange={setSub}
            suggestions={known.subs}
            placeholder={t('editor.indexTerm.subPlaceholder')}
          />
        </label>
        <p className="hint">{t('editor.indexTerm.hint')}</p>
        <footer className="modal-footer">
          {target.existing && (
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                removeIndexTerm(target);
                close();
              }}
            >
              {t('editor.indexTerm.remove')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={close}>
            {t('editor.indexTerm.cancel')}
          </button>
          <button type="submit" className="btn primary">
            {t('editor.indexTerm.save')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
