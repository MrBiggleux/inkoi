import { describe, expect, it } from 'vitest';
import { docBlocks } from '@/features/export/prosemirror';
import { createDemoBackend } from './backend/demo';
import { formatTimestamp, segmentAt } from './transcribe';

const segments = [
  { start: 0, end: 2500, text: 'Bonjour' },
  { start: 2500, end: 61_000, text: 'Préparer la réunion' },
];

describe('transcription (#322)', () => {
  it('horodatages et phrase en cours de lecture', () => {
    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(61_000)).toBe('1:01');
    expect(formatTimestamp(3_723_000)).toBe('1:02:03');
    expect(segmentAt(segments, 1000)).toBe(0);
    expect(segmentAt(segments, 2500)).toBe(1);
    expect(segmentAt(segments, 90_000)).toBe(-1);
  });

  it('exports : une phrase par paragraphe, horodatée', () => {
    const blocks = docBlocks({
      type: 'doc',
      content: [{ type: 'transcript', attrs: { attachmentId: 'a', language: 'fr', segments } }],
    });
    expect(blocks).toHaveLength(2);
    expect(blocks[1].content?.map((n) => n.text)).toEqual(['[0:02] ', 'Préparer la réunion']);
  });

  it('moteur démo : modèle à télécharger, progression, annulation', async () => {
    const demo = createDemoBackend();
    const pcm = new Float32Array(16_000 * 6);
    await expect(
      demo.transcribeRun({ opId: 'r1', model: 'base', language: 'auto', pcm }, () => undefined),
    ).rejects.toMatchObject({ code: 'transcribeModelMissing' });
    const steps: number[] = [];
    await demo.transcribeDownload('d1', 'base', (p) => steps.push(p.done));
    expect(steps.at(-1)).toBe(147_951_465);
    expect((await demo.transcribeModels()).find((m) => m.id === 'base')?.installed).toBe(true);
    const transcript = await demo.transcribeRun(
      { opId: 'r2', model: 'base', language: 'auto', pcm },
      () => undefined,
    );
    expect(transcript.language).toBe('fr');
    expect(transcript.segments.at(-1)?.end).toBe(6000);
    const cancelled = demo.transcribeRun(
      { opId: 'r3', model: 'base', language: 'en', pcm },
      () => void demo.transcribeCancel('r3'),
    );
    await expect(cancelled).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('moteur démo : transcription par le fournisseur, refus et annulation', async () => {
    const demo = createDemoBackend();
    const id = await demo.saveAttachment(new Blob(['son']), 'note.webm');
    const request = { opId: 'a1', attachment: id, language: 'auto' as const };
    await expect(demo.aiTranscribe(request)).rejects.toMatchObject({ code: 'aiNotConfigured' });
    await demo.setSetting('ai.provider', { provider: 'anthropic', apiKey: 'k' });
    await expect(demo.aiTranscribe(request)).rejects.toMatchObject({
      code: 'aiTranscribeUnsupported',
      subject: 'Claude',
    });
    await demo.setSetting('ai.provider', { provider: 'openai', apiKey: 'k' });
    expect((await demo.aiTranscribe(request)).segments.length).toBeGreaterThan(0);
    const big = await demo.saveAttachment(new Blob([new Uint8Array(26 * 1024 * 1024)]), 'long.m4a');
    await expect(demo.aiTranscribe({ ...request, attachment: big })).rejects.toMatchObject({
      code: 'audioTooLarge',
    });
    const running = demo.aiTranscribe({ ...request, opId: 'a2' });
    await demo.aiCancel('a2');
    await expect(running).rejects.toMatchObject({ code: 'cancelled' });
  });
});
