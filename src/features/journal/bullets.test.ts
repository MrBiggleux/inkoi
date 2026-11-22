import { describe, expect, it } from 'vitest';
import {
  bulletPrefix,
  bulletSign,
  clicked,
  readBullet,
  withKind,
  withMark,
  withState,
} from './bullets';

describe('bullet journal (#113)', () => {
  it('signes : tâche, événement, note et les états d’une tâche', () => {
    const task = readBullet({});
    expect(bulletSign(task)).toBe('•');
    expect(bulletSign(withState(task, 'done'))).toBe('×');
    expect(bulletSign(withState(task, 'migrated'))).toBe('>');
    expect(bulletSign(withState(task, 'scheduled'))).toBe('<');
    expect(bulletSign(readBullet({ kind: 'event' }))).toBe('○');
    expect(bulletSign(readBullet({ kind: 'note' }))).toBe('–');
  });

  it('lecture : valeurs inconnues au défaut, état de tâche retiré ailleurs', () => {
    expect(readBullet({ kind: 'x', state: 'y', mark: 'z' })).toEqual({
      kind: 'task',
      state: 'open',
      mark: 'none',
    });
    expect(readBullet({ kind: 'note', state: 'done' }).state).toBe('open');
    expect(readBullet({ kind: 'event', state: 'cancelled' }).state).toBe('cancelled');
  });

  it('états : bascule, et un événement ne se fait pas', () => {
    const task = readBullet({});
    const done = withState(task, 'done');
    expect(withState(done, 'done').state).toBe('open');
    expect(withState(done, 'migrated').state).toBe('migrated');
    const event = readBullet({ kind: 'event' });
    expect(withState(event, 'done')).toEqual(event);
    expect(withState(event, 'cancelled').state).toBe('cancelled');
    expect(clicked(task).state).toBe('done');
    expect(clicked(event)).toEqual(event);
  });

  it('sorte et signes de marge', () => {
    const migrated = withState(readBullet({}), 'migrated');
    expect(withKind(migrated, 'note')).toEqual({ kind: 'note', state: 'open', mark: 'none' });
    const urgent = withMark(readBullet({}), 'priority');
    expect(urgent.mark).toBe('priority');
    expect(withMark(urgent, 'priority').mark).toBe('none');
    expect(withMark(urgent, 'inspiration').mark).toBe('inspiration');
    expect(bulletPrefix(urgent)).toBe('✱ • ');
    expect(bulletPrefix(readBullet({ kind: 'event' }))).toBe('○ ');
  });
});
