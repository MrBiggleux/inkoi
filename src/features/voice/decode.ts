/**
 * Décodage d'un son pour la transcription (#322) : la WebView lit tous les formats qu'elle sait
 * jouer (Opus/WebM, M4A, MP3, WAV, Ogg, FLAC…) et rend du PCM 16 kHz mono, ce qu'attend Whisper.
 * Décodage et rééchantillonnage se font hors du fil de l'interface (moteur audio du navigateur).
 */
import { attachmentUrl } from '@/lib/attachments';
import { TRANSCRIBE_RATE } from '@/lib/transcribe';

/** Son PCM 16 kHz mono d'un fichier ou d'une pièce jointe. */
export async function decodeToPcm(data: ArrayBuffer): Promise<Float32Array> {
  const Context = window.AudioContext as typeof AudioContext | undefined;
  if (!Context || typeof OfflineAudioContext === 'undefined')
    throw new DOMException('AudioContext', 'NotSupportedError');
  const context = new Context();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(data);
  } finally {
    void context.close();
  }
  const length = Math.max(1, Math.ceil(decoded.duration * TRANSCRIBE_RATE));
  // Mélange des voies en mono et rééchantillonnage par le moteur audio hors ligne.
  const offline = new OfflineAudioContext(1, length, TRANSCRIBE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

/** PCM d'une pièce jointe audio. */
export async function attachmentPcm(id: string): Promise<Float32Array> {
  const response = await fetch(await attachmentUrl(id));
  return decodeToPcm(await response.arrayBuffer());
}
