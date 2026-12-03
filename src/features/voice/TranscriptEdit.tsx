import type { NodeViewProps } from '@tiptap/react';
import {
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { isFrozen, placeOf } from '@/features/editor/editorFreeze';
import { t as translate, useT } from '@/i18n';
import { usePendingEdit } from '@/lib/hooks';
import { formatTimestamp, type TranscriptSegment } from '@/lib/transcribe';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { segmentsOf } from './segments';
import { applyEdits, phrasesOf, type Removed } from './transcriptEdits';

/**
 * Écriture au plus tard après tant de temps sans frappe. Long : les phrases sont un seul attribut
 * du bloc, réécrit en entier. Quitter le champ, la page ou l'application écrit tout de suite.
 */
const IDLE_MS = 10_000;

export interface TranscriptEditHandle {
  /** Termine : écrit tout, retire les phrases vides. Faux si une correction n'a pas pu l'être. */
  finish: () => boolean;
}

interface LineActions {
  change: (key: string, segment: TranscriptSegment, text: string) => void;
  /** Champ quitté ; faux si son texte n'a pas pu être écrit. */
  leave: () => boolean;
  /** Échap : la phrase redevient ce qu'elle était en entrant dans son champ. */
  restore: (key: string, segment: TranscriptSegment, text: string) => void;
  play: (segment: TranscriptSegment) => void;
}

/**
 * Phrases d'une transcription, à corriger : un champ par phrase, son horodatage la fait écouter.
 * Entrée passe à la suivante, Maj + Entrée remonte, Échap abandonne la correction en cours et
 * termine (`TranscriptView`). Une phrase vidée (Whisper en invente sur les silences) est retirée en
 * terminant ou en sortant du bloc ; son champ reste là d'ici là, pour la retaper.
 *
 * Astuce React : chaque ligne tient elle-même ce qui s'y tape et reçoit des props qui ne changent
 * pas (`memo`). Une frappe ne redessine qu'elle, même dans une transcription d'une heure.
 */
export function TranscriptEdit({
  ref,
  node,
  editor,
  getPos,
  updateAttributes,
  segments,
  active,
  editable,
  language,
  onPlay,
}: Pick<NodeViewProps, 'node' | 'editor' | 'getPos' | 'updateAttributes'> & {
  ref: Ref<TranscriptEditHandle>;
  segments: TranscriptSegment[];
  active: number;
  editable: boolean;
  language: string;
  onPlay: (segment: TranscriptSegment) => void;
}) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
  const edits = useRef(new Map<string, { segment: TranscriptSegment; text: string }>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [removed, setRemoved] = useState<Removed>(new Map());
  // Compte les corrections terminées : les champs montrent alors ce que le document contient.
  const [round, setRound] = useState(0);
  // Page gelée le temps d'une réécriture : l'enregistrement est retenu puis fusionné, la correction
  // peut entrer. Autre lecture seule (IA qui écrit dans la page…) : rien n'entre.
  const open = () => editor.isEditable || isFrozen(placeOf(editor)?.pageId ?? '');

  /** Écrit les corrections en attente ; faux si la page ne peut pas l'être pour l'instant. */
  const write = (finished: boolean): boolean => {
    clearTimeout(timer.current);
    if (!edits.current.size) return true;
    const pos = editor.isDestroyed ? undefined : getPos();
    const live = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
    if (live?.type !== node.type) return false;
    const now = segmentsOf(live.attrs.segments);
    const after = applyEdits(now, removed, edits.current, finished);
    if (after.segments !== now && !open()) return false;
    for (const [key, { text }] of edits.current)
      if (finished || text.trim()) edits.current.delete(key);
    setRemoved(after.removed);
    if (finished) setRound((n) => n + 1);
    if (after.segments !== now) updateAttributes({ segments: after.segments });
    return true;
  };
  const latest = useRef({ write, onPlay });
  useLayoutEffect(() => {
    latest.current = { write, onPlay };
  });

  useImperativeHandle(ref, () => ({
    finish: () => latest.current.write(true),
  }));
  // Toute écriture de ce qui attendait (synchronisation, autre note transcrite, sortie…) : le texte
  // seulement. Une phrase vidée pour être retapée n'est pas retirée pour autant.
  usePendingEdit(() => latest.current.write(false));
  // Page quittée : le bloc est encore là, la correction se termine.
  useEffect(() => {
    return useWorkspace.subscribe((now, before) => {
      if (now.currentId !== before.currentId || now.currentRowId !== before.currentRowId)
        latest.current.write(true);
    });
  }, []);
  // La page passe en lecture seule (gel) ou en revient : ce qui attendait part s'il le peut.
  useEffect(() => {
    latest.current.write(false);
  }, [editable]);
  // Sortie du bloc : par le pointeur aussi, WebKit ne donnant pas le focus à un bouton cliqué.
  useEffect(() => {
    const block = list.current?.closest('.transcript-block');
    const leave = (event: Event) => {
      if (!block?.contains(event.target as Node)) latest.current.write(true);
    };
    document.addEventListener('pointerdown', leave, true);
    document.addEventListener('focusin', leave, true);
    return () => {
      document.removeEventListener('pointerdown', leave, true);
      document.removeEventListener('focusin', leave, true);
    };
  }, []);
  // Bloc retiré de l'écran avec une correction que la page a refusée : ce n'est pas tu.
  useLayoutEffect(() => {
    const pending = edits.current;
    return () => {
      const typed = [...pending.values()].some(({ text }) => text.trim());
      if (typed && !latest.current.write(true))
        toast(translate('voice.transcript.unsaved'), 'error');
      clearTimeout(timer.current);
    };
  }, []);

  const [actions] = useState<LineActions>(() => ({
    change(key, segment, text) {
      edits.current.set(key, { segment, text });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => latest.current.write(false), IDLE_MS);
    },
    leave: () => latest.current.write(false),
    restore(key, segment, text) {
      // Écrit même si la correction l'avait déjà été en cours de route.
      edits.current.set(key, { segment, text });
    },
    play: (segment) => latest.current.onPlay(segment),
  }));
  const phrases = useMemo(() => phrasesOf(segments, removed), [segments, removed]);
  const reading = segments[active];
  return (
    <>
      {!editable && !open() && (
        <p className="transcript-notice" role="status" contentEditable={false}>
          {t('voice.transcript.readOnly')}
        </p>
      )}
      <ol ref={list} className="transcript-lines editing" contentEditable={false}>
        {phrases.map((phrase) => (
          <Line
            key={phrase.key}
            id={phrase.key}
            segment={phrase.segment}
            removed={phrase.removed}
            active={phrase.segment === reading}
            round={round}
            editable={editable}
            language={language}
            actions={actions}
          />
        ))}
      </ol>
    </>
  );
}

const Line = memo(function Line({
  id,
  segment,
  removed,
  active,
  round,
  editable,
  language,
  actions,
}: {
  id: string;
  segment: TranscriptSegment;
  removed: boolean;
  active: boolean;
  round: number;
  editable: boolean;
  language: string;
  actions: LineActions;
}) {
  const t = useT();
  const time = formatTimestamp(segment.start);
  const saved = removed ? '' : segment.text;
  const [draft, setDraft] = useState<string | null>(null);
  const before = useRef(saved);
  const text = draft ?? saved;
  // Correction terminée : le champ montre le document (vide si la phrase en est retirée).
  const [seen, setSeen] = useState(round);
  if (seen !== round) {
    setSeen(round);
    setDraft(null);
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Accent en cours de composition : Entrée le valide. WebKit envoie la touche après coup, avec
    // le code 229 pour seul indice.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return event.stopPropagation();
    if (event.key === 'Escape') {
      // Remonte au bloc, qui termine la correction.
      if (draft !== null || before.current !== saved) actions.restore(id, segment, before.current);
      setDraft(null);
      return;
    }
    // Les autres touches sont pour le champ, pas pour les raccourcis de l'application.
    event.stopPropagation();
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const line = event.currentTarget.closest('li');
    const next = event.shiftKey ? line?.previousElementSibling : line?.nextElementSibling;
    next?.querySelector('textarea')?.focus();
  };

  return (
    <li className={active ? 'active' : undefined} aria-current={active || undefined}>
      <button
        type="button"
        title={t('voice.transcript.playFrom', { time })}
        aria-label={t('voice.transcript.playFrom', { time })}
        // Réécouter en corrigeant : le champ garde le focus et son curseur.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => actions.play(segment)}
      >
        <time>{time}</time>
      </button>
      {/* `data-text` : copie invisible du texte, qui donne au champ sa hauteur (voice.css). */}
      <span className="transcript-field" data-text={`${text} `}>
        <textarea
          className="input"
          rows={1}
          value={text}
          readOnly={!editable}
          spellCheck
          lang={language || undefined}
          aria-label={t('voice.transcript.phrase', { time })}
          onFocus={() => (before.current = saved)}
          onChange={(e) => {
            setDraft(e.target.value);
            actions.change(id, segment, e.target.value);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (actions.leave() && text.trim()) setDraft(null);
          }}
        />
      </span>
    </li>
  );
});
