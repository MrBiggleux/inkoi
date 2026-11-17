import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNotifications } from './notifications';
import { toast } from './toasts';

afterEach(() => {
  useNotifications.getState().clear();
  vi.useRealTimers();
});

describe('centre de notifications (#73)', () => {
  it('garde chaque toast, le plus récent en tête', () => {
    toast('Thème importé', 'success');
    toast('Échec de la synchronisation', 'error');
    const items = useNotifications.getState().items;
    expect(items.map((n) => [n.kind, n.message, n.read])).toEqual([
      ['error', 'Échec de la synchronisation', false],
      ['success', 'Thème importé', false],
    ]);
  });

  it('compte une répétition rapprochée au lieu de l’ajouter', () => {
    vi.useFakeTimers();
    toast('Hors ligne', 'error');
    vi.advanceTimersByTime(2000);
    toast('Hors ligne', 'error');
    expect(useNotifications.getState().items).toHaveLength(1);
    expect(useNotifications.getState().items[0].count).toBe(2);
    // Plus tard : une nouvelle entrée.
    vi.advanceTimersByTime(20_000);
    toast('Hors ligne', 'error');
    expect(useNotifications.getState().items).toHaveLength(2);
  });

  it('marque tout comme lu, retire, et ne garde que les 100 dernières', () => {
    const { add, markAllRead, remove } = useNotifications.getState();
    for (let i = 0; i < 120; i++) add({ kind: 'info', message: `n${i}` });
    expect(useNotifications.getState().items).toHaveLength(100);
    expect(useNotifications.getState().items[0].message).toBe('n119');
    markAllRead();
    expect(useNotifications.getState().items.every((n) => n.read)).toBe(true);
    remove(useNotifications.getState().items[0].id);
    expect(useNotifications.getState().items[0].message).toBe('n118');
  });
});
