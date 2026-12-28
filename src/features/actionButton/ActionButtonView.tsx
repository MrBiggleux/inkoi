/** Vue du bloc « / Bouton » (nœud Tiptap : `editor/actionButton.tsx`). */
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { LayoutTemplate, Settings2, Zap } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useEditable } from '@/features/editor/useEditable';
import { describeError, useT } from '@/i18n';
import type { AiToolSpec } from '@/lib/ai/tools';
import { backend } from '@/lib/backend';
import { toast } from '@/store/toasts';
import { buttonTools, readButton } from './model';
import { ignoreRepeat } from './repeat';
import { disarmSetup, setupArmed } from './setup';
import './actionButton.css';

// Réglage et accord chargés à la demande, comme le catalogue des modèles.
const ButtonDialog = lazy(() =>
  import('./ButtonDialog').then((m) => ({ default: m.ButtonDialog })),
);
const RunToolDialog = lazy(() =>
  import('./RunToolDialog').then((m) => ({ default: m.RunToolDialog })),
);

export function ActionButtonView({
  node,
  editor,
  getPos,
  selected,
  updateAttributes,
  deleteNode,
}: ReactNodeViewProps) {
  const t = useT();
  const attrs = useMemo(() => readButton(node.attrs), [node.attrs]);
  const editable = useEditable(editor);
  const [editing, setEditing] = useState(() => !attrs.action && setupArmed());
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<AiToolSpec | null>(null);
  useEffect(() => {
    disarmSetup();
  }, []);

  const press = async () => {
    if (!attrs.action) return setEditing(true);
    setBusy(true);
    try {
      if (attrs.action === 'tool') {
        const tool = buttonTools((await backend.aiTools()).tools).find(
          (s) => s.name === attrs.tool,
        );
        if (tool) setPending(tool);
        else toast(t('editor.actionButton.toolGone'), 'error');
      } else {
        const { runTemplate } = await import('./runTemplate');
        if (!(await runTemplate(editor, attrs, getPos)))
          toast(t('editor.actionButton.templateGone'), 'error');
      }
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const Icon = attrs.action === 'tool' ? Zap : LayoutTemplate;
  // Page en lecture seule : une action de connecteur reste possible, elle n'écrit pas dans la page.
  const disabled = busy || (!editable && attrs.action !== 'tool');
  return (
    <NodeViewWrapper
      className={`action-button${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <button
        type="button"
        className="btn"
        disabled={disabled}
        onKeyDown={ignoreRepeat}
        onClick={() => void press()}
      >
        <Icon size={15} aria-hidden />
        <span className="action-button-label">
          {attrs.action
            ? attrs.label || t('editor.slash.items.actionButton.title')
            : t('editor.actionButton.settings')}
        </span>
      </button>
      {editable && attrs.action && (
        <button
          type="button"
          className="icon-btn"
          aria-label={t('editor.actionButton.settings')}
          title={t('editor.actionButton.settings')}
          onClick={() => setEditing(true)}
        >
          <Settings2 size={15} aria-hidden />
        </button>
      )}
      <Suspense fallback={null}>
        {editing && (
          <ButtonDialog
            initial={attrs}
            onClose={() => {
              setEditing(false);
              // Réglage abandonné sur un bouton neuf : le bloc vide est retiré.
              if (attrs.action) return;
              deleteNode();
              editor.commands.focus();
            }}
            onSave={(next) => {
              updateAttributes({ ...next });
              setEditing(false);
              // Le curseur quitte la fenêtre pour le texte, sous le bouton.
              if (!attrs.action) editor.commands.focus();
            }}
          />
        )}
        {pending && (
          <RunToolDialog tool={pending} input={attrs.input} onClose={() => setPending(null)} />
        )}
      </Suspense>
    </NodeViewWrapper>
  );
}
