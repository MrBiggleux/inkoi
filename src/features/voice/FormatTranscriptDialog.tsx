import type { Editor, JSONContent } from '@tiptap/core';
import { Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { AiProviderMark } from '@/features/ai/AiProviderMark';
import { describeError, useT } from '@/i18n';
import { cleanAnswer, providerName, startCompletion, type AiRun } from '@/lib/ai';
import { isEngineError } from '@/lib/backend/errors';
import type { TranscriptSegment } from '@/lib/transcribe';
import { useAi } from '@/store/ai';
import { toast } from '@/store/toasts';
import { datesToMentions, formatRequest, transcriptChunks } from './formatTranscript';
import './voice.css';

type Mode = 'insert' | 'replace';

/** Date du jour sur l'appareil (`AAAA-MM-JJ`), pour résoudre « lundi », « demain »… */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * « Mettre en forme » une transcription (#322) : seul son texte part, au fournisseur affiché ici
 * avant l'envoi. Le résultat (titre, résumé, sections, tâches, dates en mentions) s'insère sous
 * la transcription ou la remplace, en un seul pas d'historique.
 */
export function FormatTranscriptDialog({
  editor,
  getPos,
  segments,
  onClose,
}: {
  editor: Editor;
  getPos: () => number | undefined;
  segments: TranscriptSegment[];
  onClose: () => void;
}) {
  const t = useT();
  const provider = useAi((s) => s.config?.provider);
  const [mode, setMode] = useState<Mode>('insert');
  const [part, setPart] = useState<number | null>(null);
  const run = useRef<AiRun | null>(null);
  const cancelled = useRef(false);
  const chunks = transcriptChunks(segments);

  const start = async () => {
    cancelled.current = false;
    const blocks: JSONContent[] = [];
    try {
      for (let i = 0; i < chunks.length; i++) {
        setPart(i);
        run.current = startCompletion(
          formatRequest(chunks[i], i, chunks.length, today()),
          () => {},
        );
        const answer = await run.current.done;
        if (cancelled.current || answer.cancelled) return;
        const markdown = cleanAnswer(answer.text);
        const parsed = markdown && editor.markdown ? editor.markdown.parse(markdown).content : null;
        if (!parsed?.length) throw new Error(t('voice.format.unreadable'));
        blocks.push(...parsed);
      }
      const at = getPos();
      if (typeof at !== 'number') return;
      const node = editor.state.doc.nodeAt(at);
      const range =
        mode === 'replace' && node
          ? { from: at, to: at + node.nodeSize }
          : { from: at + (node?.nodeSize ?? 0), to: at + (node?.nodeSize ?? 0) };
      // Une seule commande : un seul « Annuler » rend la page d'avant.
      editor.chain().focus().insertContentAt(range, datesToMentions(blocks)).run();
      toast(t('voice.format.done'), 'success');
      onClose();
    } catch (error) {
      if (!(isEngineError(error) && error.code === 'cancelled'))
        toast(describeError(error), 'error');
    } finally {
      run.current = null;
      setPart(null);
    }
  };

  const cancel = () => {
    if (!run.current) return onClose();
    cancelled.current = true;
    run.current.cancel();
  };

  const busy = part !== null;
  const name = provider ? providerName(provider, t) : '';
  return (
    <Modal
      open
      onClose={busy ? cancel : onClose}
      title={t('voice.format.title')}
      closeLabel={t('common.close')}
      className="transcribe-dialog"
      footer={
        busy ? (
          <button className="btn" onClick={cancel}>
            {t('voice.format.cancel')}
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button className="btn primary" disabled={!provider} onClick={() => void start()}>
              <Sparkles size={14} aria-hidden /> {t('voice.format.run')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        {provider && (
          <p className="format-provider">
            <AiProviderMark provider={provider} size={16} />
            <span>{t('voice.format.sent', { provider: name, count: chunks.length })}</span>
          </p>
        )}
        <p className="hint">{t('voice.format.hint')}</p>
        <fieldset className="format-modes" disabled={busy}>
          <legend>{t('voice.format.mode')}</legend>
          {(['insert', 'replace'] as const).map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="format-mode"
                checked={mode === value}
                onChange={() => setMode(value)}
              />
              <span>
                <strong>{t(`voice.format.modes.${value}`)}</strong>
                <span className="hint">{t(`voice.format.modes.${value}Hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {busy && (
          <div className="transcribe-progress" role="status" aria-live="polite">
            <span>
              {chunks.length > 1
                ? t('voice.format.part', { part: part + 1, count: chunks.length })
                : t('voice.format.running')}
            </span>
            <progress max={chunks.length} value={part} />
          </div>
        )}
      </div>
    </Modal>
  );
}
