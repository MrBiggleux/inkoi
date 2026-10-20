import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./platform";

/**
 * Enregistre un fichier : boîte de dialogue native dans l'app Tauri,
 * téléchargement dans le navigateur. Renvoie `false` si l'utilisateur annule.
 */
export async function saveFile(filename: string, data: Blob): Promise<boolean> {
  if (isTauri) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const extension = filename.split(".").pop() ?? "";
    const path = await save({ defaultPath: filename, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
    if (!path) return false;
    await invoke("write_file", new Uint8Array(await data.arrayBuffer()), {
      headers: { "x-path": encodeURIComponent(path) },
    });
    return true;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return true;
}

/** Ouvre un fichier texte choisi par l'utilisateur (import CSV, Markdown, thème…). */
export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { name: file.name, text: await file.text() } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
