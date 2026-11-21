/**
 * Blocs de commande (#318) : réglage de l'appareil et confirmation des commandes.
 *
 * Principe (demande de l'auteur) : du texte enrichi avec des boutons, comme un livre interactif.
 * Le livre ne fait jamais rien de lui-même : seule la fonction `runCommand`, appelée par le
 * bouton du bloc, lance une commande, et seulement après confirmation de cette commande exacte
 * dans ce dossier exact.
 */
import { create } from 'zustand';
import { backend } from '@/lib/backend';
import {
  COMMAND_SETTINGS_KEY,
  DEFAULT_COMMAND_SETTINGS,
  type CommandSettings,
  type CommandShell,
} from '@/lib/shell';

export const SHELLS: CommandShell[] = ['auto', 'sh', 'bash', 'zsh', 'powershell', 'pwsh', 'cmd'];

/** Empreintes confirmées gardées au plus (les plus récentes). */
const MAX_APPROVED = 500;

/** Réglage lu tel quel, complété de ses valeurs par défaut ; une valeur invalide est ignorée. */
export function normalizeSettings(raw: unknown): CommandSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<CommandSettings>;
  return {
    enabled: value.enabled === true,
    shell: SHELLS.includes(value.shell as CommandShell) ? (value.shell as CommandShell) : 'auto',
    approved: Array.isArray(value.approved)
      ? value.approved.filter((a): a is string => typeof a === 'string').slice(-MAX_APPROVED)
      : [],
  };
}

/**
 * Empreinte d'une commande dans un dossier : changer un seul caractère de la commande, ou le
 * dossier, redemande la confirmation.
 */
export async function fingerprint(command: string, dir: string): Promise<string> {
  const data = new TextEncoder().encode(`${command}\u0000${dir}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface CommandStore extends CommandSettings {
  loaded: boolean;
  load(): Promise<void>;
  save(change: Partial<CommandSettings>): Promise<void>;
  /** « Ne plus demander » pour cette commande dans ce dossier, sur cet appareil. */
  approve(print: string): Promise<void>;
}

// Astuce React : un store Zustand partagé remplace un service Angular injecté. Les blocs et
// le panneau des réglages lisent le même état, chacun par un sélecteur étroit.
export const useCommandSettings = create<CommandStore>((set, get) => ({
  ...DEFAULT_COMMAND_SETTINGS,
  loaded: false,
  async load() {
    const raw = await backend.getSetting<unknown>(COMMAND_SETTINGS_KEY).catch(() => null);
    set({ ...normalizeSettings(raw), loaded: true });
  },
  async save(change) {
    const { enabled, shell, approved } = { ...get(), ...change };
    const next = normalizeSettings({ enabled, shell, approved });
    set(next);
    await backend.setSetting(COMMAND_SETTINGS_KEY, next);
  },
  async approve(print) {
    const approved = get().approved.filter((a) => a !== print);
    await get().save({ approved: [...approved, print] });
  },
}));

/** Commande déjà confirmée avec « Ne plus demander » (même texte, même dossier) ? */
export async function isApproved(command: string, dir: string): Promise<boolean> {
  return useCommandSettings.getState().approved.includes(await fingerprint(command, dir));
}

/**
 * Caractères invisibles ou qui réordonnent l'affichage (bidi, largeur nulle, contrôles) : une
 * commande peut sembler anodine à l'écran et en exécuter une autre (« Trojan Source »).
 * Saut de ligne et tabulation restent permis.
 */
const HIDDEN_RANGES: [number, number][] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
];
const isHidden = (code: number) => HIDDEN_RANGES.some(([from, to]) => code >= from && code <= to);

/** Commande montrée pour confirmation : chaque caractère caché devient visible (⟨U+202E⟩). */
export function revealHidden(command: string): { text: string; hidden: number } {
  let hidden = 0;
  let text = '';
  for (const char of command) {
    const code = char.codePointAt(0)!;
    if (isHidden(code)) {
      hidden++;
      text += `⟨U+${code.toString(16).toUpperCase().padStart(4, '0')}⟩`;
    } else text += char;
  }
  return { text, hidden };
}
