import { ArrowUp, Copy, ListPlus, MessageSquarePlus, Sparkles, Square } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { Switch } from '@/components/ui';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { useT } from '@/i18n';
import { withoutThinking } from '@/lib/ai';
import { useAiEnabled } from '@/store/ai';
import { sharablePage, useChat, usePersonalActions } from '@/store/chat';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { insertAfterSelection } from './aiText';
import type { ChatMessage } from './chat';
import { MarkdownText } from './MarkdownText';
import { ConfirmWrite, ToolActivityList } from './ToolBits';
import './chat.css';

/**
 * Panneau Assistant (#7) : discussion avec l'IA, la page ouverte en contexte sur accord (jamais
 * un journal verrouillé), réponses insérées en blocs d'un clic, actions personnelles en un geste.
 * Rien ne part sans un envoi ; la conversation n'est pas enregistrée.
 */
export function ChatPanel() {
  const t = useT();
  const enabled = useAiEnabled();
  const messages = useChat((s) => s.messages);
  const running = useChat((s) => s.running);
  const includePage = useChat((s) => s.includePage);
  const toolsOn = useChat((s) => s.toolsOn);
  const tools = useChat((s) => s.tools);
  const pending = useChat((s) => s.pending);
  const actions = usePersonalActions((s) => s.actions);
  const actionsLoaded = usePersonalActions((s) => s.loaded);
  // Relus pour suivre la page ouverte et son verrou (le libellé de l'accord en dépend).
  useWorkspace((s) => s.currentId);
  useWorkspace((s) => s.pages);
  useLibrary((s) => s.metas);
  const [draft, setDraft] = useState('');
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!actionsLoaded) void usePersonalActions.getState().load();
  }, [actionsLoaded]);
  // Outils des connecteurs (C4b.1) : relus à l'ouverture (connecteurs ou fournisseur changés).
  useEffect(() => {
    if (enabled) void useChat.getState().loadTools();
  }, [enabled]);
  // La dernière réponse reste visible pendant qu'elle s'écrit.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  if (!enabled)
    return (
      <div className="chat-off">
        <p className="panel-empty">{t('ai.chat.off')}</p>
        <button className="btn small" onClick={() => useUiStore.getState().openSettings('ai')}>
          {t('ai.menu.configure')}
        </button>
      </div>
    );

  const page = sharablePage();
  const shareLabel =
    typeof page === 'object'
      ? t('ai.chat.includePage', { title: page.title })
      : t(`ai.chat.noPage.${page}`);
  const send = (text: string) => {
    if (!text.trim() || running) return;
    void useChat.getState().send(text);
    setDraft('');
  };

  return (
    <div className="chat-panel">
      <div className="chat-context">
        <label className="chat-share">
          <Switch
            on={includePage && typeof page === 'object'}
            disabled={typeof page !== 'object'}
            label={shareLabel}
            onChange={(on) => useChat.getState().setIncludePage(on)}
          />
          <span className={typeof page === 'object' ? '' : 'faint'}>{shareLabel}</span>
        </label>
        {tools && tools.tools.length > 0 && (
          <label className="chat-share">
            <Switch
              on={toolsOn && tools.supported}
              disabled={!tools.supported}
              label={t('ai.tools.toggle')}
              onChange={(on) => useChat.getState().setToolsOn(on)}
            />
            <span
              className={tools.supported ? '' : 'faint'}
              title={tools.supported ? t('ai.tools.toggleHint') : t('ai.tools.unsupported')}
            >
              {t('ai.tools.toggle')}
            </span>
          </label>
        )}
        <button
          className="icon-btn"
          title={t('ai.chat.new')}
          aria-label={t('ai.chat.new')}
          disabled={!messages.length}
          onClick={() => useChat.getState().clear()}
        >
          <MessageSquarePlus size={15} aria-hidden />
        </button>
      </div>

      <div
        className="chat-log"
        ref={list}
        role="log"
        aria-live="polite"
        aria-label={t('ai.chat.title')}
      >
        {messages.length === 0 && <p className="panel-empty">{t('ai.chat.empty')}</p>}
        {messages.map((m, i) => (
          <Message key={m.id} message={m} writing={running && i === messages.length - 1} />
        ))}
        {pending && <ConfirmWrite pending={pending} />}
      </div>

      {actions.length > 0 && (
        <div className="chat-actions" role="group" aria-label={t('ai.personal.title')}>
          {actions.map((a) => (
            <button
              key={a.id}
              className="chip"
              title={a.prompt}
              disabled={running}
              onClick={() => send(a.prompt)}
            >
              <Sparkles size={12} aria-hidden /> {a.name}
            </button>
          ))}
        </div>
      )}

      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          className="input"
          rows={2}
          value={draft}
          placeholder={t('ai.chat.placeholder')}
          aria-label={t('ai.chat.placeholder')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Entrée envoie, Maj+Entrée passe à la ligne (comme les messageries).
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        {running ? (
          <button
            type="button"
            className="icon-btn chat-send"
            title={t('ai.menu.stop')}
            aria-label={t('ai.menu.stop')}
            onClick={() => useChat.getState().stop()}
          >
            <Square size={14} aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            className="icon-btn chat-send primary"
            title={t('ai.chat.send')}
            aria-label={t('ai.chat.send')}
            disabled={!draft.trim()}
          >
            <ArrowUp size={16} aria-hidden />
          </button>
        )}
      </form>
    </div>
  );
}

/**
 * Un message. Astuce React : `memo` évite de redessiner tout l'historique à chaque morceau de
 * réponse reçu ; seul le dernier message change d'objet.
 */
const Message = memo(function Message({
  message,
  writing,
}: {
  message: ChatMessage;
  writing: boolean;
}) {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  const text = message.role === 'assistant' ? withoutThinking(message.text) : message.text;
  return (
    <div className={`chat-message ${message.role}${message.error ? ' error' : ''}`}>
      {message.tools && <ToolActivityList activity={message.tools} />}
      {message.role === 'assistant' && text ? (
        <MarkdownText text={text} />
      ) : (
        <p className="chat-text">{text || (writing ? '…' : '')}</p>
      )}
      {message.cancelled && <p className="faint chat-note">{t('ai.menu.interrupted')}</p>}
      {message.role === 'assistant' && !writing && !message.error && text && (
        <div className="chat-tools">
          <button
            className="btn small ghost"
            disabled={!editor || !editor.isEditable}
            title={editor ? undefined : t('ai.chat.noEditor')}
            onClick={() => {
              if (editor && insertAfterSelection(editor, text))
                toast(t('ai.chat.inserted'), 'success');
            }}
          >
            <ListPlus size={13} aria-hidden /> {t('ai.chat.insert')}
          </button>
          <button
            className="btn small ghost"
            onClick={() =>
              void navigator.clipboard
                .writeText(text)
                .then(() => toast(t('ai.chat.copied'), 'success'))
            }
          >
            <Copy size={13} aria-hidden /> {t('ai.chat.copy')}
          </button>
        </div>
      )}
    </div>
  );
});
