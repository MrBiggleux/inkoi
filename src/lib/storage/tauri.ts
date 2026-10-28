import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { Storage } from './types';

export const tauriStorage: Storage = {
  listPages: () => invoke('list_pages'),
  getPage: (id) => invoke('get_page', { id }),
  createPage: (input) => invoke('create_page', { input }),
  updatePage: (id, patch) => invoke('update_page', { id, patch }),
  deletePage: (id) => invoke('delete_page', { id }),
  getSetting: (key) => invoke('get_setting', { key }),
  setSetting: (key, value) => invoke('set_setting', { key, value }),
  // Contenu envoyé en binaire brut, comme `write_file` : pas de tableau JSON de millions d'octets.
  saveAttachment: async (data, name) =>
    invoke('save_attachment', new Uint8Array(await data.arrayBuffer()), {
      headers: { 'x-name': encodeURIComponent(name) },
    }),
  // Protocole `asset:` : le webview lit le fichier en continu (vidéos longues comprises).
  attachmentUrl: async (id) => convertFileSrc(await invoke<string>('attachment_path', { id })),
  openAttachment: async (id) => {
    const { openPath } = await import('@tauri-apps/plugin-opener');
    await openPath(await invoke<string>('attachment_path', { id }));
  },
};
