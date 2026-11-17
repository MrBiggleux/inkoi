/**
 * Types des mises à jour (#72), sérialisés par le moteur (`bestiaire-updater`,
 * `src-tauri/src/updates.rs`).
 */

/** Version plus récente publiée sur le site du Bestiaire. */
export interface UpdateInfo {
  current: string;
  version: string;
  date: string | null;
  /** Notes de version (Markdown simple). */
  notes: string;
  prerelease: boolean;
  /** Installateur de ce système ; `null` : rien à télécharger ici (page du site). */
  file: { name: string; size: number } | null;
  /** L'installateur sera vérifié par sa signature. */
  signed: boolean;
  /** Installation sur place (Windows, AppImage) ; sinon le fichier est ouvert. */
  installs: boolean;
  pageUrl: string;
}

/** `restarting` : Notylus se ferme et redémarre ; `opened` : fichier ouvert par le système. */
export type InstallOutcome = 'restarting' | 'opened';
