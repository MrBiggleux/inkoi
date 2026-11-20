import { beforeEach, describe, expect, it } from 'vitest';
import { createDemoBackend } from '@/lib/backend/demo';
import { recordingType } from '@/lib/recordings';
import { savePosition, savedPosition } from './playback';
import { formatDuration, level, micError } from './recorder';

describe('notes vocales (#321)', () => {
  beforeEach(() => localStorage.clear());

  it('durée et niveau du micro', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_400)).toBe('1:05');
    expect(formatDuration(3_723_000)).toBe('1:02:03');
    expect(level(new Uint8Array(512).fill(128))).toBe(0);
    expect(level(Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 255 : 0)))).toBe(1);
  });

  it('type d’enregistrement : Opus en WebM, sinon M4A', () => {
    expect(recordingType((type) => type.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(recordingType((type) => type === 'audio/mp4')).toBe('audio/mp4');
    expect(recordingType(() => false)).toBe('');
  });

  it('accès au micro refusé : message dédié', () => {
    expect(micError(new DOMException('x', 'NotAllowedError'))).toBe('denied');
    expect(micError(new DOMException('x', 'NotFoundError'))).toBe('missing');
    expect(micError(new Error('autre'))).toBe('other');
  });

  it('position de lecture gardée sur l’appareil', () => {
    expect(savedPosition('a.webm')).toBe(0);
    savePosition('a.webm', 42.37);
    expect(savedPosition('a.webm')).toBe(42.4);
    // Revenu au début (ou fini) : la position est oubliée.
    savePosition('a.webm', 0);
    expect(savedPosition('a.webm')).toBe(0);
  });

  it('moteur démo : morceaux au fil de l’eau, reprise d’un enregistrement interrompu', async () => {
    const demo = createDemoBackend();
    const recording = await demo.recordingStart({ mime: 'audio/webm;codecs=opus', pageId: 'p1' });
    await demo.recordingAppend(recording.id, new Blob(['abc']));
    expect(await demo.recordingAppend(recording.id, new Blob(['de']))).toBe(5);
    // « Plantage » : l'enregistrement non terminé est retrouvé.
    const pending = await demo.recordingsPending();
    expect(pending).toMatchObject([{ id: recording.id, pageId: 'p1', size: 5 }]);
    const file = await demo.recordingFinish(recording.id, 'Réunion');
    expect(file).toMatchObject({ name: 'Réunion.webm', mime: 'audio/webm', size: 5 });
    expect(await demo.recordingsPending()).toEqual([]);
    expect(await demo.attachmentUrl(file.id)).toBeTruthy();
  });
});
