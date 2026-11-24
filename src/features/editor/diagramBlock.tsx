import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { PencilRuler, Trash2, Waypoints } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import type { DiagramContent } from '@/features/diagram/model';
import { useT } from '@/i18n';
import { toast } from '@/store/toasts';

// Astuce React : `lazy` garde React Flow (lourd) hors du morceau de l'éditeur ; il n'est
// téléchargé qu'à la première ouverture d'un diagramme.
const DiagramCanvas = lazy(() =>
  import('@/features/diagram/DiagramEditor').then((m) => ({ default: m.DiagramCanvas })),
);

/** Sauvegarde retardée : une seule transaction du document par rafale de changements. */
const SAVE_DELAY = 400;

type Read = { diagram: DiagramContent; svg: string | null } | { error: 'newer' | 'invalid' };

/**
 * Lit le diagramme du bloc et son aperçu SVG. Les modules du diagramme (formes, rendu) sont
 * chargés à la demande, comme le canevas.
 */
async function readBlock(value: unknown): Promise<Read> {
  const [{ readDiagram }, { diagramSvg }] = await Promise.all([
    import('@/features/diagram/ops'),
    import('@/features/diagram/svg'),
  ]);
  const read = readDiagram(value);
  if (!read.ok) return { error: read.reason };
  return { diagram: read.diagram, svg: diagramSvg(read.diagram, 'theme')?.svg ?? null };
}

function DiagramView({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
  getPos,
}: ReactNodeViewProps) {
  const t = useT();
  const value = node.attrs.diagram as unknown;
  const [read, setRead] = useState<Read | null>(null);
  // Un bloc qui vient d'être inséré (vide) s'ouvre aussitôt pour être dessiné.
  const [open, setOpen] = useState(value === null && editor.isEditable);
  const pending = useRef<DiagramContent | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void readBlock(value).then((next) => alive && setRead(next));
    return () => {
      alive = false;
    };
  }, [value]);

  const flush = () => {
    window.clearTimeout(timer.current);
    if (pending.current) updateAttributes({ diagram: pending.current });
    pending.current = null;
  };
  const save = (diagram: DiagramContent) => {
    pending.current = diagram;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY);
  };
  const close = () => {
    flush();
    setOpen(false);
  };
  // Pas de minuterie orpheline quand le bloc disparaît.
  useEffect(() => {
    const pendingTimer = timer;
    return () => window.clearTimeout(pendingTimer.current);
  }, []);

  const editable = editor.isEditable && read !== null && !('error' in read);
  const diagram = read && !('error' in read) ? read.diagram : null;

  return (
    <NodeViewWrapper
      className={`diagram-block${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="diagram-block-bar">
        <span>
          <Waypoints size={14} aria-hidden /> {t('editor.diagramBlock.label')}
        </span>
        {editable && (
          <span className="diagram-block-actions">
            <button type="button" className="btn small ghost" onClick={() => setOpen(true)}>
              <PencilRuler size={13} aria-hidden /> {t('editor.actions.edit')}
            </button>
            <button
              type="button"
              className="icon-btn small"
              title={t('editor.diagramBlock.delete')}
              aria-label={t('editor.diagramBlock.delete')}
              onClick={deleteNode}
            >
              <Trash2 size={14} aria-hidden />
            </button>
          </span>
        )}
      </div>
      <div
        className="diagram-block-preview"
        role="img"
        aria-label={t('editor.diagramBlock.preview')}
        onDoubleClick={() => editable && setOpen(true)}
      >
        {read === null ? (
          <div className="loading-bar" />
        ) : 'error' in read ? (
          <p className="diagram-block-empty error" role="alert">
            {t(read.error === 'newer' ? 'diagram.newer' : 'diagram.invalid')}
          </p>
        ) : read.svg ? (
          // SVG produit par `diagramSvg` : textes échappés, ni script ni ressource extérieure.
          <div dangerouslySetInnerHTML={{ __html: read.svg }} />
        ) : (
          <p className="diagram-block-empty">{t('editor.diagramBlock.empty')}</p>
        )}
      </div>
      {open && diagram && (
        <Modal
          open
          onClose={close}
          title={t('editor.diagramBlock.label')}
          className="diagram-block-modal"
          width={1180}
          closeLabel={t('common.close')}
          footer={
            <button type="button" className="btn primary" onClick={close}>
              {t('editor.actions.done')}
            </button>
          }
        >
          {/* Échap reste au diagramme (sélection, saisie) : la fenêtre se ferme par ses boutons. */}
          <div className="diagram-block-editor" data-own-escape>
            <Suspense fallback={<div className="loading-bar" />}>
              <DiagramCanvas
                initial={diagram}
                onSave={save}
                transformLabel={t('diagram.ai.transform.insert')}
                onTransform={(_kind, content) => {
                  // Plan ou tâches (#125) : sous le bloc, en un seul pas d'historique.
                  const at = getPos();
                  if (typeof at !== 'number' || !content.content?.length) return;
                  editor
                    .chain()
                    .insertContentAt(at + node.nodeSize, content.content)
                    .run();
                  toast(t('diagram.ai.transform.inserted'), 'success');
                }}
              />
            </Suspense>
          </div>
        </Modal>
      )}
    </NodeViewWrapper>
  );
}

/**
 * Diagramme au milieu d'un document (#123) : le même format qu'une page Diagramme, gardé dans
 * le bloc ; aperçu en SVG, édition dans une fenêtre avec tout le canevas (formes, connecteurs,
 * carte mentale, tableau blanc).
 */
export const DiagramBlock = Node.create({
  name: 'diagram',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      // Le diagramme vit dans le JSON du document, pas dans le HTML.
      diagram: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-type="diagram"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-type': 'diagram' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DiagramView);
  },
});
