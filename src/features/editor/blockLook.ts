import { getRenderedAttributes, type NodeViewRenderer } from '@tiptap/core';

/** Attributs d'apparence d'un bloc, réglés par l'onglet Format (`blockFormat.ts`, `BlockColor`). */
const LOOK = ['decoration', 'background'];

/**
 * Pose ou retire des attributs HTML. `style` se traite propriété par propriété : l'enveloppe en a
 * d'autres, qui ne sont pas à nous (la place du compteur d'un bloc dépliant).
 */
function setAttributes(dom: HTMLElement, attributes: Record<string, unknown>, on: boolean) {
  for (const [name, value] of Object.entries(attributes)) {
    if (name === 'style') {
      const { style } = document.createElement('div');
      style.cssText = String(value);
      for (const property of Array.from(style))
        dom.style.setProperty(property, on ? style.getPropertyValue(property) : null);
    } else if (on) dom.setAttribute(name, String(value));
    else dom.removeAttribute(name);
  }
}

/**
 * Vue d'un bloc qui montre sa décoration (Focus, Bloc) et son fond.
 *
 * Un paragraphe reçoit `data-decoration` et `data-bg` de ProseMirror. Un bloc qui a sa propre vue
 * (React ou DOM) ne les reçoit pas, ou seulement à sa création : ils sont donc posés ici sur son
 * enveloppe dans le document, que les règles d'`editor.css` regardent, y compris pour réunir des
 * blocs voisins décorés pareil. Ce sont les attributs HTML des extensions, tels quels.
 *
 * Posés avec la mise à jour du bloc, pas par un effet React : la décoration change dans la même image
 * que celle des paragraphes voisins.
 */
export function withBlockLook(render: NodeViewRenderer): NodeViewRenderer {
  return (props) => {
    const all = props.editor.extensionManager.attributes.filter(
      (attribute) => attribute.type === props.node.type.name,
    );
    const attributes = all.filter((attribute) => LOOK.includes(attribute.name));
    const others = all.filter((attribute) => !LOOK.includes(attribute.name));
    // La vue ne reçoit pas l'apparence : celle d'un tableau la poserait sur le `<table>`, dans
    // l'enveloppe, qui serait décoré une seconde fois.
    const view = render({ ...props, HTMLAttributes: getRenderedAttributes(props.node, others) });
    const { dom } = view;
    if (!(dom instanceof HTMLElement)) return view;
    let shown: typeof props.node | null = null;
    const show = (node: typeof props.node) => {
      const before = shown;
      if (before && LOOK.every((name) => before.attrs[name] === node.attrs[name])) return;
      if (before) setAttributes(dom, getRenderedAttributes(before, attributes), false);
      setAttributes(dom, getRenderedAttributes(node, attributes), true);
      shown = node;
    };
    show(props.node);

    const update = view.update?.bind(view);
    if (update)
      view.update = (node, decorations, innerDecorations) => {
        const kept = update(node, decorations, innerDecorations);
        if (kept) show(node);
        return kept;
      };
    return view;
  };
}
