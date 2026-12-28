import { mergeAttributes, Node } from '@tiptap/core';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { ActionButtonView } from '@/features/actionButton/ActionButtonView';
import { EMPTY_BUTTON, readButton } from '@/features/actionButton/model';

const attributes = (json: string | null) => {
  try {
    return readButton(JSON.parse(json ?? '{}') as Record<string, unknown>);
  } catch {
    return EMPTY_BUTTON;
  }
};

/** Bouton (#21) : insère un modèle ou lance une action de connecteur. Rien n'est exporté. */
export const ActionButton = Node.create({
  name: 'actionButton',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return Object.fromEntries(
      Object.entries(EMPTY_BUTTON).map(([name, value]) => [
        name,
        { default: value as unknown, rendered: false },
      ]),
    );
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="action-button"]',
        getAttrs: (el) => ({ ...attributes(el.getAttribute('data-button')) }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'action-button',
        'data-button': JSON.stringify(readButton(node.attrs)),
      }),
    ];
  },

  addProseMirrorPlugins() {
    const { name } = this;
    return [
      new Plugin({
        props: {
          // Bloc choisi au clavier (flèches) : Entrée appuie sur le bouton. Safari ne s'y arrête pas
          // avec Tab. Une touche tenue n'appuie qu'une fois.
          handleKeyDown(view, event) {
            const { selection } = view.state;
            if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey)
              return false;
            if (!(selection instanceof NodeSelection) || selection.node.type.name !== name)
              return false;
            const dom = view.nodeDOM(selection.from);
            if (!event.repeat && dom instanceof HTMLElement)
              dom.querySelector<HTMLElement>('.action-button > .btn')?.click();
            return true;
          },
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ActionButtonView, {
      // Le bouton garde ses clics ; le bloc se glisse par sa poignée.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});
