import { ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { describeError, useT } from '@/i18n';
import type { AiToolSpec } from '@/lib/ai/tools';
import { backend } from '@/lib/backend';
import { toast } from '@/store/toasts';
import { fromDrafts, toDrafts, toolFields } from './model';
import { ignoreRepeat } from './repeat';
import { ToolFields } from './ToolFields';

/**
 * Accord avant une action de connecteur : tout ce qui va partir est montré, modifiable, et rien ne
 * part sans « Envoyer ». Le focus arrive sur un champ à remplir, sinon sur le formulaire lui-même :
 * jamais sur « Envoyer », qu'un second appui sur Entrée presserait avant que l'on ait lu. Le cœur bloque de son côté une écriture sans `confirmed`.
 */
export function RunToolDialog({
  tool,
  input,
  onClose,
}: {
  tool: AiToolSpec;
  input: Record<string, unknown>;
  onClose: () => void;
}) {
  const t = useT();
  const fields = useMemo(() => toolFields(tool.inputSchema), [tool]);
  const [drafts, setDrafts] = useState(() => toDrafts(fields, input));
  const [first] = useState(() => fromDrafts(fields, drafts).missing[0]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = fromDrafts(fields, drafts);
  const valid = !read.missing.length && !read.invalid.length;

  const send = async () => {
    if (!valid || sending) return;
    setSending(true);
    setError(null);
    try {
      await backend.aiToolRun(tool.name, read.input, 'confirmed');
      toast(t('editor.actionButton.sent', { action: tool.title }), 'success');
      onClose();
    } catch (e) {
      // La fenêtre reste ouverte, avec les saisies : on corrige et on renvoie.
      setError(describeError(e));
      setSending(false);
    }
  };

  // Une demande partie ne se rattrape pas : la fenêtre attend sa réponse.
  const close = () => !sending && onClose();

  return (
    <Modal
      open
      onClose={close}
      title={
        <>
          <ShieldAlert size={17} aria-hidden /> {tool.connectorName} · {tool.title}
        </>
      }
      closeLabel={t('common.close')}
      footer={
        <>
          <button
            type="button"
            className="btn"
            aria-disabled={sending || undefined}
            onClick={close}
          >
            {t('common.kit.cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!valid}
            // Pas `disabled` pendant l'envoi : un bouton éteint perdrait le focus.
            aria-disabled={sending || undefined}
            onKeyDown={ignoreRepeat}
            onClick={() => void send()}
          >
            {t(sending ? 'editor.actionButton.sending' : 'editor.actionButton.send')}
          </button>
        </>
      }
    >
      <form
        className="modal-body action-button-form"
        tabIndex={-1}
        data-autofocus={!first || undefined}
        // Entrée dans un champ n'envoie rien : seul « Envoyer » vaut accord.
        onSubmit={(e) => e.preventDefault()}
      >
        <p className="hint">{t('editor.actionButton.confirm', { service: tool.connectorName })}</p>
        <ToolFields
          fields={fields}
          drafts={drafts}
          invalid={read.invalid}
          focus={first}
          onChange={setDrafts}
        />
        {error && (
          <p className="action-button-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
