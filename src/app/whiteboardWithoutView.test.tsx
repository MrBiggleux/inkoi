// Version publiée avec le lot W1.1 de l'ADR 0023 seul : le cœur connaît le tableau blanc (type,
// rangement par régions, fusion, synchronisation), l'interface n'en a aucune vue avant le lot
// W1.2. Ces essais fixent ce que fait alors l'interface :
//
// - rien ne propose de créer un tableau, et l'application n'en crée aucun au premier lancement ;
// - un tableau reçu d'un appareil plus récent ou d'une archive s'ouvre sans erreur, sans éditeur,
//   et rien n'est lu ni réécrit de son contenu ;
// - dans l'arbre, il a son nom et son icône, et son menu ne propose ni copie, ni export, ni modèle ;
// - la duplication est refusée ; la recherche le trouve par son texte.
//
// À retirer ou à retourner par le lot W1.2, avec la ligne `whiteboard: 0` de `DRAWN_SCHEMAS`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { MotionGlobalConfig } from 'motion/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const at = '2026-12-08T08:00:00.000Z';
/** Un tableau reçu, tel que le cœur le rend à l'ouverture : l'enveloppe et le résumé des régions. */
const received = {
  id: 'recu',
  kind: 'whiteboard',
  title: 'Atelier reçu',
  icon: null,
  parentId: null,
  position: 0,
  updatedAt: at,
  createdAt: at,
  cover: null,
  schema: 1,
  content: {
    schema: 1,
    background: 'dots',
    items: [
      { id: 'c1', type: 'frame', z: 'a0', x: 0, y: 0, width: 800, height: 400, title: 'Cadre' },
    ],
    regions: [{ rx: 0, ry: 0, count: 3, bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 } }],
  },
};
const calls = vi.hoisted(() => ({
  getPage: vi.fn(),
  createPage: vi.fn(),
  updatePage: vi.fn(),
  saveDoc: vi.fn(),
  mergeDocUpdate: vi.fn(),
  writeWhiteboard: vi.fn(),
  getWhiteboardRegions: vi.fn(),
}));

vi.mock('@/lib/backend/demo', async (original) => {
  const actual = await original<typeof import('@/lib/backend/demo')>();
  calls.getPage.mockImplementation(async () => structuredClone(received));
  return {
    ...actual,
    demoBackend: {
      ...actual.demoBackend,
      ...calls,
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { KIND_INFO, kindInfo } from '@/components/kinds';
import { PageIcon } from '@/components/PageIcon';
import { exportFormatsFor } from '@/features/export';
import { SmartFolderDialog } from '@/features/smartFolders/SmartFolderDialog';
import type { TemplatePage } from '@/features/templates/builders';
import { TEMPLATES } from '@/features/templates/catalog';
import { listUsableTemplates, listUserTemplates } from '@/features/templates/userTemplates';
import { backend } from '@/lib/backend';
import {
  currentSchema,
  drawnSchema,
  hasView,
  isReadOnlyPage,
  isWritableByCore,
} from '@/lib/pageKinds';
import type { PageSummary } from '@/lib/types';
import { openSearchHit, useSearchTarget } from '@/store/searchTarget';
import { useSmartFolders } from '@/store/smartFolders';
import { pageViewStates, useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CommandPalette } from './CommandPalette';
import { NewPageMenu } from './NewPageMenu';
import { PageMenu } from './PageMenu';
import { PageView } from './PageView';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = {
  id: 'recu',
  kind: 'whiteboard',
  title: 'Atelier reçu',
  icon: null,
  parentId: null,
  position: 0,
  updatedAt: at,
  spaceId: 'personal',
} as PageSummary;
const name = KIND_INFO.whiteboard.label;

let host: HTMLElement;
let unmount: () => void = () => undefined;
const wait = (ms = 30) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until(test: () => unknown, label: string) {
  for (let i = 0; i < 80; i++) {
    if (test()) return;
    await wait(25);
  }
  throw new Error(`jamais : ${label}`);
}
async function render(node: React.ReactNode) {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(node));
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  pageViewStates.clear();
  useUiStore.setState({ openRow: null, view: 'page', dialog: null });
  useToasts.setState({ toasts: [] });
  useTabs.setState({ tabs: [], closed: [], ready: false });
  useWorkspace.setState({ pages: [summary], currentId: null, currentRowId: null, revisions: {} });
  for (const call of Object.values(calls)) call.mockClear();
  document.body.replaceChildren();
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
});

afterEach(() => {
  unmount();
  unmount = () => undefined;
  act(() => useUiStore.getState().setPaletteOpen(false));
  MotionGlobalConfig.skipAnimations = false;
});

describe('tableau blanc avant sa vue : le type', () => {
  it('est connu du cœur, sans vue dans l’interface', () => {
    expect(isWritableByCore({ kind: 'whiteboard', schema: 1 })).toBe(true);
    expect([currentSchema('whiteboard'), drawnSchema('whiteboard')]).toEqual([1, 0]);
    expect(hasView('whiteboard')).toBe(false);
    expect(isReadOnlyPage({ kind: 'whiteboard', schema: 1 })).toBe(true);
    // Les autres types gardent leur vue ; un type inconnu n'en a pas.
    for (const kind of Object.keys(KIND_INFO)) expect(hasView(kind)).toBe(kind !== 'whiteboard');
    expect(hasView('slides')).toBe(false);
    // Son nom et son icône sont les siens, pas ceux d'un type inconnu.
    expect(kindInfo('whiteboard')).toBe(KIND_INFO.whiteboard);
    expect(name).toBe('Tableau blanc');
    expect(kindInfo('whiteboard').icon).not.toBe(kindInfo('slides').icon);
    expect(exportFormatsFor('whiteboard')).toEqual([]);
  });
});

describe('tableau blanc avant sa vue : rien ne propose d’en créer', () => {
  /** Fichiers de l'interface, hors essais et hors types générés. */
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : [];
    });
  }

  it('aucun fichier de l’interface ne nomme le type, hors ceux qui le rangent ou le refusent', () => {
    const root = resolve(process.cwd(), 'src');
    // Le type écrit comme une valeur (`'whiteboard'`) ou comme une clé (`whiteboard:`, hors
    // déclaration d'une variable de ce nom), ou une liste tirée de tous les types connus : ce
    // qui pourrait le proposer sans le nommer.
    const names =
      /['"`]whiteboard['"`]|(?<!const )\bwhiteboard\s*:|\bPAGE_KINDS\b|Object\.keys\((?:KIND_INFO|ICONS)\)/;
    const found = sources(root)
      .filter((path) => names.test(readFileSync(path, 'utf8')))
      .map((path) => relative(root, path).replaceAll('\\', '/'))
      .sort();
    expect(found).toEqual([
      // Nom et icône du type, dans les trois langues.
      'components/kinds.ts',
      // Mot-clé de recherche du bloc diagramme (« / »), pas un type de page.
      'features/editor/slashCommands.tsx',
      // Aucun format d'export.
      'features/export/index.ts',
      // Filtre des dossiers intelligents : les types sans vue en sont retirés (`hasView`).
      'features/smartFolders/SmartFolderDialog.tsx',
      // Tableau d'exemple du moteur de démonstration, créé en démo seulement.
      'features/whiteboard/samples.ts',
      'i18n/locales/en/pages.ts',
      'i18n/locales/en/samples.ts',
      // Textes du prototype mesuré du lot W1.0 (fenêtre à part, hors de l'application).
      'i18n/locales/en/whiteboard.ts',
      'i18n/locales/fr/pages.ts',
      'i18n/locales/fr/samples.ts',
      'i18n/locales/sr/pages.ts',
      'i18n/locales/sr/samples.ts',
      'i18n/locales/sr/whiteboard.ts',
      // Moteur de démonstration : mêmes réponses que le cœur.
      'lib/backend/demo.ts',
      // Types générés depuis le cœur.
      'lib/generated/core.ts',
      // `DRAWN_SCHEMAS` : le type n'a pas de vue.
      'lib/pageKinds.ts',
      // Texte cherché, pour le moteur de démonstration.
      'lib/searchText.ts',
    ]);
  });

  it('ni le menu « Nouveau », ni la palette, ni les modèles', async () => {
    const anchor = document.body.appendChild(document.createElement('button'));
    await render(<NewPageMenu anchor={anchor} onClose={() => undefined} />);
    const offered = [...document.querySelectorAll('.new-page-menu .menu-item strong')].map(
      (label) => label.textContent,
    );
    expect(offered).toContain(KIND_INFO.document.label);
    expect(offered).not.toContain(name);
    unmount();

    await render(<CommandPalette />);
    act(() => useUiStore.getState().setPaletteOpen(true));
    const input = document.querySelector<HTMLInputElement>('.palette input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = (text: string) =>
      act(() => {
        setValue.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const commands = () =>
      [...document.querySelectorAll('.palette .palette-label')].map((option) =>
        (option.textContent ?? '').toLowerCase(),
      );
    // La palette propose bien de créer les autres types : la saisie d'essai porte.
    type(KIND_INFO.diagram.label);
    expect(commands().some((label) => label.includes(KIND_INFO.diagram.label.toLowerCase()))).toBe(
      true,
    );
    type(name);
    // Seule la page reçue porte ce nom-là ; aucune commande de création.
    expect(commands().filter((label) => label.includes(name.toLowerCase()))).toEqual([]);

    const kinds = (page: TemplatePage): string[] => [
      page.kind,
      ...(page.children ?? []).flatMap(kinds),
    ];
    expect(TEMPLATES.map((template) => template.kind)).not.toContain('whiteboard');
    expect(TEMPLATES.flatMap((template) => kinds(template.build()))).not.toContain('whiteboard');
  });

  it('un modèle de tableau venu d’une version plus récente est gardé, pas proposé', async () => {
    const stored = [
      {
        id: 'a',
        name: 'Note',
        description: '',
        icon: null,
        kind: 'document',
        content: null,
        createdAt: at,
      },
      {
        id: 'b',
        name: 'Atelier',
        description: '',
        icon: null,
        kind: 'whiteboard',
        content: null,
        createdAt: at,
      },
      {
        id: 'c',
        name: 'Futur',
        description: '',
        icon: null,
        kind: 'slides',
        content: null,
        createdAt: at,
      },
    ];
    vi.mocked(backend.getSetting).mockResolvedValue(stored);
    expect((await listUsableTemplates()).map((template) => template.id)).toEqual(['a']);
    expect(await listUserTemplates()).toHaveLength(3);
    vi.mocked(backend.getSetting).mockResolvedValue(null);
  });
});

describe('tableau blanc avant sa vue : une page reçue', () => {
  it('s’ouvre sans erreur ni éditeur, et rien n’est lu ni réécrit de son contenu', async () => {
    useWorkspace.setState({ currentId: 'recu' });
    await useTabs.getState().load();
    await render(<PageView />);
    await until(() => host.querySelector('.page-readonly'), 'l’avis de lecture seule');
    await wait(100);
    const notice = host.querySelector('.page-readonly')!.textContent ?? '';
    // L'avis d'une page créée par une version plus récente, qui nomme le type.
    expect(notice).toContain(name.toLowerCase());
    expect(host.querySelector('.page-failure-box:not(.page-readonly)')).toBeNull();
    // Ni aperçu, ni attente d'un aperçu, ni éditeur d'aucune sorte.
    expect(host.querySelector('iframe, .loading-bar, canvas, [contenteditable="true"]')).toBeNull();
    expect(calls.getWhiteboardRegions).not.toHaveBeenCalled();
    for (const write of ['updatePage', 'saveDoc', 'mergeDocUpdate', 'writeWhiteboard'] as const)
      expect(calls[write], write).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('a son nom et son icône dans l’arbre, et un menu sans copie, export ni modèle', async () => {
    await render(<PageIcon kind="whiteboard" icon={null} />);
    expect(host.querySelector('.kind-icon.kind-whiteboard')).not.toBeNull();
    unmount();

    const labels = async (page: PageSummary) => {
      const anchor = document.body.appendChild(document.createElement('button'));
      await render(
        <PageMenu
          page={page}
          anchor={anchor}
          onClose={() => undefined}
          tree={{ addInside: () => undefined } as never}
        />,
      );
      const found = [...document.querySelectorAll('.menu-item')].map(
        (item) => item.textContent ?? '',
      );
      unmount();
      return found;
    };
    const { t } = await import('@/i18n');
    const refused = [
      t('shell.pageMenu.duplicate'),
      t('shell.pageMenu.export'),
      t('shell.pageMenu.print'),
      t('shell.pageMenu.saveTemplate'),
      t('shell.pageMenu.newInside'),
      t('library.cover.edit'),
    ];
    const board = await labels(summary);
    for (const label of refused) expect(board, label).not.toContain(label);
    // Renommer, déplacer, mettre à la corbeille, voir les versions : toujours là.
    expect(board).toContain(t('shell.pageMenu.versions'));
    // Le même menu, pour un document, propose tout cela : l'essai regarde les bons libellés.
    const document_ = await labels({ ...summary, id: 'doc', kind: 'document' });
    for (const label of refused) expect(document_, label).toContain(label);
  });

  it('ne se duplique pas', async () => {
    const copy = await useWorkspace.getState().duplicate('recu');
    expect(copy.id).toBe('recu');
    expect(calls.createPage).not.toHaveBeenCalled();
    expect(calls.updatePage).not.toHaveBeenCalled();
    expect(calls.getWhiteboardRegions).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toHaveLength(1);
    expect(useWorkspace.getState().pages).toEqual([summary]);
  });

  it('n’est pas un type que l’on filtre dans un dossier intelligent', async () => {
    useSmartFolders.setState({ editing: 'new' });
    await render(<SmartFolderDialog />);
    await until(() => document.querySelector('.smart-chips .chip'), 'les types du filtre');
    const kinds = [...document.querySelectorAll('.smart-chips')][0];
    const chips = [...kinds.querySelectorAll('.chip')].map((chip) => chip.textContent?.trim());
    expect(chips).toContain(KIND_INFO.document.label);
    expect(chips).toContain(KIND_INFO.diagram.label);
    expect(chips).not.toContain(name);
    await act(async () => useSmartFolders.getState().edit(null));
  });

  it('se trouve par son texte : le résultat ouvre la page, sans viser de bloc', async () => {
    // Le cœur indexe les textes d'un tableau (`w:<objet>`) ; la recherche les rend comme tout
    // autre passage. Sans vue, il n'y a rien à montrer dans la page : elle s'ouvre, c'est tout.
    openSearchHit({ pageId: 'recu', spaceId: 'personal', block: 'w:n1', snippet: 'Idée' });
    expect(useWorkspace.getState().currentId).toBe('recu');
    expect(useSearchTarget.getState().target).toBeNull();
    expect(useUiStore.getState().openRow).toBeNull();
    await render(<PageView />);
    await until(() => host.querySelector('.page-readonly'), 'l’avis de lecture seule');
    expect(calls.getWhiteboardRegions).not.toHaveBeenCalled();
  });
});
