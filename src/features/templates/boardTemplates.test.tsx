// Modèles de tableau blanc dans le catalogue (ADR 0023 § 8, lot W1.8), devant le moteur de
// démonstration : les quatre entrées en tête, leur aperçu tiré du contenu, la recherche par nom
// dans les trois langues, le clavier, la page créée ; puis « Enregistrer comme modèle » sur un
// tableau, aller et retour, sans rien perdre.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFullPage } from '@/features/export/fullPage';
import { BOARD_TEMPLATES } from '@/features/whiteboard/activeBoard';
import { readItems } from '@/features/whiteboard/model';
import { boardTemplate } from '@/features/whiteboard/templates';
import { describeError, LANGUAGES, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import { weekdayNames } from '@/lib/weekdays';
import { useLanguageStore } from '@/store/language';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { TEMPLATES } from './catalog';
import { instantiate } from './instantiate';
import { SaveTemplateDialog } from './SaveTemplateDialog';
import { TemplateBrowser } from './TemplateBrowser';
import { listUsableTemplates, saveUserTemplate } from './userTemplates';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const wait = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const settle = async (rounds = 4) => {
  for (let i = 0; i < rounds; i++) await wait();
};
const cards = () => [...document.querySelectorAll<HTMLElement>('.tpl-card')];
const names = () =>
  cards().map((card) => card.querySelector('.tpl-body strong')!.lastChild!.textContent!.trim());
const search = () => document.querySelector<HTMLInputElement>('.templates-main .search input')!;
function type(value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(search(), value);
    search().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function openCatalog() {
  await act(async () => root.render(<TemplateBrowser />));
  await settle();
}
type Raw = Record<string, unknown> & { id: string; z: string; type: string };
const itemsOf = async (id: string) =>
  ((await getFullPage(id)).content as unknown as { items: Raw[] }).items;
const stacked = (items: Raw[]) => [...items].sort((a, b) => (a.z < b.z ? -1 : 1));
const boardNames = () => BOARD_TEMPLATES.map((id) => t(`templates.catalog.${id}.name`));

beforeEach(async () => {
  // jsdom ne l'a pas : l'ouverture d'une page demande la largeur de l'écran.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  localStorage.clear();
  useToasts.setState({ toasts: [] });
  useLanguageStore.setState({ language: 'fr' });
  await backend.setSetting('templates.user', []);
  useWorkspace.setState({ pages: await backend.listPages(), currentId: null });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  act(() => root.unmount());
  await wait();
  host.remove();
  document.body.replaceChildren();
  useLanguageStore.setState({ language: 'fr' });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('catalogue : les quatre modèles de tableau blanc', () => {
  it('en tête du catalogue, la rétrospective la première, dans les trois langues', () => {
    expect(TEMPLATES.slice(0, 4).map((template) => template.id)).toEqual([...BOARD_TEMPLATES]);
    const seen = new Map<string, Set<string>>();
    for (const { code } of LANGUAGES) {
      useLanguageStore.setState({ language: code });
      for (const template of TEMPLATES.slice(0, 4)) {
        expect(template.kind).toBe('whiteboard');
        for (const text of [template.name, template.description, ...template.features]) {
          expect(text.trim(), `${template.id} (${code})`).not.toBe('');
          // Une clé sans traduction s'afficherait telle quelle.
          expect(text).not.toMatch(/^templates\./);
        }
        const all = seen.get(template.id) ?? new Set();
        seen.set(template.id, all.add(template.description));
        // La page construite porte le nom du modèle, et son contenu de tableau.
        const page = template.build();
        expect(page.kind).toBe('whiteboard');
        expect(page.title).toBe(template.name);
        expect(readItems((page.content as { items: unknown[] }).items).objects).toHaveLength(
          boardTemplate(template.id as (typeof BOARD_TEMPLATES)[number]).length,
        );
      }
    }
    // Trois textes différents par modèle : aucune langue n'a gardé celui d'une autre.
    for (const [id, descriptions] of seen) expect(descriptions.size, id).toBe(3);
    // « Tableau blanc » en serbe latin : « Tabla ».
    useLanguageStore.setState({ language: 'sr' });
    expect(t('templates.catalog.semaineTableau.name')).toBe('Nedelja na tabli');
    expect(t('pages.kinds.whiteboard.label')).toBe('Tabla');
  });

  it('chaque carte montre l’aperçu de son contenu, et son type', async () => {
    await openCatalog();
    expect(names().slice(0, 4)).toEqual(boardNames());
    BOARD_TEMPLATES.forEach((id, index) => {
      const card = cards()[index];
      const objects = boardTemplate(id);
      const sketch = card.querySelector('svg.mini-whiteboard')!;
      // L'esquisse vient du modèle : autant de cadres et de post-its que lui.
      expect(sketch.querySelectorAll('rect.frame')).toHaveLength(
        objects.filter((object) => object.kind === 'frame').length,
      );
      expect(sketch.querySelectorAll('rect.note')).toHaveLength(
        objects.filter((object) => object.kind === 'note').length,
      );
      // Aucune couleur écrite dans l'aperçu : des jetons du thème seulement.
      expect(sketch.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
      for (const note of sketch.querySelectorAll<SVGElement>('rect.note'))
        expect(note.style.getPropertyValue('--sketch-hue')).toMatch(/^var\(--hue-[a-z]+\)$/);
      expect(card.querySelector('.kind-pill-label')!.textContent).toBe('Tableau blanc');
    });
    // À l'ouverture, le focus est dans la recherche, pas sur `<body>`.
    expect(document.activeElement).toBe(search());
  });

  it('recherche par nom, dans les trois langues, sans accents ni casse', async () => {
    await openCatalog();
    for (const { code } of LANGUAGES) {
      act(() => useLanguageStore.setState({ language: code }));
      for (const id of BOARD_TEMPLATES) {
        const name = t(`templates.catalog.${id}.name`);
        type(name);
        expect(names(), `${name} (${code})`).toEqual([name]);
        // Tapé au clavier : sans accents, en majuscules, apostrophe droite.
        type(
          name
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace('’', "'")
            .toUpperCase(),
        );
        expect(names(), `${name} (${code}, sans accents)`).toEqual([name]);
      }
      // Par le type de la page : les modèles de tableau, et eux d'abord.
      type(t('pages.kinds.whiteboard.label'));
      expect(names().slice(0, 4), code).toEqual(boardNames());
    }
    type('');
    expect(names().length).toBe(TEMPLATES.length);
  });

  it('au clavier : une carte est un bouton, Entrée crée la page et l’ouvre', async () => {
    await openCatalog();
    const card = cards()[1];
    expect(card.tagName).toBe('BUTTON');
    act(() => card.focus());
    expect(document.activeElement).toBe(card);
    // Entrée sur un bouton : le navigateur en fait un clic.
    await act(async () => card.click());
    await settle();
    expect(useUiStore.getState().templatesOpen).toBe(false);
    const page = useWorkspace
      .getState()
      .pages.find((p) => p.id === useWorkspace.getState().currentId)!;
    expect(page.kind).toBe('whiteboard');
    expect(page.title).toBe('Analyse SWOT');
    expect(useToasts.getState().toasts.map((toast) => toast.message)).toEqual([
      '« Analyse SWOT » créé',
    ]);
  });

  it('écriture refusée : dite, et la page reste ouverte, vide ; aucune promesse perdue', async () => {
    const refusal = new BackendError('whiteboardOutOfBounds', 'n1');
    vi.spyOn(backend, 'writeWhiteboard').mockRejectedValueOnce(refusal);
    const lost = vi.fn();
    process.on('unhandledRejection', lost);
    try {
      await openCatalog();
      await act(async () => cards()[1].click());
      await settle();
    } finally {
      process.off('unhandledRejection', lost);
    }
    expect(lost).not.toHaveBeenCalled();
    // Le refus seul : pas de « créé » à côté.
    expect(useToasts.getState().toasts.map(({ message, kind }) => [message, kind])).toEqual([
      [describeError(refusal), 'error'],
    ]);
    const { pages, currentId } = useWorkspace.getState();
    expect(pages.find((page) => page.id === currentId)?.title).toBe('Analyse SWOT');
    // Rien n'a été écrit : une page neuve, prête à remplir.
    expect((await getFullPage(currentId!)).content).toBeNull();
  });

  it('« Semaine » (document) : du lundi au vendredi, même si la semaine commence un dimanche', () => {
    const proto = Intl.Locale.prototype as unknown as Record<string, unknown>;
    const own = Object.getOwnPropertyDescriptor(proto, 'getWeekInfo');
    Object.defineProperty(proto, 'getWeekInfo', {
      configurable: true,
      value: () => ({ firstDay: 7 }),
    });
    try {
      expect(weekdayNames('fr-FR')[0]).toBe('Dimanche');
      const page = JSON.stringify(TEMPLATES.find((entry) => entry.id === 'semaine')!.build());
      expect(page.match(/Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche/g)).toEqual([
        'Lundi',
        'Mardi',
        'Mercredi',
        'Jeudi',
        'Vendredi',
      ]);
    } finally {
      if (own) Object.defineProperty(proto, 'getWeekInfo', own);
      else delete proto.getWeekInfo;
    }
  });
});

describe.each(BOARD_TEMPLATES)('page créée du modèle « %s »', (id) => {
  it('une page Tableau blanc, ses objets empilés dans l’ordre du modèle, ouverte une fois remplie', async () => {
    const template = TEMPLATES.find((entry) => entry.id === id)!;
    const write = vi.spyOn(backend, 'writeWhiteboard');
    const open = vi.spyOn(useWorkspace.getState(), 'open');
    const built = template.build();
    const page = await instantiate(built, null);
    expect(page.kind).toBe('whiteboard');
    expect(page.title).toBe(template.name);
    // Une seule écriture pour tout le modèle, et la page ne s'ouvre qu'après elle.
    expect(write).toHaveBeenCalledTimes(1);
    expect(open.mock.invocationCallOrder[0]).toBeGreaterThan(write.mock.invocationCallOrder[0]);
    expect(useWorkspace.getState().currentId).toBe(page.id);
    const items = await itemsOf(page.id);
    const source = (built.content as { items: Raw[] }).items;
    expect(stacked(items).map(({ z: _z, ...rest }) => rest)).toEqual(source);
    expect(((await getFullPage(page.id)).content as { background?: string }).background).toBe(
      'dots',
    );
    // Son texte se cherche, comme celui d'un tableau rempli à la main.
    const first = source.find((item) => item.type === 'frame')!.title as string;
    expect((await backend.searchPages(first)).some((hit) => hit.pageId === page.id)).toBe(true);
    // Deux pages du même modèle : rien de commun entre elles.
    const other = await instantiate(template.build(), null);
    const ids = [...items, ...(await itemsOf(other.id))].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('dans chaque langue, les textes de la page sont ceux de cette langue', async () => {
    const titles: string[] = [];
    for (const { code } of LANGUAGES) {
      useLanguageStore.setState({ language: code });
      const template = TEMPLATES.find((entry) => entry.id === id)!;
      const page = await instantiate(template.build(), null);
      expect(page.title).toBe(t(`templates.catalog.${id}.name`));
      const frames = (await itemsOf(page.id)).filter((item) => item.type === 'frame');
      titles.push(frames.map((frame) => frame.title).join('|'));
    }
    expect(new Set(titles).size).toBe(3);
  });
});

describe('« Enregistrer comme modèle » sur un tableau blanc', () => {
  // Un tableau de toutes les sortes : cadre, post-it, forme, texte, image (pièce jointe), encre,
  // connecteur, et un objet d'une version plus récente.
  const board = [
    { id: 'c1', type: 'frame', z: 'a0', x: -40, y: -40, width: 900, height: 600, title: 'Plan' },
    {
      id: 'n1',
      type: 'note',
      z: 'a1',
      x: 100,
      y: 100,
      width: 200,
      height: 200,
      text: 'Idée',
      hue: 'pink',
    },
    {
      id: 'f1',
      type: 'shape',
      z: 'a2',
      shape: 'rounded',
      x: 500,
      y: 100,
      width: 160,
      height: 90,
      text: 'Étape',
    },
    {
      id: 't1',
      type: 'text',
      z: 'a3',
      x: 6000,
      y: 300,
      width: 300,
      text: 'Loin',
      fontSize: 24,
      font: 'inter',
    },
    {
      id: 'i1',
      type: 'image',
      z: 'a4',
      ref: 'photo-de-l-atelier.jpg',
      x: 100,
      y: 700,
      width: 400,
      ratio: 0.75,
      rotate: 0,
    },
    {
      id: 's1',
      type: 'stroke',
      z: 'a5',
      tool: 'pen',
      color: 'currentColor',
      size: 4,
      points: [
        { x: -3000, y: 420, p: 0.5 },
        { x: -2960, y: 430, p: 0.6 },
      ],
    },
    {
      id: 'k1',
      type: 'connector',
      z: 'a6',
      from: { item: 'n1', side: 'right', point: { x: 300, y: 200 } },
      to: { item: 'f1', side: 'left', point: { x: 500, y: 145 } },
      path: 'curve',
      arrow: 'end',
      dashed: false,
      hue: null,
      label: 'mène à',
    },
    { id: 'x1', type: 'sticker', z: 'a7', x: 300, y: 300, width: 80, height: 80, glue: 7 },
  ];
  async function source() {
    const created = await backend.createPage({
      parentId: null,
      title: 'Atelier',
      kind: 'whiteboard',
    });
    await backend.updatePage(created.id, {
      content: { schema: 1, background: 'grid', items: board },
    });
    return created.id;
  }
  const byId = (a: Raw, b: Raw) => (a.id < b.id ? -1 : 1);

  it('aller et retour : objets, image, encre, connecteur et objet inconnu, à l’identique', async () => {
    const id = await source();
    const full = await getFullPage(id);
    const kept = (full.content as unknown as { items: Raw[] }).items;
    // La page complète, pas la page légère : les régions y sont (encre et objets de loin compris).
    expect(kept.map((item) => item.id).sort()).toEqual(board.map((item) => item.id).sort());
    // Par la fenêtre elle-même, comme depuis le menu de la page.
    await act(async () => root.render(<SaveTemplateDialog pageId={id} />));
    await settle();
    const submit = document.querySelector<HTMLButtonElement>('.modal-actions .btn.primary')!;
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    await settle();
    const [mine] = await listUsableTemplates();
    expect(mine.kind).toBe('whiteboard');
    const write = vi.spyOn(backend, 'writeWhiteboard');
    const page = await instantiate(
      { kind: mine.kind, title: mine.name, icon: mine.icon ?? undefined, content: mine.content },
      null,
    );
    // Le modèle porte son empilement : il s'écrit en entier, tel quel, sans repasser par le cœur
    // objet par objet (ses clés `z` seraient recalculées).
    expect(write).not.toHaveBeenCalled();
    const copy = await getFullPage(page.id);
    const items = (copy.content as unknown as { items: Raw[] }).items;
    expect([...items].sort(byId)).toEqual([...kept].sort(byId));
    expect((copy.content as { background?: string }).background).toBe('grid');
    // L'image est la même pièce jointe, par sa référence ; le connecteur relie les mêmes objets.
    expect(items.find((item) => item.id === 'i1')!.ref).toBe('photo-de-l-atelier.jpg');
    expect((copy.content as { lostEnds?: string[] }).lostEnds ?? []).toEqual([]);
    // Le tableau d'origine n'a pas bougé.
    expect([...(await itemsOf(id))].sort(byId)).toEqual([...kept].sort(byId));
  });

  it('carte « Mes modèles » : aperçu du tableau, trouvée par son type, ouverte au clavier', async () => {
    const full = await getFullPage(await source());
    await saveUserTemplate({
      name: 'Mon atelier',
      description: '',
      icon: null,
      kind: 'whiteboard',
      content: full.content,
    });
    await openCatalog();
    type('tableau blanc');
    expect(names()).toEqual([...boardNames(), 'Mon atelier']);
    const card = cards().at(-1)!;
    expect(card.querySelectorAll('svg.mini-whiteboard rect.frame')).toHaveLength(1);
    expect(card.querySelectorAll('svg.mini-whiteboard polyline.line').length).toBeGreaterThan(0);
    expect(card.getAttribute('role')).toBe('button');
    expect(card.tabIndex).toBe(0);
    // Entrée sur le bouton « supprimer » de la carte ne crée pas la page.
    const remove = card.querySelector<HTMLButtonElement>('button.icon-btn')!;
    expect(remove.getAttribute('aria-label')).toBe('Supprimer ce modèle');
    const before = (await backend.listPages()).length;
    const inner = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => void remove.dispatchEvent(inner));
    await settle();
    expect((await backend.listPages()).length).toBe(before);
    // Entrée sur la carte : la page est créée et ouverte.
    act(() => card.focus());
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => void card.dispatchEvent(enter));
    await settle();
    expect(enter.defaultPrevented).toBe(true);
    const page = useWorkspace
      .getState()
      .pages.find((p) => p.id === useWorkspace.getState().currentId)!;
    expect([page.kind, page.title]).toEqual(['whiteboard', 'Mon atelier']);
    expect(await itemsOf(page.id)).toHaveLength(board.length);
  });

  it('page qui attend son journal : la fenêtre dit que le modèle sera partiel', async () => {
    const id = await source();
    const awaits = vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(false);
    await act(async () => root.render(<SaveTemplateDialog pageId={id} />));
    await settle();
    expect(document.querySelector('.page-notice')).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    awaits.mockResolvedValue(true);
    await act(async () => root.render(<SaveTemplateDialog pageId={id} />));
    await settle();
    const notices = document.querySelectorAll('.page-notice');
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toContain('le modèle gardera ce qui est déjà arrivé ici');
    // Le focus est dans le nom à remplir.
    expect(document.activeElement).toBe(document.querySelector('.modal-body input'));
  });
});
