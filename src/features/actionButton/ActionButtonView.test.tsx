// Bloc « Bouton » (#21) dans un vrai éditeur, sur le moteur de démonstration : ce qui part, ce qui
// ne part pas, et le clavier.
import { NodeSelection } from '@tiptap/pm/state';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { paragraph, settle } from '@/features/lighten/testEditors';
import { saveUserTemplate } from '@/features/templates/userTemplates';
import type { AiToolSpec } from '@/lib/ai/tools';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { button, click, mountEditor, press, slash, type, unmountEditors } from '@/test/editorHost';

const spec = (name: string, write: boolean, extra: Partial<AiToolSpec> = {}): AiToolSpec => ({
  name,
  connector: name.split('__')[0],
  connectorName: 'GitHub',
  action: name.split('__')[1],
  title: 'Commenter une issue',
  description: '',
  write,
  inputSchema: {
    type: 'object',
    required: ['repo', 'number', 'body'],
    properties: {
      repo: { type: 'string' },
      number: { type: 'integer' },
      body: { type: 'string' },
    },
  },
  ...extra,
});
const COMMENT = 'github__comment_issue';
const input = { repo: 'a/b', number: 3, body: 'Merci' };
const run = vi.fn();
const tool = (attrs: object = {}) => ({
  type: 'actionButton',
  attrs: { label: 'Remercier', action: 'tool', tool: COMMENT, input, ...attrs },
});
const template = (attrs: object = {}) => ({
  type: 'actionButton',
  attrs: { label: 'Insérer', action: 'template', ...attrs },
});

// Fenêtres chargées à la demande : prêtes d'avance, pour des attentes courtes.
beforeAll(async () => {
  await Promise.all([import('./RunToolDialog'), import('./ButtonDialog'), import('./runTemplate')]);
});
beforeEach(() => {
  run.mockReset().mockResolvedValue({ outcome: 'run', value: null });
  vi.spyOn(backend, 'aiToolRun').mockImplementation(run);
  vi.spyOn(backend, 'aiTools').mockResolvedValue({
    supported: false,
    tools: [spec(COMMENT, true), spec('github__issues', false), spec('webhook__send', true)],
  });
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  unmountEditors();
  vi.restoreAllMocks();
});

const dialog = () => document.querySelector('[role="dialog"]');
const toasts = () => useToasts.getState().toasts.map((x) => x.message);
const open = async (label: string) => {
  await click(button(label));
  await settle(60);
};

/** Appui sur Entrée comme un navigateur : le bouton est pressé si personne n'a pris la touche. */
async function enter(repeat = false) {
  const target = document.activeElement as HTMLElement;
  await act(async () => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      repeat,
    });
    if (target.dispatchEvent(event) && target instanceof HTMLButtonElement) target.click();
  });
  await settle(60);
}

describe('accord avant une action', () => {
  it('un second appui sur Entrée n’envoie rien : le focus n’est pas sur « Envoyer »', async () => {
    await mountEditor([tool()]);
    button('Remercier')!.focus();
    await enter();
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(dialog()!.querySelector('form'));
    await enter();
    for (let i = 0; i < 5; i++) await enter(true);
    expect(run).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
  });

  it('touche tenue sur « Envoyer » : un seul envoi, et la fenêtre ne se rouvre pas', async () => {
    await mountEditor([tool()]);
    button('Remercier')!.focus();
    await enter();
    button('Envoyer')!.focus();
    await enter();
    for (let i = 0; i < 5; i++) await enter(true);
    expect(run).toHaveBeenCalledExactlyOnceWith(COMMENT, input, 'confirmed');
    expect(document.activeElement).toBe(button('Remercier'));
    expect(dialog()).toBeNull();
  });

  it('touche tenue sur « Envoyer » en erreur : ne renvoie pas', async () => {
    run.mockRejectedValue(new Error('refus'));
    await mountEditor([tool()]);
    await open('Remercier');
    button('Envoyer')!.focus();
    await enter();
    await enter(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(document.activeElement).toBe(button('Envoyer'));
  });

  it('un paramètre que l’action ne connaît pas ne part pas', async () => {
    await mountEditor([tool({ input: { ...input, cache: 'caché' } })]);
    await open('Remercier');
    await click(button('Envoyer'));
    expect(run).toHaveBeenCalledExactlyOnceWith(COMMENT, input, 'confirmed');
  });

  it('demande un champ obligatoire vide ; Entrée dans ce champ n’envoie rien', async () => {
    await mountEditor([tool({ input: { repo: 'a/b', body: 'Merci' } })]);
    await open('Remercier');
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Numéro"]')!;
    expect(document.activeElement).toBe(field);
    expect(button('Envoyer')!.disabled).toBe(true);
    await click(button('Envoyer'));
    await type(field, '7');
    expect(button('Envoyer')!.disabled).toBe(false);
    await enter();
    // Ni la soumission du formulaire, que le navigateur ferait avec un seul champ.
    await act(async () => {
      field.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(run).not.toHaveBeenCalled();
    await click(button('Envoyer'));
    expect(run).toHaveBeenCalledExactlyOnceWith(COMMENT, { ...input, number: 7 }, 'confirmed');
  });

  it('pendant l’envoi : pas de second envoi, et la fenêtre reste', async () => {
    let done = (_: unknown) => {};
    run.mockReturnValue(new Promise((resolve) => (done = resolve)));
    await mountEditor([tool()]);
    await open('Remercier');
    await click(button('Envoyer'));
    await click(button('Envoi…'));
    await click(button('Annuler'));
    await press('Escape');
    expect(run).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();
    await act(async () => done({ outcome: 'run', value: null }));
    await settle(60);
    expect(dialog()).toBeNull();
    expect(toasts()).toEqual(['Commenter une issue : fait.']);
  });

  it.each(['github__issues', 'webhook__send', 'github__disparue'])(
    'un document venu d’ailleurs ne lance pas %s',
    async (name) => {
      await mountEditor([tool({ tool: name })]);
      await open('Remercier');
      expect(dialog()).toBeNull();
      expect(toasts()[0]).toContain('n’est plus disponible');
    },
  );
});

describe('bouton choisi au clavier', () => {
  it('Entrée appuie dessus au lieu d’ajouter une ligne, une fois par appui', async () => {
    const { editor } = await mountEditor([tool(), paragraph('Suite')]);
    const before = editor.getJSON();
    await act(async () => {
      editor.view.focus();
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));
    });
    await press('Enter', { repeat: true });
    expect(dialog()).toBeNull();
    await press('Enter');
    await settle(60);
    expect(dialog()).not.toBeNull();
    expect(editor.getJSON()).toEqual(before);
  });
});

describe('lecture seule', () => {
  it('garde l’action, éteint l’insertion, cache le réglage', async () => {
    const { host } = await mountEditor([tool(), template({ templateId: 'x' })], {
      editable: false,
    });
    expect(button('Remercier', host)!.disabled).toBe(false);
    expect(button('Insérer', host)!.disabled).toBe(true);
    expect(button('Régler le bouton', host)).toBeUndefined();
  });
});

describe('réglage', () => {
  const buttons = (content: { type?: string }[] | undefined) =>
    content!.filter((n) => n.type === 'actionButton');
  /** Choisit une option d'une liste (`Select`). */
  const choose = async (label: string, option: string) => {
    await click(document.querySelector(`[role="combobox"][aria-label="${label}"]`));
    const found = [...document.querySelectorAll('[role="option"]')].find((o) =>
      o.textContent?.includes(option),
    );
    await click(found);
  };

  it('s’ouvre à l’insertion ; abandonné, il retire le bloc', async () => {
    const { editor } = await mountEditor([]);
    await slash(editor, 'actionButton');
    await settle(80);
    expect(dialog()).not.toBeNull();
    await press('Escape');
    expect(buttons(editor.getJSON().content)).toHaveLength(0);
    expect(editor.view.dom.contains(document.activeElement)).toBe(true);
  });

  it('un bouton vide déjà là ne s’ouvre pas seul', async () => {
    await mountEditor([{ type: 'actionButton' }]);
    await settle(80);
    expect(dialog()).toBeNull();
  });

  it('abandonné sur un bouton réglé, il le garde tel quel', async () => {
    const { editor } = await mountEditor([tool()]);
    const before = editor.getJSON();
    await open('Régler le bouton');
    await press('Escape');
    expect(editor.getJSON()).toEqual(before);
  });

  it('enregistre une action et ses paramètres ; une valeur illisible l’empêche', async () => {
    const { editor } = await mountEditor([{ type: 'actionButton' }]);
    await open('Régler le bouton');
    await click(button('Lancer une action'));
    await choose('Action', 'Commenter');
    const number = document.querySelector('input[aria-label="Numéro"]');
    await type(number, 'trois');
    expect(button('Enregistrer')!.disabled).toBe(true);
    await type(number, '3');
    await click(button('Enregistrer'));
    expect(buttons(editor.getJSON().content)[0]).toMatchObject({
      attrs: {
        label: 'Commenter une issue',
        action: 'tool',
        tool: COMMENT,
        input: { number: 3 },
        place: 'here',
        templateId: null,
      },
    });
  });

  it('garde l’endroit choisi pour un document ; un autre modèle va dans une sous-page', async () => {
    const { editor } = await mountEditor([{ type: 'actionButton' }]);
    await open('Régler le bouton');
    await choose('Modèle', 'Compte rendu de réunion');
    await click(button('Enregistrer'));
    expect(buttons(editor.getJSON().content)[0]).toMatchObject({ attrs: { place: 'here' } });
    await open('Régler le bouton');
    await choose('Modèle', 'Budget mensuel');
    await click(button('Enregistrer'));
    expect(buttons(editor.getJSON().content)[0]).toMatchObject({
      attrs: { place: 'page', label: 'Budget mensuel' },
    });
  });
});

describe('insérer un modèle', () => {
  const mine = async (name: string, kind: 'document' | 'database', content: unknown) => {
    await saveUserTemplate({ name, description: '', icon: null, kind, content });
    const all = await backend.getSetting<{ id: string; name: string }[]>('templates.user');
    return `user:${all!.find((m) => m.name === name)!.id}`;
  };
  const parent = async () => {
    const page = await backend.createPage({
      kind: 'document',
      parentId: null,
      title: 'Mère',
      icon: null,
    });
    useWorkspace.setState({ pages: await backend.listPages() });
    return page.id;
  };
  const doc = {
    type: 'doc',
    content: [{ ...paragraph('Ordre du jour'), attrs: { blockId: 'abc123' } }],
  };

  it('sous le bouton, sans l’identifiant de bloc et sans créer de page', async () => {
    const templateId = await mine('Réunion', 'document', doc);
    const pageId = await parent();
    const { editor } = await mountEditor([template({ templateId, place: 'here' })], { pageId });
    await open('Insérer');
    const [, inserted] = editor.getJSON().content!;
    expect(inserted.content).toEqual([{ type: 'text', text: 'Ordre du jour' }]);
    expect(inserted.attrs?.blockId ?? null).toBeNull();
    expect((await backend.listPages()).some((p) => p.parentId === pageId)).toBe(false);
  });

  it.each([
    ['choisie pour un document', 'document', doc, 'page'],
    ['obligée pour une base', 'database', { properties: [], rows: [], views: [] }, 'here'],
  ] as const)('dans une sous-page %s, avec son lien', async (_, kind, content, place) => {
    const templateId = await mine(`Modèle ${place}`, kind, content);
    const pageId = await parent();
    const { editor } = await mountEditor([template({ templateId, place })], { pageId });
    await open('Insérer');
    await settle(60);
    const child = (await backend.listPages()).find((p) => p.parentId === pageId);
    expect(child?.kind).toBe(kind);
    expect(editor.getJSON().content![1]).toMatchObject({
      type: 'pageLink',
      attrs: { pageId: child!.id },
    });
    expect(useWorkspace.getState().pages.some((p) => p.id === child!.id)).toBe(true);
  });

  it('dit que le modèle n’existe plus', async () => {
    const { editor } = await mountEditor([template({ templateId: 'user:parti' })]);
    const before = editor.getJSON();
    await open('Insérer');
    expect(toasts()[0]).toContain('n’existe plus');
    expect(editor.getJSON()).toEqual(before);
  });
});
