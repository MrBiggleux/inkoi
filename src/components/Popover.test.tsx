// Menus et popovers de l'application : refermés avec le focus, ils le rendent à leur bouton
// (docs/UI.md §4), et une fenêtre ouverte depuis une de leurs entrées aussi.
import { MotionGlobalConfig } from 'motion/react';
import { act, StrictMode, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Modal } from '@/bestiaire/Modal';
import { Popover, useAnchor } from './Popover';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

/** Bouton « Menu » et son popover : une entrée qui ne fait que le refermer, une qui ouvre une fenêtre. */
function Menu({ field = false, children }: { field?: boolean; children?: ReactNode }) {
  const menu = useAnchor();
  const [dialog, setDialog] = useState(false);
  return (
    <>
      <button id="trigger" onClick={menu.toggle}>
        Menu
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close}>
        {field && <input id="search" autoFocus />}
        <button id="copy" onClick={menu.close}>
          Copier
        </button>
        <button
          id="move"
          onClick={() => {
            menu.close();
            setDialog(true);
          }}
        >
          Déplacer vers…
        </button>
        {children}
      </Popover>
      <Modal open={dialog} onClose={() => setDialog(false)} title="Déplacer" closeLabel="Fermer">
        <input id="target" autoFocus />
      </Modal>
    </>
  );
}

function mount(node: ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(node));
}
/** Laisse passer une image et les tâches en attente (focus rendu un instant après la fermeture). */
const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
const el = (id: string) => document.getElementById(id) as HTMLElement;
const popover = () => document.querySelector('.popover');
async function openMenu() {
  el('trigger').focus();
  act(() => el('trigger').click());
  await settle();
}
async function click(id: string) {
  el(id).focus();
  act(() => el(id).click());
  await settle();
}
async function escape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
  act(() => void document.activeElement!.dispatchEvent(event));
  await settle();
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  document.body.replaceChildren();
});
afterEach(() => {
  act(() => root.unmount());
  MotionGlobalConfig.skipAnimations = false;
});

describe('popover : focus rendu à son bouton', () => {
  it('entrée choisie : le menu se ferme, le focus revient au bouton', async () => {
    mount(<Menu />);
    await openMenu();
    await click('copy');
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(el('trigger'));
  });

  it('Échap depuis une entrée : de même', async () => {
    mount(<Menu />);
    await openMenu();
    el('copy').focus();
    await escape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(el('trigger'));
  });

  it('entrée cliquée sans prendre le focus (WebKit sous macOS) : de même', async () => {
    mount(<Menu />);
    // Le bouton cliqué n'a pas le focus, et l'entrée cliquée non plus.
    el('trigger').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    act(() => el('trigger').click());
    await settle();
    el('copy').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    act(() => el('copy').click());
    await settle();
    expect(document.activeElement).toBe(el('trigger'));
  });

  it('clic ailleurs sur un champ : le focus reste au champ cliqué', async () => {
    mount(<Menu />);
    const elsewhere = document.body.appendChild(document.createElement('input'));
    await openMenu();
    el('copy').focus();
    act(() => {
      elsewhere.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      elsewhere.focus();
    });
    await settle();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('ouvert sans que l’on y entre (survol), puis refermé : il ne prend le focus à personne', async () => {
    function Hover() {
      const [anchor, setAnchor] = useState<HTMLElement | null>(null);
      return (
        <>
          <button id="trigger" onMouseEnter={(e) => setAnchor(e.currentTarget)}>
            Sous-menu
          </button>
          <button id="shut" onClick={() => setAnchor(null)} />
          <Popover anchor={anchor} onClose={() => setAnchor(null)}>
            <button id="copy">Copier</button>
          </Popover>
        </>
      );
    }
    mount(<Hover />);
    act(() => void el('trigger').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await settle();
    expect(popover()).not.toBeNull();
    act(() => el('shut').click());
    await settle();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('effets rejoués (mode strict) : un champ `autoFocus` du popover garde le focus à l’ouverture', async () => {
    mount(
      <StrictMode>
        <Menu field />
      </StrictMode>,
    );
    await openMenu();
    expect(document.activeElement).toBe(el('search'));
    await escape();
    expect(document.activeElement).toBe(el('trigger'));
  });
});

describe('fenêtre ouverte depuis une entrée de menu', () => {
  it.each([false, true])(
    'refermée, elle rend le focus au bouton du menu (mode strict : %s)',
    async (strict) => {
      mount(strict ? <StrictMode>{<Menu />}</StrictMode> : <Menu />);
      await openMenu();
      await click('move');
      expect(popover()).toBeNull();
      expect(document.activeElement).toBe(el('target'));
      await escape();
      expect(document.activeElement).toBe(el('trigger'));
    },
  );
});

describe('popover ouvert à un point (clic droit dans le vide)', () => {
  /** Menu sans bouton : son ancre est un point de l'écran, qui disparaît avec lui. */
  function AreaMenu() {
    const [point, setPoint] = useState(false);
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [dialog, setDialog] = useState(false);
    return (
      <>
        <div id="row" tabIndex={0} />
        <button id="area" onClick={() => setPoint(true)} />
        {point && <span ref={setAnchor} aria-hidden />}
        <Popover anchor={point ? anchor : null} onClose={() => setPoint(false)}>
          <button id="copy" onClick={() => setPoint(false)}>
            Tout déplier
          </button>
          <button
            id="move"
            onClick={() => {
              setPoint(false);
              setDialog(true);
            }}
          >
            Nouvel espace…
          </button>
        </Popover>
        <Modal open={dialog} onClose={() => setDialog(false)} title="Espace" closeLabel="Fermer">
          <input id="target" autoFocus />
        </Modal>
      </>
    );
  }
  /** Ouvre le menu alors que la ligne courante a le focus, comme l'arbre des pages le fait. */
  async function openArea() {
    el('row').focus();
    act(() => el('area').click());
    await settle();
  }

  it('entrée choisie : le focus revient à l’élément qui l’avait à l’ouverture', async () => {
    mount(<AreaMenu />);
    await openArea();
    expect(document.activeElement).toBe(el('row'));
    await click('copy');
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(el('row'));
  });

  it('fenêtre ouverte par une entrée : refermée, elle le rend au même élément', async () => {
    mount(<AreaMenu />);
    await openArea();
    await click('move');
    expect(document.activeElement).toBe(el('target'));
    await escape();
    expect(document.activeElement).toBe(el('row'));
  });
});

describe('popover monté à l’ouverture, effets rejoués (mode strict)', () => {
  function Mounted() {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    return (
      <>
        <button id="trigger" onClick={(e) => setAnchor(e.currentTarget)}>
          Chercher
        </button>
        {anchor && (
          <Popover anchor={anchor} onClose={() => setAnchor(null)}>
            <input id="search" autoFocus />
          </Popover>
        )}
      </>
    );
  }

  it('son champ `autoFocus` garde le focus, puis Échap le rend au bouton', async () => {
    mount(
      <StrictMode>
        <Mounted />
      </StrictMode>,
    );
    await openMenu();
    expect(document.activeElement).toBe(el('search'));
    await escape();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(el('trigger'));
  });
});

describe('popover dont le contenu grandit après l’ouverture', () => {
  // Une vue qui change (menu d'un encadré → toutes les icônes) ou une liste chargée ensuite :
  // le popover doit rester dans la fenêtre, pas sortir par le bas.
  let observers: (() => void)[] = [];
  let height = 100;
  const original = globalThis.ResizeObserver;
  const rect = (top: number, h: number) =>
    ({
      top,
      bottom: top + h,
      left: 10,
      right: 210,
      width: 200,
      height: h,
      x: 10,
      y: top,
    }) as DOMRect;
  beforeEach(() => {
    observers = [];
    height = 100;
    globalThis.ResizeObserver = class {
      constructor(private callback: () => void) {}
      observe() {
        observers.push(this.callback);
      }
      unobserve() {}
      disconnect() {
        observers = observers.filter((o) => o !== this.callback);
      }
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => {
    globalThis.ResizeObserver = original;
  });

  it('le côté choisi est oublié à la fermeture : rouvert ailleurs, il reprend sa place', async () => {
    mount(<Menu />);
    let anchorTop = 600;
    el('trigger').getBoundingClientRect = () => rect(anchorTop, 20);
    const proto = HTMLDivElement.prototype;
    const measure = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLDivElement) {
      return this.classList.contains('popover') ? rect(0, height) : measure.call(this);
    };
    try {
      height = 400;
      await openMenu();
      // Pas de place dessous : au-dessus du bouton.
      expect(popover()!.getAttribute('style')).toContain('top: 194px');
      await escape();
      expect(popover()).toBeNull();
      // La page a défilé : le bouton est en haut, toute la place est dessous.
      anchorTop = 100;
      await openMenu();
      expect(popover()!.getAttribute('style')).toContain('top: 126px');
    } finally {
      proto.getBoundingClientRect = measure;
    }
  });

  it('ouvert sous son bouton, il y reste en rapetissant', async () => {
    mount(<Menu />);
    el('trigger').getBoundingClientRect = () => rect(100, 20);
    const proto = HTMLDivElement.prototype;
    const measure = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLDivElement) {
      return this.classList.contains('popover') ? rect(0, height) : measure.call(this);
    };
    try {
      height = 300;
      await openMenu();
      expect(popover()!.getAttribute('style')).toContain('top: 126px');
      height = 50;
      act(() => observers.forEach((o) => o()));
      expect(popover()!.getAttribute('style')).toContain('top: 126px');
    } finally {
      proto.getBoundingClientRect = measure;
    }
  });

  it('se replace quand sa taille change', async () => {
    mount(<Menu />);
    el('trigger').getBoundingClientRect = () => rect(600, 20);
    const proto = HTMLDivElement.prototype;
    const measure = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLDivElement) {
      return this.classList.contains('popover') ? rect(0, height) : measure.call(this);
    };
    try {
      await openMenu();
      // Sous le bouton tant qu'il y a la place.
      expect(popover()!.getAttribute('style')).toContain('top: 626px');
      height = 400;
      act(() => observers.forEach((o) => o()));
      // Plus de place dessous : au-dessus du bouton, entier dans la fenêtre.
      expect(popover()!.getAttribute('style')).toContain('top: 194px');
      // Il rapetisse (recherche) : il reste au-dessus, collé au bouton par le bas, sans sauter
      // de l'autre côté.
      height = 100;
      act(() => observers.forEach((o) => o()));
      expect(popover()!.getAttribute('style')).toContain('top: 494px');
      height = 400;
      act(() => observers.forEach((o) => o()));
      expect(popover()!.getAttribute('style')).toContain('top: 194px');
      expect(observers.length).toBe(1);
      act(() => root.unmount());
      expect(observers.length).toBe(0);
    } finally {
      proto.getBoundingClientRect = measure;
    }
  });
});
