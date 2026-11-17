/**
 * Sons discrets de l'interface (#83), synthétisés par Web Audio : aucun fichier livré, rien à
 * télécharger. Très courts et doux ; facultatifs, désactivés par défaut (`store/sounds.ts`).
 */
export type SoundKind = 'check' | 'page' | 'drop';

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  context ??= new AudioContext();
  // Un contexte créé avant un geste de l'utilisateur reste suspendu : on le relance.
  if (context.state === 'suspended') void context.resume();
  return context;
}

/** Note brève : fréquence de départ, d'arrivée, durée (s), volume. */
function tone(
  ctx: AudioContext,
  from: number,
  to: number,
  duration: number,
  volume: number,
  at = 0,
) {
  const start = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + duration);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/** Froissement de papier : bruit filtré, qui décroît vite. */
function rustle(ctx: AudioContext, duration: number, volume: number) {
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 2400;
  filter.Q.value = 0.8;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start();
}

/** Joue un son (sans effet si le navigateur n'a pas Web Audio). */
export function synthesize(kind: SoundKind) {
  const ctx = audio();
  if (!ctx) return;
  switch (kind) {
    case 'check':
      tone(ctx, 880, 1180, 0.07, 0.035);
      tone(ctx, 1320, 1500, 0.08, 0.025, 0.05);
      break;
    case 'page':
      rustle(ctx, 0.16, 0.05);
      break;
    case 'drop':
      tone(ctx, 260, 170, 0.09, 0.05);
      break;
  }
}
