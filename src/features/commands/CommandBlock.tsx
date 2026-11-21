import { ansiClassAndStyle, ansiToSpans } from '@bestiaire/log-render';
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { Code2, Eraser, FolderOpen, Play, Square, TerminalSquare } from 'lucide-react';
import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '@/bestiaire/Modal';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { ShellChunk, ShellResult } from '@/lib/shell';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { fingerprint, revealHidden, useCommandSettings } from './model';
import './commands.css';

/** Lignes de sortie gardées à l'écran au plus (les plus récentes). */
const MAX_LINES = 4000;

/** Les champs du bloc gardent leurs touches : l'éditeur ne les voit pas. */
const keepKeys = (e: KeyboardEvent<HTMLInputElement>) => {
  e.stopPropagation();
  if (e.key === 'Enter' || e.key === 'Escape') {
    e.preventDefault();
    e.currentTarget.blur();
  }
};

interface Run {
  chunks: ShellChunk[];
  running: boolean;
  result: ShellResult | null;
}

interface Asking {
  command: string;
  dir: string;
  resolve: (answer: { ok: boolean; remember: boolean }) => void;
}

/**
 * Bloc de commande (#318) : une commande à lire, modifier ou lancer d'un appui sur
 * « Exécuter ». Rien ne part tout seul : ni à l'ouverture, ni à la synchronisation, ni à
 * l'import. La première fois (ou si la commande ou le dossier change), la commande exacte et
 * son dossier sont montrés pour confirmation. La sortie s'affiche sous le bloc et n'est jamais
 * enregistrée dans la page.
 */
export function CommandBlockView({ node, updateAttributes, editor }: ReactNodeViewProps) {
  const t = useT();
  const editable = editor.isEditable;
  const title = typeof node.attrs.title === 'string' ? node.attrs.title : '';
  const commandId = typeof node.attrs.commandId === 'string' ? node.attrs.commandId : null;
  const enabled = useCommandSettings((s) => s.enabled);
  const loaded = useCommandSettings((s) => s.loaded);
  const [dir, setDir] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [notice, setNotice] = useState(false);
  const runId = useRef<string | null>(null);
  // Sortie reçue entre deux images : regroupée pour ne redessiner qu'une fois par image.
  const pending = useRef<ShellChunk[]>([]);
  const frame = useRef(0);

  useEffect(() => {
    if (!loaded) void useCommandSettings.getState().load();
  }, [loaded]);
  // Dossier de ce bloc sur cet appareil (lecture seule : rien n'est lancé ici).
  useEffect(() => {
    let alive = true;
    if (commandId)
      backend
        .shellDir(commandId)
        .then((d) => alive && setDir(d))
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [commandId]);
  useEffect(() => {
    return () => cancelAnimationFrame(frame.current);
  }, []);

  /** Identifiant du bloc, donné au premier geste qui en a besoin (jamais à l'ouverture). */
  const ensureId = () => {
    if (commandId) return commandId;
    const id = crypto.randomUUID();
    updateAttributes({ commandId: id });
    return id;
  };

  const pickDir = async (id = ensureId()) => {
    try {
      const chosen = await backend.shellPickDir(id);
      if (chosen) setDir(chosen);
      return chosen;
    } catch (error) {
      toast(describeError(error), 'error');
      return null;
    }
  };

  const confirm = (command: string, folder: string) =>
    new Promise<{ ok: boolean; remember: boolean }>((resolve) =>
      setAsking({ command, dir: folder, resolve }),
    );

  const flush = () => {
    frame.current = 0;
    const chunks = pending.current;
    pending.current = [];
    setRun((current) =>
      current ? { ...current, chunks: [...current.chunks, ...chunks].slice(-MAX_LINES) } : current,
    );
  };

  /** Le seul chemin vers une exécution : l'appui sur « Exécuter » (souris, Entrée, Espace). */
  const execute = async () => {
    if (run?.running) return;
    if (!useCommandSettings.getState().enabled) {
      setNotice(true);
      return;
    }
    const command = node.textContent;
    if (!command.trim()) return;
    const id = ensureId();
    const folder = dir ?? (await pickDir(id));
    if (!folder) return;
    const print = await fingerprint(command, folder);
    if (!useCommandSettings.getState().approved.includes(print)) {
      const answer = await confirm(command, folder);
      if (!answer.ok) return;
      if (answer.remember) await useCommandSettings.getState().approve(print);
    }
    const current = crypto.randomUUID();
    runId.current = current;
    pending.current = [];
    setRun({ chunks: [], running: true, result: null });
    try {
      const result = await backend.shellRun({ runId: current, blockId: id, command }, (chunk) => {
        pending.current.push(chunk);
        frame.current ||= requestAnimationFrame(flush);
      });
      flush();
      setRun((r) => (r ? { ...r, running: false, result } : r));
    } catch (error) {
      flush();
      setRun((r) => (r ? { ...r, running: false } : r));
      toast(describeError(error), 'error');
    } finally {
      runId.current = null;
    }
  };

  const stop = () => {
    if (runId.current) void backend.shellStop(runId.current);
  };

  return (
    <NodeViewWrapper className="code-block command-block" data-language="shell">
      <div className="code-title" contentEditable={false}>
        <TerminalSquare size={14} aria-hidden className="command-icon" />
        <input
          value={title}
          readOnly={!editable}
          placeholder={editable ? t('editor.command.titlePlaceholder') : undefined}
          aria-label={t('editor.command.title')}
          spellCheck={false}
          onChange={(e) => updateAttributes({ title: e.target.value || null })}
          onKeyDown={keepKeys}
        />
      </div>
      <div className="command-bar" contentEditable={false}>
        <button
          type="button"
          className="btn primary command-run"
          onClick={() => void (run?.running ? stop() : execute())}
          aria-label={run?.running ? t('editor.command.stop') : t('editor.command.run')}
        >
          {run?.running ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          {run?.running ? t('editor.command.stop') : t('editor.command.run')}
        </button>
        <button
          type="button"
          className="btn command-dir"
          onClick={() => void pickDir()}
          disabled={run?.running}
          title={dir ?? t('editor.command.chooseDir')}
        >
          <FolderOpen size={14} aria-hidden />
          <span className={dir ? 'command-dir-path' : undefined}>
            {dir ?? t('editor.command.chooseDir')}
          </span>
        </button>
        {editable && (
          <button
            type="button"
            className="code-copy command-to-code"
            onClick={() => updateAttributes({ command: false })}
            title={t('editor.command.toCodeHint')}
          >
            <Code2 size={13} aria-hidden /> {t('editor.command.toCode')}
          </button>
        )}
      </div>
      {notice && !enabled && (
        <div className="command-notice" contentEditable={false} role="note">
          <span>{t('editor.command.disabled')}</span>
          <button
            type="button"
            className="btn"
            onClick={() => useUiStore.getState().openSettings('general')}
          >
            {t('editor.command.openSettings')}
          </button>
        </div>
      )}
      <pre>
        <NodeViewContent<'code'> as="code" className="hljs" spellCheck={false} />
      </pre>
      {run && (
        <div className="command-output-box" contentEditable={false}>
          <Output chunks={run.chunks} />
          <div className="command-status" aria-live="polite">
            {run.running ? (
              <span>{t('editor.command.running')}</span>
            ) : (
              run.result && <Status result={run.result} />
            )}
            {!run.running && (
              <button
                type="button"
                className="code-copy"
                onClick={() => setRun(null)}
                title={t('editor.command.clear')}
              >
                <Eraser size={13} aria-hidden /> {t('editor.command.clear')}
              </button>
            )}
          </div>
        </div>
      )}
      {/* Hors de la page : la fenêtre garde la typographie de l'application. */}
      {asking &&
        createPortal(
          <ConfirmCommand
            asking={asking}
            onAnswer={(answer) => {
              asking.resolve(answer);
              setAsking(null);
            }}
          />,
          document.body,
        )}
    </NodeViewWrapper>
  );
}

/** Sortie colorée (ANSI), sorties standard et d'erreur mêlées dans l'ordre d'arrivée. */
const Output = memo(function Output({ chunks }: { chunks: ShellChunk[] }) {
  const box = useRef<HTMLPreElement>(null);
  // Reste en bas tant que l'utilisateur n'a pas remonté pour lire.
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 48) el.scrollTop = el.scrollHeight;
  }, [chunks]);
  return (
    <pre ref={box} className="command-output" tabIndex={0}>
      {chunks.map((chunk, i) => {
        const { text, spans } = ansiToSpans(chunk.text);
        let at = 0;
        const parts = [];
        for (const span of spans) {
          if (span.start > at) parts.push(text.slice(at, span.start));
          const { className, style } = ansiClassAndStyle(span);
          parts.push(
            <span key={span.start} className={className} style={style}>
              {text.slice(span.start, span.end)}
            </span>,
          );
          at = span.end;
        }
        if (at < text.length) parts.push(text.slice(at));
        return (
          <span key={i} className={chunk.stream === 'err' ? 'command-err' : undefined}>
            {parts}
          </span>
        );
      })}
    </pre>
  );
});

function Status({ result }: { result: ShellResult }) {
  const t = useT();
  const locale = useLocale();
  const seconds = (result.durationMs / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
  const ok = result.code === 0;
  return (
    <span className={ok ? 'command-ok' : 'command-failed'}>
      {result.stopped
        ? t('editor.command.stopped', { seconds })
        : t('editor.command.exited', { code: result.code ?? '—', seconds })}
      {result.truncated && ` ${t('editor.command.truncated')}`}
    </span>
  );
}

/** Confirmation : la commande exacte et son dossier, et « Ne plus demander » pour ce couple. */
function ConfirmCommand({
  asking,
  onAnswer,
}: {
  asking: Asking;
  onAnswer: (answer: { ok: boolean; remember: boolean }) => void;
}) {
  const t = useT();
  const [remember, setRemember] = useState(false);
  // Caractères cachés rendus visibles : on confirme ce qui sera vraiment exécuté.
  const shown = revealHidden(asking.command);
  return (
    <Modal
      open
      onClose={() => onAnswer({ ok: false, remember: false })}
      title={t('editor.command.confirmTitle')}
      closeLabel={t('common.close')}
      className="command-confirm"
      footer={
        <>
          <button className="btn" onClick={() => onAnswer({ ok: false, remember: false })}>
            {t('editor.command.cancel')}
          </button>
          <button className="btn primary" onClick={() => onAnswer({ ok: true, remember })}>
            <Play size={14} aria-hidden /> {t('editor.command.run')}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <p className="hint">{t('editor.command.confirmHint')}</p>
        {shown.hidden > 0 && (
          <p className="command-confirm-hidden" role="alert">
            {t('editor.command.hiddenCharacters', { count: shown.hidden })}
          </p>
        )}
        <pre className="command-confirm-code">{shown.text}</pre>
        <p className="command-confirm-dir">
          <FolderOpen size={14} aria-hidden /> {asking.dir}
        </p>
        <label className="command-confirm-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          {t('editor.command.remember')}
        </label>
      </div>
    </Modal>
  );
}
