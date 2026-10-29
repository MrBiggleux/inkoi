// Fenêtre des confirmations demandées par `askConfirm` (confirm.ts).
import { answer, useConfirmations } from './confirm';
import { Modal } from './Modal';

/** Fenêtre des confirmations, à monter une fois (coque de l'application). */
export function ConfirmHost() {
  const open = useConfirmations((s) => s.pending !== null);
  const pending = useConfirmations((s) => s.shown);
  return (
    <Modal
      open={open}
      onClose={() => answer(false)}
      title={pending?.title ?? ''}
      className="confirm"
      closeLabel={pending?.cancelLabel ?? 'Annuler'}
      footer={
        <>
          <button type="button" className="btn" onClick={() => answer(false)}>
            {pending?.cancelLabel ?? 'Annuler'}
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
