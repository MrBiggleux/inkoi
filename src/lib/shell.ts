/**
 * Blocs de commande (#318) : types du contrat avec le moteur (`src-tauri/src/shell.rs`).
 *
 * Une commande ne part que sur un appui de l'utilisateur sur le bouton du bloc ; le moteur
 * refuse tant que le réglage est désactivé, et ne connaît que les dossiers choisis par le
 * sélecteur du système sur cet appareil.
 */

/** Réglage `commands.blocks` (sur cet appareil, jamais repris d'une archive). */
export interface CommandSettings {
  enabled: boolean;
  /** `auto` : `$SHELL` (session de connexion) sous Linux et macOS, PowerShell sous Windows. */
  shell: CommandShell;
  /** Empreintes (commande + dossier) confirmées avec « Ne plus demander ». */
  approved: string[];
}

export type CommandShell = 'auto' | 'sh' | 'bash' | 'zsh' | 'powershell' | 'pwsh' | 'cmd';

export const COMMAND_SETTINGS_KEY = 'commands.blocks';

export const DEFAULT_COMMAND_SETTINGS: CommandSettings = {
  enabled: false,
  shell: 'auto',
  approved: [],
};

export interface ShellRunRequest {
  /** Identifiant de cette exécution (pour `shellStop`). */
  runId: string;
  /** Identifiant du bloc : le moteur en déduit le dossier de travail. */
  blockId: string;
  command: string;
}

export interface ShellChunk {
  stream: 'out' | 'err';
  text: string;
}

export interface ShellResult {
  /** Code de retour ; `null` si le processus a été arrêté par un signal. */
  code: number | null;
  durationMs: number;
  stopped: boolean;
  /** Sortie trop longue : la fin n'a pas été transmise. */
  truncated: boolean;
}
