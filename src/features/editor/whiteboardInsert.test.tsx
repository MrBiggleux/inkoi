// Le bloc « Tableau blanc » inséré dans un vrai éditeur (ADR 0023, lot W1.7) : par « / », puis par
// l'onglet Insérer, où l'éditeur n'a pas le focus. Dans les deux cas, on écrit aussitôt dans
// « Chercher un tableau blanc… » (docs/UI.md § 4), et les touches du bloc restent les siennes.
import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InsertPanel } from '@/features/panels/InsertPanel';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';
import { useActiveEditor } from './activeEditor';
import { documentExtensions } from './extensions';
import { runSlash, slashItems } from './slashCommands';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wait = (ms = 60) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

beforeEach(async () => {
  await backend.createPage({ parentId: null, title: 'Atelier', kind: 'whiteboard' });
  useWorkspace.setState({ pages: await backend.listPages() });
});

/** Un document vide et l'onglet Insérer à côté, comme dans la fenêtre. */
async function open() {
  const editor = new Editor({
    extensions: documentExtensions('D'),
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  useActiveEditor.setState({ editor });
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
    useActiveEditor.setState({ editor: null });
    editor.destroy();
  });
  await act(async () =>
    root.render(
      <>
        <EditorContent editor={editor} />
        <InsertPanel />
      </>,
    ),
  );
  return { editor, host };
}
const field = (host: Element) => host.querySelector<HTMLInputElement>('.wbv-picker input');
const item = () => slashItems().find((i) => i.key === 'whiteboardView')!;

describe('le champ du bloc inséré prend le focus', () => {
  it('par « / », l’éditeur ayant déjà le focus', async () => {
    const { editor, host } = await open();
    await act(async () => editor.view.focus());
    await act(async () => runSlash(editor, item(), { from: 1, to: 1 }));
    await wait();
    expect(field(host)).not.toBeNull();
    expect(document.activeElement).toBe(field(host));
  });

  it('par l’onglet Insérer, d’où l’éditeur reprend le focus un instant plus tard', async () => {
    const { host } = await open();
    const button = [...host.querySelectorAll<HTMLButtonElement>('button.insert-item')].find(
      (b) => b.querySelector('strong')?.textContent === item().title,
    )!;
    await act(async () => {
      button.focus();
      button.click();
    });
    await wait();
    expect(field(host)).not.toBeNull();
    expect(document.activeElement).toBe(field(host));
  });
});

describe('les touches et les gestes du bloc', () => {
  it('Tab sur le bloc choisi entre dans ses commandes ; ailleurs, il reste à l’éditeur', async () => {
    const { editor, host } = await open();
    await act(async () => {
      editor.commands.setContent({
        type: 'doc',
        content: [{ type: 'whiteboardView' }, { type: 'paragraph' }],
      });
    });
    await act(async () => editor.view.focus());
    const tab = () =>
      act(async () => {
        editor.view.dom.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
        );
      });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    await tab();
    await wait();
    expect(document.activeElement).not.toBe(field(host));
    editor.commands.setNodeSelection(0);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    await tab();
    await wait();
    expect(document.activeElement).toBe(field(host));
  });

  it('un champ garde ses touches et ses clics ; le glisser reste à l’éditeur', async () => {
    const { editor, host } = await open();
    await act(async () => {
      editor.commands.setContent({ type: 'doc', content: [{ type: 'whiteboardView' }] });
    });
    await wait();
    const view = (
      editor.view as unknown as {
        docView: { children: { stopEvent: (event: Event) => boolean }[] };
      }
    ).docView.children[0];
    const from = (type: string, target: Element) => {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, 'target', { value: target });
      return view.stopEvent(event);
    };
    const input = field(host)!;
    expect(from('keydown', input)).toBe(true);
    expect(from('mousedown', input)).toBe(true);
    // Une image glissée sur le champ, un bloc que l'on déplace : à l'éditeur de décider.
    for (const type of ['dragstart', 'dragover', 'drop']) expect(from(type, input)).toBe(false);
    expect(from('mousedown', host.querySelector('.wbv-bar')!)).toBe(false);
  });
});
