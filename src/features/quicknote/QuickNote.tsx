import { FileAudio, Mic, Send, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Select } from '@/bestiaire/Select';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { matchesShortcut, shortcutText } from '@/lib/shortcuts';
import type { PageSummary } from '@/lib/types';
import { destinations, EMPTY_DRAFT, readPrefs, saveQuickNote, type QuickNoteDraft } from './note';
import { VoiceRecorder } from '@/features/voice/VoiceRecorder';
import { DRAFT_KEY, draftFiles, readStoredDraft, recordDraftFiles } from './draftFiles';
import './quicknote.css';

/** Brouillon gardé dans la fenêtre (et d'un lancement à l'autre). */
function readDraft(): QuickNoteDraft {
  const saved = readStoredDraft();
  return saved && typeof saved.text === 'string' ? { ...EMPTY_DRAFT, ...saved } : EMPTY_DRAFT;
}

/**
 * Note rapide (#298) : titre facultatif, texte en Markdown léger, destination. {key:submit}
 * enregistre et ferme, Échap ferme en gardant le brouillon.
 *
 * Utilisée dans sa propre fenêtre (application de bureau) et en fenêtre simulée (démo).
 *
 * Astuce React : `autoFocus` ne vaut qu'au premier montage ; la fenêtre restant chargée, le
 * focus est rendu au texte à chaque réaffichage par l'évènement `focus` de la fenêtre.
 */
export function QuickNote({
  onClose,
  onSaved,
  chrome = true,
}: {
  onClose: () => void;
  /** En-tête (titre, déplacement, fermeture) : absent dans une fenêtre modale qui a le sien. */
  chrome?: boolean;
  /** Note enregistrée (la fenêtre principale ouvre la page, la note rapide prévient). */
  onSaved: (page: { id: string; title: string }, place: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<QuickNoteDraft>(readDraft);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const audio = draft.audio ?? [];

  // Brouillon gardé à chaque frappe : une fermeture inattendue ne perd rien.
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* stockage indisponible : le brouillon reste en mémoire */
    }
  }, [draft]);

  // Ses enregistrements, dits au cœur à chaque changement de la liste (M2.2) : écrits dans le
  // dossier des pièces jointes avant la note, ils ne doivent pas y paraître orphelins.
  const draftIds = draftFiles(draft).join(' ');
  useEffect(() => {
    void recordDraftFiles({ audio: draft.audio }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seulement quand la liste change
  }, [draftIds]);

  // Destinations relues à chaque affichage (l'arbre a pu changer dans la fenêtre principale).
  useEffect(() => {
    const refresh = () => {
      void backend.listPages().then(setPages, () => undefined);
      text.current?.focus();
    };
    refresh();
    void readPrefs().then((prefs) => {
      if (prefs.target !== undefined)
        setDraft((d) =>
          d.target === null && !d.text ? { ...d, target: prefs.target ?? null } : d,
        );
    });
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const set = (patch: Partial<QuickNoteDraft>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const save = async () => {
    if (busy) return;
    if (!draft.text.trim() && !draft.title.trim() && !audio.length) {
      setError(t('shell.quickNote.empty'));
      return;
    }
    setBusy(true);
    try {
      const { page, place } = await saveQuickNote(draft);
      setDraft({ ...EMPTY_DRAFT, target: draft.target });
      onSaved(page, place);
      onClose();
    } catch (e) {
      setError(t('shell.quickNote.failed', { error: describeError(e) }));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (matchesShortcut(e.nativeEvent, 'submit')) {
      e.preventDefault();
      void save();
    } else if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      onClose();
    }
  };

  const options = [
    { value: '', label: t('shell.quickNote.defaultFolder') },
    ...destinations(pages).map((p) => ({
      value: p.id,
      label: `${p.icon ?? (p.kind === 'folder' ? '📁' : '📄')} ${p.title || t('common.untitled')}`,
    })),
  ];

  return (
    <div className="quick-note" onKeyDown={onKeyDown}>
      {chrome && (
        <header className="quick-note-head" data-tauri-drag-region>
          <Zap size={15} aria-hidden data-tauri-drag-region />
          <span data-tauri-drag-region>{t('shell.quickNote.title')}</span>
          <span className="spacer" data-tauri-drag-region />
          <button
            type="button"
            className="icon-btn"
            aria-label={t('shell.quickNote.close')}
            data-tip={t('shell.quickNote.close')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
      )}
      <input
        className="quick-note-title"
        value={draft.title}
        placeholder={t('shell.quickNote.titlePlaceholder')}
        aria-label={t('shell.quickNote.titlePlaceholder')}
        onChange={(e) => set({ title: e.target.value })}
      />
      <textarea
        ref={text}
        className="quick-note-text"
        autoFocus
        value={draft.text}
        placeholder={t('shell.quickNote.placeholder')}
        aria-label={t('shell.quickNote.title')}
        onChange={(e) => set({ text: e.target.value })}
      />
      {audio.length > 0 && (
        <ul className="quick-note-audio">
          {audio.map((file) => (
            <li key={file.id}>
              <FileAudio size={14} aria-hidden /> <span>{file.name}</span>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('shell.quickNote.removeAudio', { name: file.name })}
                onClick={() => set({ audio: audio.filter((a) => a.id !== file.id) })}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {recording && (
        <VoiceRecorder
          pageId={null}
          autoFocus
          onDone={(file) => {
            setRecording(false);
            set({ audio: [...audio, file] });
            text.current?.focus();
          }}
          onCancel={() => setRecording(false)}
        />
      )}
      <p className="quick-note-hint">
        {t('shell.quickNote.saveHint', { shortcut: shortcutText('submit', t) })}
      </p>
      {error && (
        <p className="quick-note-error" role="alert">
          {error}
        </p>
      )}
      <footer className="quick-note-foot">
        <label className="quick-note-target">
          <span>{t('shell.quickNote.destination')}</span>
          <Select
            value={options.some((o) => o.value === draft.target) ? (draft.target ?? '') : ''}
            aria-label={t('shell.quickNote.destination')}
            options={options}
            onChange={(target) => set({ target: target || null })}
          />
        </label>
        <button
          type="button"
          className="btn quick-note-mic"
          aria-label={t('shell.quickNote.record')}
          data-tip={t('shell.quickNote.record')}
          disabled={recording}
          onClick={() => setRecording(true)}
        >
          <Mic size={15} />
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
          <Send size={14} /> {t('shell.quickNote.save')}
        </button>
      </footer>
    </div>
  );
}
