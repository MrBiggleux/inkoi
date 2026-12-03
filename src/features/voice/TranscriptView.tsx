import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, Copy, PencilLine, ScrollText, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useEditable } from '@/features/editor/useEditable';
import { useT } from '@/i18n';
import { formatTimestamp, segmentAt, type TranscriptSegment } from '@/lib/transcribe';
import { useAiEnabled } from '@/store/ai';
import { FormatTranscriptDialog } from './FormatTranscriptDialog';
import { segmentsOf } from './segments';
import { TranscriptEdit, type TranscriptEditHandle } from './TranscriptEdit';
import './voice.css';

/** Lecteur du son transcrit, dans la même page. */
function playerOf(root: HTMLElement, attachmentId: string | null): HTMLAudioElement | null {
  if (!attachmentId) return null;
  const block = [...root.querySelectorAll<HTMLElement>('[data-attachment-id]')].find(
    (el) => el.dataset.attachmentId === attachmentId,
  );
  return block?.querySelector('audio') ?? null;
}

/**
 * Transcription d'une note vocale (#322) : une phrase horodatée par ligne. Un clic (ou Entrée)
 * sur une phrase lit le son à cet endroit ; la phrase en cours de lecture est surlignée.
 * « Corriger » rend le texte des phrases modifiable (`TranscriptEdit`).
 */
export function TranscriptView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const t = useT();
  const segments = useMemo(() => segmentsOf(node.attrs.segments), [node.attrs.segments]);
  const attachmentId = typeof node.attrs.attachmentId === 'string' ? node.attrs.attachmentId : null;
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const [active, setActive] = useState(-1);
  const [copied, setCopied] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const correct = useRef<HTMLButtonElement>(null);
  const copier = useRef<HTMLButtonElement>(null);
  const edit = useRef<TranscriptEditHandle>(null);
  const editable = useEditable(editor);
  const aiEnabled = useAiEnabled();

  // Suit la lecture du son pour surligner la phrase en cours.
  useEffect(() => {
    const audio = playerOf(editor.view.dom, attachmentId);
    if (!audio) return;
    const update = () => setActive(segmentAt(segments, audio.currentTime * 1000));
    audio.addEventListener('timeupdate', update);
    return () => audio.removeEventListener('timeupdate', update);
  }, [editor, attachmentId, segments]);

  const play = (segment: TranscriptSegment) => {
    const audio = playerOf(editor.view.dom, attachmentId);
    if (!audio) return;
    audio.currentTime = segment.start / 1000;
    void audio.play().catch(() => undefined);
  };

  const copy = async () => {
    await navigator.clipboard.writeText(segments.map((s) => s.text).join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  // Le focus est donné au bouton : WebKit ne le donne pas à un bouton cliqué.
  const start = () => {
    setCorrecting(true);
    correct.current?.focus();
  };
  /**
   * Termine la correction ; en lecture seule, ce qui n'a pas pu être écrit la garde ouverte. Le
   * bouton « Corriger » disparaît alors avec elle : le focus va à son voisin.
   */
  const finish = () => {
    if (!edit.current?.finish()) return;
    setCorrecting(false);
    (editable ? correct : copier).current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Échap ferme la correction où que soit le focus dans le bloc (docs/UI.md §4), pas depuis une
    // fenêtre ouverte par lui.
    if (event.key !== 'Escape' || !correcting) return;
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  };

  const languageName = ['fr', 'en', 'sr'].includes(language)
    ? t(`voice.transcribe.languages.${language as 'fr' | 'en' | 'sr'}`)
    : language;
  return (
    <NodeViewWrapper className="transcript-block" data-drag-handle onKeyDown={onKeyDown}>
      <div className="transcript-head" contentEditable={false}>
        <ScrollText size={15} aria-hidden />
        <strong>{t('voice.transcript.title')}</strong>
        {languageName && <span className="muted">{languageName}</span>}
        <div className="transcript-actions">
          {aiEnabled && editable && !correcting && (
            <button type="button" className="code-copy" onClick={() => setFormatting(true)}>
              <Sparkles size={13} aria-hidden /> {t('voice.format.action')}
            </button>
          )}
          {/* Son nom dit ce qu'il fait maintenant : pas d'`aria-pressed` en plus, qui le contredirait. */}
          {(editable || correcting) && (
            <button
              ref={correct}
              type="button"
              className="code-copy"
              onClick={() => (correcting ? finish() : start())}
            >
              {correcting ? <Check size={13} aria-hidden /> : <PencilLine size={13} aria-hidden />}{' '}
              {t(correcting ? 'voice.transcript.corrected' : 'voice.transcript.correct')}
            </button>
          )}
          <button ref={copier} type="button" className="code-copy" onClick={() => void copy()}>
            {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{' '}
            {copied ? t('voice.transcript.copied') : t('voice.transcript.copy')}
          </button>
        </div>
      </div>
      {correcting ? (
        <TranscriptEdit
          ref={edit}
          node={node}
          editor={editor}
          getPos={getPos}
          updateAttributes={updateAttributes}
          segments={segments}
          active={active}
          editable={editable}
          language={language}
          onPlay={play}
        />
      ) : (
        <ol className="transcript-lines" contentEditable={false}>
          {segments.map((segment, i) => (
            <li key={`${segment.start}-${i}`}>
              <button
                type="button"
                className={i === active ? 'active' : undefined}
                aria-current={i === active || undefined}
                title={t('voice.transcript.playFrom', { time: formatTimestamp(segment.start) })}
                onClick={() => play(segment)}
              >
                <time>{formatTimestamp(segment.start)}</time>
                <span>{segment.text}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {/* Hors de la page : la fenêtre garde la typographie de l'application. */}
      {formatting &&
        createPortal(
          <FormatTranscriptDialog
            editor={editor}
            getPos={getPos}
            segments={segments}
            onClose={() => setFormatting(false)}
          />,
          document.body,
        )}
    </NodeViewWrapper>
  );
}
