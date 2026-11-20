import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, Copy, ScrollText, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { formatTimestamp, segmentAt, type TranscriptSegment } from '@/lib/transcribe';
import { useAiEnabled } from '@/store/ai';
import { FormatTranscriptDialog } from './FormatTranscriptDialog';
import { segmentsOf } from './segments';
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
 */
export function TranscriptView({ node, editor, getPos }: NodeViewProps) {
  const t = useT();
  const segments = segmentsOf(node.attrs.segments);
  const attachmentId = typeof node.attrs.attachmentId === 'string' ? node.attrs.attachmentId : null;
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const [active, setActive] = useState(-1);
  const [copied, setCopied] = useState(false);
  const [formatting, setFormatting] = useState(false);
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

  const languageName = ['fr', 'en', 'sr'].includes(language)
    ? t(`voice.transcribe.languages.${language as 'fr' | 'en' | 'sr'}`)
    : language;
  return (
    <NodeViewWrapper className="transcript-block" data-drag-handle>
      <div className="transcript-head" contentEditable={false}>
        <ScrollText size={15} aria-hidden />
        <strong>{t('voice.transcript.title')}</strong>
        {languageName && <span className="muted">{languageName}</span>}
        {aiEnabled && editor.isEditable && (
          <button type="button" className="code-copy" onClick={() => setFormatting(true)}>
            <Sparkles size={13} aria-hidden /> {t('voice.format.action')}
          </button>
        )}
        <button type="button" className="code-copy" onClick={() => void copy()}>
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{' '}
          {copied ? t('voice.transcript.copied') : t('voice.transcript.copy')}
        </button>
      </div>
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
