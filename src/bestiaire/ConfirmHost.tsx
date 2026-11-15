// Fenêtre des confirmations demandées par `askConfirm` (confirm.ts).
import { answer, useConfirmations } from './confirm';
import { useKitLabels } from './kitLabels';
import { Modal } from './Modal';

/** Fenêtre des confirmations, à monter une fois (coque de l'application). */
export function ConfirmHost() {
  const open = useConfirmations((s) => s.pending !== null);
  const pending = useConfirmations((s) => s.shown);
  const labels = useKitLabels();
  return (
    <Modal
      open={open}
      onClose={() => answer(false)}
      title={pending?.title ?? ''}
      className="confirm"
      closeLabel={pending?.cancelLabel ?? labels.cancel}
      footer={
        <>
          <button type="button" className="btn" onClick={() => answer(false)}>
            {pending?.cancelLabel ?? labels.cancel}
          </button>
          <button
            type="button"
            className={`btn ${pending?.danger ? 'danger' : 'primary'}`}
            data-autofocus
            onClick={() => answer(true)}
          >
            {pending?.confirmLabel}
          </button>
        </>
      }
    >
      {pending?.message && (
        <div className="modal-body">
          <p className="confirm-message">{pending.message}</p>
        </div>
      )}
    </Modal>
  );
}
