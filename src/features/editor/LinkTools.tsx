import type { Editor } from '@tiptap/core';
import { githubIssueIn } from '@/features/github/issueRef';
import { Check, Link2, Link2Off, Pencil, Rows3 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FloatingLinkCard, useHoverCard } from '@/components/LinkCard';
import { confluenceReferenceIn } from '@/lib/confluence';
import { jiraReferenceIn } from '@/lib/jira';
import { PREVIEW_PENDING } from '@/lib/linkLayout';
import { toUrl } from '@/lib/links';
import { linkOnlyParagraph, paragraphToLinkPreview } from './linkLayout';
import { useT } from '@/i18n';

interface LinkTarget {
  url: string;
  rect: DOMRect;
  /** Position dans le document, pour modifier ou retirer ce lien. */
  pos: number;
}

/** Deux écritures de la même adresse (le navigateur complète `href` : `/` final, casse de l'hôte). */
const sameUrl = (a: string | undefined, b: string) => {
  if (!a) return false;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
};

/** Sélectionne tout le lien qui contient `pos`. */
const selectLinkAt = (editor: Editor, pos: number) =>
  editor.chain().focus().setTextSelection(pos).extendMarkRange('link');

/** Champ d'édition d'une adresse (barre de mise en forme, carte de survol). */
function UrlInput({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: string;
  onSubmit: (url: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const url = toUrl(value);
  return (
    <div className="link-input">
      <Link2 size={14} />
      <input
        autoFocus
        value={value}
        placeholder="https://…"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && url) {
            e.preventDefault();
            onSubmit(url);
          }
          if (e.key === 'Escape') onCancel();
        }}
      />
      <button
        className="icon-btn small"
        disabled={!url}
        title={t('editor.links.apply')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => url && onSubmit(url)}
      >
        <Check size={14} />
      </button>
    </div>
  );
}

/**
 * Aperçu enrichi des liens du texte : au survol de la souris, ou quand le curseur
 * est dans un lien (clavier, écran tactile). Ctrl/⌘ + clic ouvre directement le lien.
 */
export function EditorLinkHover({ editor }: { editor: Editor }) {
  const t = useT();
  const card = useHoverCard<LinkTarget>();
  // Lien en cours de modification : une autre cible n'est plus en édition (état dérivé, sans
  // effet qui remette `editing` à faux quand la cible change).
  const [editingTarget, setEditingTarget] = useState<LinkTarget | null>(null);
  const editing = !!card.target && editingTarget === card.target;
  const setEditing = (on: boolean) => setEditingTarget(on ? card.target : null);
  const { show, hide, close } = card;

  useEffect(() => {
    let dom: HTMLElement | null = null;
    const onOver = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
      if (!anchor || !dom?.contains(anchor)) return;
      show({
        url: anchor.href,
        rect: anchor.getBoundingClientRect(),
        pos: editor.view.posAtDOM(anchor, 0),
      });
    };
    const onOut = (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest('a[href]')) hide();
    };
    const onSelection = () => {
      const { empty, from } = editor.state.selection;
      // Le curseur quitte le lien : la carte se referme comme après un survol.
      if (!empty || !editor.isFocused || !editor.isActive('link')) return hide();
      const href = editor.getAttributes('link').href as string | undefined;
      const coords = editor.view.coordsAtPos(from);
      if (href)
        show(
          {
            url: href,
            rect: new DOMRect(coords.left, coords.top, 1, coords.bottom - coords.top),
            pos: from,
          },
          0,
        );
    };
    // La vue ProseMirror n'existe qu'une fois l'éditeur monté : y accéder avant lève une erreur.
    const attach = () => {
      if (dom || editor.isDestroyed) return;
      dom = editor.view.dom;
      dom.addEventListener('mouseover', onOver);
      dom.addEventListener('mouseout', onOut);
    };
    if (editor.isInitialized) attach();
    else editor.on('create', attach);
    editor.on('selectionUpdate', onSelection);
    return () => {
      dom?.removeEventListener('mouseover', onOver);
      dom?.removeEventListener('mouseout', onOut);
      editor.off('create', attach);
      editor.off('selectionUpdate', onSelection);
    };
  }, [editor, show, hide]);

  const target = card.target;
  if (!target) return null;

  const done = () => {
    setEditing(false);
    close();
  };
  // Une carte Jira, GitHub ou Confluence garde son propre bloc, ajouté sous le paragraphe.
  const linkOnly =
    !jiraReferenceIn(target.url) &&
    !githubIssueIn(target.url) &&
    !confluenceReferenceIn(target.url) &&
    sameUrl(linkOnlyParagraph(editor.state, target.pos)?.url, target.url);

  return (
    <FloatingLinkCard
      url={target.url}
      rect={target.rect}
      onPointerEnter={card.keep}
      onPointerLeave={() => !editing && card.hide()}
      actions={
        editing ? (
          <UrlInput
            initial={target.url}
            onCancel={() => setEditing(false)}
            onSubmit={(url) => {
              selectLinkAt(editor, target.pos).setLink({ href: url }).run();
              done();
            }}
          />
        ) : (
          <>
            <button className="btn small ghost" onClick={() => setEditing(true)}>
              <Pencil size={13} /> {t('editor.actions.edit')}
            </button>
            <button
              className="btn small ghost"
              onClick={() => {
                selectLinkAt(editor, target.pos).unsetLink().run();
                done();
              }}
            >
              <Link2Off size={13} /> {t('editor.actions.remove')}
            </button>
            <button
              className="btn small ghost"
              title={t(linkOnly ? 'editor.links.toCardHint' : 'editor.links.previewHint')}
              onClick={() => {
                // Paragraphe fait de ce seul lien : il devient la carte (pages importées de Craft).
                if (linkOnly && paragraphToLinkPreview(editor, null, target.pos)) return done();
                const $pos = editor.state.doc.resolve(target.pos);
                const after = $pos.depth > 0 ? $pos.after(1) : target.pos;
                const jira = jiraReferenceIn(target.url);
                const github = !jira && githubIssueIn(target.url);
                const confluence = !jira && !github && confluenceReferenceIn(target.url);
                const block = jira
                  ? { type: 'jiraIssue', attrs: { reference: jira, status: 'loading' } }
                  : github
                    ? { type: 'githubIssue', attrs: { ...github, status: 'loading' } }
                    : confluence
                      ? {
                          type: 'confluencePage',
                          attrs: { reference: confluence, status: 'loading' },
                        }
                      : {
                          type: 'linkPreview',
                          attrs: { url: target.url, status: PREVIEW_PENDING },
                        };
                editor.chain().focus().insertContentAt(after, block).run();
                done();
              }}
            >
              <Rows3 size={13} /> {t(linkOnly ? 'editor.links.toCard' : 'editor.links.showPreview')}
            </button>
          </>
        )
      }
    />
  );
}

/**
 * Bouton « Lien » de la barre de mise en forme, avec saisie de l'adresse sur place.
 * `className` : classe des boutons (`icon-btn` dans la barre flottante) ; sans elle, la barre qui
 * l'accueille les dessine (`.doc-bar-link`, `.format-link`).
 */
export function LinkButton({ editor, className }: { editor: Editor; className?: string }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const active = editor.isActive('link');

  if (editing) {
    return (
      <UrlInput
        initial={(editor.getAttributes('link').href as string | undefined) ?? ''}
        onCancel={() => setEditing(false)}
        onSubmit={(url) => {
          editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
          setEditing(false);
        }}
      />
    );
  }
  const label = t(active ? 'editor.links.editLink' : 'editor.links.addLink');
  const on = className ? `${className}${active ? ' active' : ''}` : active ? 'is-active' : '';
  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-pressed={active}
        className={on}
        onClick={() => setEditing(true)}
      >
        <Link2 size={15} aria-hidden />
      </button>
      {active && (
        <button
          type="button"
          title={t('editor.links.removeLink')}
          aria-label={t('editor.links.removeLink')}
          className={className}
          onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}
        >
          <Link2Off size={15} aria-hidden />
        </button>
      )}
    </>
  );
}
