// Note vocale en cours avant de quitter : le dernier morceau est demandé, puis écrit, et
// l'enregistrement reste en attente (retrouvé au lancement suivant).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { drainRecordings, startRecording } from './recorder';

/** `MediaRecorder` simulé : `requestData` rend un morceau, comme le navigateur. */
class FakeRecorder extends EventTarget {
  static isTypeSupported = () => true;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  constructor() {
    super();
    // Le gestionnaire posé par `ondataavailable` passe avant les autres écouteurs, comme dans
    // le navigateur (il est enregistré dès qu'il est posé).
    this.addEventListener('dataavailable', (event) =>
      this.ondataavailable?.(event as unknown as { data: Blob }),
    );
  }
  start() {
    this.state = 'recording';
  }
  requestData() {
    setTimeout(() => {
      const event = new Event('dataavailable');
      Object.assign(event, { data: new Blob(['dernier morceau']) });
      this.dispatchEvent(event);
    }, 5);
  }
  stop() {
    this.state = 'inactive';
    this.dispatchEvent(new Event('stop'));
  }
}

afterEach(() => vi.restoreAllMocks());

describe('drainRecordings', () => {
  it('demande le dernier morceau et attend qu’il soit écrit ; sans enregistrement, rien', async () => {
    await expect(drainRecordings()).resolves.toBeUndefined();
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    const log: string[] = [];
    vi.spyOn(backend, 'recordingStart').mockResolvedValue({ id: 'r1' } as never);
    vi.spyOn(backend, 'recordingAppend').mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            log.push('morceau écrit');
            resolve(undefined as never);
          }, 10),
        ),
    );
    const recording = await startRecording({ pageId: null });
    await drainRecordings();
    log.push('prêt à quitter');
    expect(log).toEqual(['morceau écrit', 'prêt à quitter']);
    // Arrêté, il n'est plus vidé.
    vi.spyOn(backend, 'recordingDiscard').mockResolvedValue(undefined as never);
    await recording.cancel();
    log.length = 0;
    await drainRecordings();
    expect(log).toEqual([]);
    vi.unstubAllGlobals();
  });
});
