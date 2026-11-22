/**
 * Bullet journal (#113) : la saisie rapide à puces (« rapid logging »). Chaque entrée a une
 * sorte (tâche •, événement ○, note –), un état (une tâche faite ×, migrée >, planifiée <, une
 * entrée abandonnée barrée) et un signe facultatif (priorité ✱, inspiration !). Logique pure,
 * testée (`bullets.test.ts`) ; le nœud de l'éditeur est `features/editor/bulletJournal.ts`.
 */

export const BULLET_KINDS = ['task', 'event', 'note'] as const;
export type BulletKind = (typeof BULLET_KINDS)[number];

export const BULLET_STATES = ['open', 'done', 'migrated', 'scheduled', 'cancelled'] as const;
export type BulletState = (typeof BULLET_STATES)[number];

export const BULLET_MARKS = ['none', 'priority', 'inspiration'] as const;
export type BulletMark = (typeof BULLET_MARKS)[number];

export interface Bullet {
  kind: BulletKind;
  state: BulletState;
  mark: BulletMark;
}

export const DEFAULT_BULLET: Bullet = { kind: 'task', state: 'open', mark: 'none' };

const pick = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;

/** Attributs d'une entrée lus tels quels : valeurs inconnues ramenées au défaut. */
export function readBullet(attrs: Record<string, unknown> | null | undefined): Bullet {
  const kind = pick(BULLET_KINDS, attrs?.kind, 'task');
  let state = pick(BULLET_STATES, attrs?.state, 'open');
  // Seule une tâche se fait, se migre ou se planifie ; tout s'abandonne.
  if (kind !== 'task' && state !== 'cancelled') state = 'open';
  return { kind, state, mark: pick(BULLET_MARKS, attrs?.mark, 'none') };
}

/** Signe dessiné à gauche de l'entrée. */
export function bulletSign({ kind, state }: Bullet): string {
  if (kind === 'event') return '○';
  if (kind === 'note') return '–';
  switch (state) {
    case 'done':
      return '×';
    case 'migrated':
      return '>';
    case 'scheduled':
      return '<';
    default:
      return '•';
  }
}

/** Signe de la marge (priorité, inspiration), vide sans signe. */
export const markSign = (mark: BulletMark) =>
  mark === 'priority' ? '✱' : mark === 'inspiration' ? '!' : '';

/** Change l'état : le même état une seconde fois rend l'entrée ouverte. Une note ou un
 * événement ne connaît que « abandonné ». */
export function withState(bullet: Bullet, state: BulletState): Bullet {
  if (bullet.kind !== 'task' && state !== 'cancelled' && state !== 'open') return bullet;
  return { ...bullet, state: bullet.state === state ? 'open' : state };
}

/** Change la sorte ; un état propre aux tâches redevient « ouvert ». */
export function withKind(bullet: Bullet, kind: BulletKind): Bullet {
  return readBullet({ ...bullet, kind });
}

/** Ajoute ou retire un signe de marge. */
export const withMark = (bullet: Bullet, mark: BulletMark): Bullet => ({
  ...bullet,
  mark: bullet.mark === mark ? 'none' : mark,
});

/** Clic sur le signe : une tâche se fait et se défait ; ailleurs, rien. */
export const clicked = (bullet: Bullet): Bullet =>
  bullet.kind === 'task' ? withState(bullet, 'done') : bullet;

/** Préfixe d'une entrée en texte (Markdown, exports) : signe de marge puis signe. */
export function bulletPrefix(bullet: Bullet): string {
  const mark = markSign(bullet.mark);
  return `${mark ? `${mark} ` : ''}${bulletSign(bullet)} `;
}
