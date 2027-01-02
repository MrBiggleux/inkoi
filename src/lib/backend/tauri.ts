import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { ReminderNotice } from '../tasks';
import type { TranscribeProgress } from '../transcribe';
import type { GoodnotesProgress } from '../goodnotes';
import { attachmentPathResolver } from '../attachmentId';
import { BackendError } from './errors';
import type { Backend, BookProgress } from './index';

/**
 * Moteur Rust, par les commandes Tauri (`src-tauri/src/commands.rs`, `sync.rs`). Tauri
 * convertit les noms d'arguments camelCase en snake_case côté Rust. Seul module autorisé à
 * importer `@tauri-apps/api/core` et les greffons (règle ESLint).
 */
/** Progression d'un téléchargement ou d'une transcription (`inkoi://transcribe`). */
async function transcribeEvents(
  opId: string,
  onProgress: (progress: TranscribeProgress) => void,
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<TranscribeProgress & { opId: string }>('inkoi://transcribe', ({ payload }) => {
    if (payload.opId === opId)
      onProgress({ phase: payload.phase, done: payload.done, total: payload.total });
  });
}

/**
 * Chemin d'une pièce jointe à afficher. `attachments_path` est une commande synchrone (fil
 * principal du moteur) : le dossier n'est demandé qu'une fois, pas à chaque image d'un document
 * (ADR 0020).
 */
const attachmentPath = attachmentPathResolver(
  (id) => invoke<string>('attachments_path', { id }),
  (id) => new BackendError('invalidAttachment', id),
);

/** Avancement d'un aperçu ou d'un export de livre (`inkoi://book-progress`, L1.5). */
async function bookEvents(
  opId: string,
  onProgress?: (progress: BookProgress) => void,
): Promise<() => void> {
  if (!onProgress) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<BookProgress & { opId: string }>('inkoi://book-progress', ({ payload }) => {
    if (payload.opId === opId)
      onProgress({ step: payload.step, done: payload.done, total: payload.total });
  });
}

export const tauriBackend: Backend = {
  listPages: () => invoke('pages_list'),
  getPage: (id) => invoke('pages_get', { id }),
  createPage: (input, spaceId) => invoke('pages_create', { input, spaceId: spaceId ?? null }),
  updatePage: (id, patch) => invoke('pages_update', { id, patch }),
  updatePageFields: (id, patch) => invoke('pages_update_fields', { id, patch }),
  movePage: (id, parentId, beforeId) => invoke('pages_move', { id, parentId, beforeId }),
  movePageToSpace: (id, spaceId) => invoke('pages_move_to_space', { id, spaceId }),
  listSpaces: () => invoke('spaces_list'),
  createSpace: (input) => invoke('spaces_create', { input }),
  updateSpace: (id, patch) => invoke('spaces_update', { id, patch }),
  reorderSpaces: (ids) => invoke('spaces_reorder', { ids }),
  deleteSpace: (id) => invoke('spaces_delete', { id }),
  movePages: (ids, parentId, beforeId) => invoke('pages_move_many', { ids, parentId, beforeId }),
  deletePage: (id) => invoke('pages_delete', { id }),
  backlinks: (pageId) => invoke('links_backlinks', { pageId }),
  linkSources: (pageId, rowId) => invoke('links_sources', { pageId, rowId: rowId ?? null }),
  rowLabels: (rows) => invoke('rows_labels', { rows }),
  searchRows: (query, limit) => invoke('rows_search', { query, limit: limit ?? null }),
  bookOutline: (bookId) => invoke('books_outline', { bookId }),
  bookFigures: (bookId) => invoke('books_figures', { bookId }),
  async bookPreview(request, count, onProgress) {
    const stop = await bookEvents(request.opId, onProgress);
    try {
      return await invoke('books_preview', { request, count });
    } finally {
      stop();
    }
  },
  async bookExportPdf(request, onProgress) {
    const stop = await bookEvents(request.opId, onProgress);
    try {
      // PDF rendu en binaire brut par le cœur (`tauri::ipc::Response`).
      const bytes = await invoke<ArrayBuffer>('books_export_pdf', { request });
      return new Blob([bytes], { type: 'application/pdf' });
    } finally {
      stop();
    }
  },
  async bookExportEpub(request, onProgress) {
    const stop = await bookEvents(request.opId, onProgress);
    try {
      const bytes = await invoke<ArrayBuffer>('books_export_epub', { request });
      return new Blob([bytes], { type: 'application/epub+zip' });
    } finally {
      stop();
    }
  },
  bookCancel: (opId) => invoke('books_cancel', { opId }),
  writingStats: (scopeId, days) => invoke('writing_stats', { scopeId, days }),
  dashboardRun: (widgets, today) => invoke('dashboard_run', { widgets, today: today ?? null }),
  listVersions: (pageId) => invoke('versions_list', { pageId }),
  getVersion: (id) => invoke('versions_get', { id }),
  createVersion: (pageId, options) =>
    invoke('versions_create', {
      pageId,
      origin: options?.origin ?? null,
      label: options?.label ?? null,
    }),
  labelVersion: (id, label) => invoke('versions_label', { id, label }),
  deleteVersion: (id) => invoke('versions_delete', { id }),
  versionsUsage: () => invoke('versions_usage'),
  restoreVersion: (id) => invoke('versions_restore', { id }),
  restoreVersionAsCopy: (id, title = null) => invoke('versions_restore_copy', { id, title }),
  searchPages: (query, limit, spaceId) =>
    invoke('pages_search', { query, limit, spaceId: spaceId ?? null }),
  async getDocState(id) {
    const doc = await invoke<{ state: string; awaiting: boolean }>('pages_doc_state', { id });
    return { updates: [doc.state], awaiting: doc.awaiting };
  },
  awaitsJournal: (id) => invoke('pages_awaiting', { id }),
  copyAwaitingPage: (id, title = null) => invoke('pages_copy_awaiting', { id, title }),
  saveDoc: (id, update, content) => invoke('pages_save_doc', { id, update, content }),
  mergeDocUpdate: (id, update) => invoke('pages_merge_doc', { id, update }),
  pageWeight: (id) => invoke('pages_weight', { id }),
  lightenPlan: (ids) => invoke('pages_lighten_plan', { ids: ids ?? null }),
  lightenPage: (id) => invoke('pages_lighten', { id }),
  getRowContent: (pageId, rowId) => invoke('rows_content_get', { pageId, rowId }),
  setRowContent: (pageId, rowId, content) => invoke('rows_content_set', { pageId, rowId, content }),
  getRowContents: (pageId) => invoke('rows_contents', { pageId }),
  moveRowImage: (pageId, rowId, request) => invoke('rows_image_move', { pageId, rowId, request }),
  movePageImage: (id, request) => invoke('pages_image_move', { id, request }),
  getNotebookPages: (pageId, ids) => invoke('notebook_pages_get', { pageId, ids }),
  getWhiteboardRegions: (pageId, regions) => invoke('whiteboards_regions', { pageId, regions }),
  writeWhiteboard: (pageId, write) => invoke('whiteboards_write', { pageId, write }),
  createWhiteboardBeside: (pageId, board) => invoke('whiteboards_create_beside', { pageId, board }),

  getPageMeta: (id) => invoke('pages_meta_get', { id }),
  listPageMeta: () => invoke('pages_meta_list'),
  updatePageMeta: (id, patch) => invoke('pages_meta_update', { id, patch }),
  renameTag: (from, to) => invoke('pages_meta_rename_tag', { from, to }),
  journalStatus: () => invoke('journal_status'),
  journalEnable: (passphrase, language) => invoke('journal_enable', { passphrase, language }),
  journalUnlock: (passphrase) => invoke('journal_unlock', { passphrase }),
  journalUnlockRecovery: (words) => invoke('journal_unlock_recovery', { words }),
  journalLock: () => invoke('journal_lock'),
  journalChangePassphrase: (passphrase) => invoke('journal_change_passphrase', { passphrase }),
  journalDisable: () => invoke('journal_disable'),

  listTrash: () => invoke('trash_list'),
  restoreFromTrash: (id, fallbackSpaceId) =>
    invoke('trash_restore', { id, fallbackSpaceId: fallbackSpaceId ?? null }),
  deleteFromTrash: (id) => invoke('trash_delete', { id }),
  emptyTrash: () => invoke('trash_empty'),

  getSetting: (key) => invoke('settings_get', { key }),
  setSetting: (key, value) => invoke('settings_set', { key, value }),
  decorLibraryChange: (change) => invoke('decor_library_change', { change }),

  async saveFile(fileName, data) {
    // Le cœur ouvre lui-même la boîte de dialogue et ne renvoie qu'un jeton à usage unique :
    // l'interface ne peut pas écrire ailleurs qu'à l'emplacement choisi par l'utilisateur.
    const extension = fileName.includes('.') ? (fileName.split('.').pop() ?? '') : '';
    const token = await invoke<string | null>('files_choose_save_path', { fileName, extension });
    if (!token) return false;
    // Contenu envoyé en binaire brut : pas de tableau JSON de millions d'octets.
    await invoke('files_write', new Uint8Array(await data.arrayBuffer()), {
      headers: { 'x-token': token },
    });
    return true;
  },
  saveAttachment: async (data, name) =>
    invoke('attachments_save', new Uint8Array(await data.arrayBuffer()), {
      headers: { 'x-name': encodeURIComponent(name) },
    }),
  recordingStart: (request) => invoke('recordings_start', { request }),
  recordingAppend: async (id, chunk) =>
    invoke('recordings_append', new Uint8Array(await chunk.arrayBuffer()), {
      headers: { 'x-recording': id },
    }),
  recordingFinish: (id, name) => invoke('recordings_finish', { id, name }),
  recordingsPending: () => invoke('recordings_pending'),
  recordingDiscard: (id) => invoke('recordings_discard', { id }),

  transcribeModels: () => invoke('transcribe_models'),
  async transcribeDownload(opId, model, onProgress) {
    const stop = await transcribeEvents(opId, onProgress);
    try {
      await invoke('transcribe_download', { opId, model });
    } finally {
      stop();
    }
  },
  transcribeRemove: (model) => invoke('transcribe_remove', { model }),
  async transcribeRun({ opId, model, language, pcm }, onProgress) {
    const stop = await transcribeEvents(opId, onProgress);
    try {
      // PCM en binaire brut (petit-boutiste, comme sur toutes les plateformes visées).
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      return await invoke('transcribe_run', bytes, {
        headers: { 'x-op': opId, 'x-model': model, 'x-language': language },
      });
    } finally {
      stop();
    }
  },
  transcribeCancel: (opId) => invoke('transcribe_cancel', { opId }),
  // Protocole `asset:` : le webview lit le fichier en continu (vidéos longues comprises).
  attachmentUrl: async (id) => convertFileSrc(await attachmentPath(id)),
  async openAttachment(id) {
    const { openPath } = await import('@tauri-apps/plugin-opener');
    await openPath(await invoke<string>('attachments_path', { id }));
  },

  dataExport: (fileName) => invoke('data_export', { fileName }),
  dataImport: (folderTitle, spaceId) =>
    invoke('data_import', { folderTitle, spaceId: spaceId ?? null }),
  dataImportNotion: (folderTitle) => invoke('data_import_notion', { folderTitle }),
  dataImportCraft: (folderTitle, options) =>
    invoke('data_import_craft', { folderTitle, reimport: options?.reimport ?? null }),
  dataImportEvernote: (folderTitle) => invoke('data_import_evernote', { folderTitle }),
  dataImportDocs: (folderTitle) => invoke('data_import_docs', { folderTitle }),
  storageUsage: () => invoke('storage_usage'),
  compactDatabase: () => invoke('storage_compact'),
  attachmentInventory: () => invoke('storage_attachments'),
  setAttachmentsAside: (ids) => invoke('storage_attachments_set_aside', { ids }),
  restoreAttachments: (ids) => invoke('storage_attachments_restore', { ids }),
  dataImportKeep: (folderTitle, { archiveTitle, folder }) =>
    invoke('data_import_keep', { folderTitle, archiveTitle, folder }),
  dataImportMarkdown: (folderTitle, { obsidian, folder }) =>
    invoke('data_import_markdown', { folderTitle, obsidian, folder }),
  manuscriptOpen: () => invoke('manuscript_open'),
  manuscriptImport: (id, plan) => invoke('manuscript_import', { id, plan }),
  manuscriptDiscard: (id) => invoke('manuscript_discard', { id }),

  async aiComplete(request, onText) {
    // Le texte arrive par l'événement `inkoi://ai` (src-tauri/src/ai.rs) : on écoute avant
    // d'envoyer la demande, et on arrête d'écouter à la fin, quelle qu'elle soit.
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string; text: string }>('inkoi://ai', (event) => {
      if (event.payload.opId === request.opId) onText(event.payload.text);
    });
    try {
      return await invoke('ai_complete', { request });
    } finally {
      unlisten();
    }
  },
  aiCancel: (opId) => invoke('ai_cancel', { opId }),
  aiTools: () => invoke('ai_tools'),
  async aiConverse(request, onText) {
    // Même flux que `aiComplete` : texte par `inkoi://ai`, écouté avant l'envoi.
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string; text: string }>('inkoi://ai', (event) => {
      if (event.payload.opId === request.opId) onText(event.payload.text);
    });
    try {
      return await invoke('ai_converse', { request });
    } finally {
      unlisten();
    }
  },
  aiToolRun: (name, input, decision) => invoke('ai_tool_run', { name, input, decision }),
  aiToolLog: () => invoke('ai_tool_log'),
  aiToolLogClear: () => invoke('ai_tool_log_clear'),
  mcpServerInfo: () => invoke('mcp_server_info'),
  mcpServerSet: (enabled, spaces) => invoke('mcp_server_set', { enabled, spaces }),
  aiTranscribe: (request) => invoke('ai_transcribe', { request }),

  shellDir: (blockId) => invoke('shell_dir', { blockId }),
  shellPickDir: (blockId) => invoke('shell_pick_dir', { blockId }),
  async shellRun(request, onOutput) {
    // Sortie par l'évènement `inkoi://shell` (src-tauri/src/shell.rs), écouté avant le lancement.
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ runId: string; stream: 'out' | 'err'; text: string }>(
      'inkoi://shell',
      ({ payload }) => {
        if (payload.runId === request.runId)
          onOutput({ stream: payload.stream, text: payload.text });
      },
    );
    try {
      return await invoke('shell_run', { request });
    } finally {
      unlisten();
    }
  },
  shellStop: (runId) => invoke('shell_stop', { runId }),

  listTasks: () => invoke('tasks_list'),
  configureReminders: (texts) => invoke('reminders_configure', { texts }),
  onReminder(handler) {
    // Rappels sonnés par le cœur (`src-tauri/src/background.rs`), même fenêtre cachée.
    let stop: (() => void) | null = null;
    let stopped = false;
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen<ReminderNotice>('inkoi://reminder', (event) => handler(event.payload)).then((un) => {
        if (stopped) un();
        else stop = un;
      }),
    );
    return () => {
      stopped = true;
      stop?.();
    };
  },
  quickNoteShow: () => invoke('quick_note_show'),
  quickNoteHide: () => invoke('quick_note_hide'),
  quickNoteSaved: (pageId) => invoke('quick_note_saved', { pageId }),
  onQuickNoteSaved(handler) {
    // Note enregistrée dans sa propre fenêtre (`src-tauri/src/quick_note.rs`).
    let stop: (() => void) | null = null;
    let stopped = false;
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen<string>('inkoi://quick-note', (event) => handler(event.payload)).then((un) => {
        if (stopped) un();
        else stop = un;
      }),
    );
    return () => {
      stopped = true;
      stop?.();
    };
  },
  onBeforeQuit(handler) {
    // Sortie retenue par le cœur (`src-tauri/src/quit.rs`) : on envoie ce qui attend, puis on
    // répond, que l'envoi ait réussi ou non (le cœur quitte de toute façon au bout de son délai).
    let stop: (() => void) | null = null;
    let stopped = false;
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen('inkoi://before-quit', () => {
        void handler()
          .catch(() => undefined)
          .finally(() => void invoke('app_quit_ready').catch(() => undefined));
      }).then((un) => {
        if (stopped) un();
        else stop = un;
      }),
    );
    return () => {
      stopped = true;
      stop?.();
    };
  },
  backgroundSettings: () => invoke('system_background_get'),
  setBackgroundSettings: (patch) => invoke('system_background_set', { patch }),
  aiStatus: () => invoke('ai_status'),
  aiCheck: (provider, key) => invoke('ai_check', { provider, key }),
  aiLocalModels: (endpoint, provider, key) =>
    invoke('ai_local_models', { endpoint, provider, key }),
  aiCopilotStatus: () => invoke('ai_copilot_status'),
  async aiCopilotLogin(onCode) {
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ code: string; url: string }>('inkoi://copilot-code', (e) =>
      onCode(e.payload),
    );
    try {
      await invoke('ai_copilot_login');
    } finally {
      unlisten();
    }
  },
  aiCopilotLoginCancel: () => invoke('ai_copilot_login_cancel'),

  listConnectors: () => invoke('connectors_list'),
  setConnectorEnabled: (id, enabled) => invoke('connectors_set_enabled', { id, enabled }),
  getConnectorConfig: (id) => invoke('connectors_get_config', { id }),
  setConnectorConfig: (id, config) => invoke('connectors_set_config', { id, config }),
  invokeConnector: (id, action, input) => invoke('connectors_invoke', { id, action, input }),
  githubRead: (action, input) => invoke('github_read', { action, input }),
  githubWrite: (action, input, base) =>
    invoke('github_write', { action, input, base: base ?? null }),
  githubOutbox: () => invoke('github_outbox'),
  githubOutboxFlush: () => invoke('github_outbox_flush'),
  githubOutboxResolve: (id, choice) => invoke('github_outbox_resolve', { id, choice }),
  async notionImport(request, onProgress) {
    // Avancement par l'événement `inkoi://notion-progress` (src-tauri/src/notion.rs).
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string; done: number; pending: number; title: string }>(
      'inkoi://notion-progress',
      ({ payload: { opId, ...progress } }) => {
        if (opId === request.opId) onProgress(progress);
      },
    );
    try {
      return await invoke('notion_import', { request });
    } finally {
      unlisten();
    }
  },
  notionCancel: (opId) => invoke('notion_cancel', { opId }),
  async craftImport(request, onProgress) {
    // Avancement par l'événement `inkoi://craft-progress` (src-tauri/src/craft.rs).
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string; done: number; pending: number; title: string }>(
      'inkoi://craft-progress',
      ({ payload: { opId, ...progress } }) => {
        if (opId === request.opId) onProgress(progress);
      },
    );
    try {
      return await invoke('craft_import', { request });
    } finally {
      unlisten();
    }
  },
  craftCancel: (opId) => invoke('craft_cancel', { opId }),
  goodnotesChoose: () => invoke('goodnotes_choose'),
  async goodnotesImport(request, onProgress) {
    // Avancement par l'évènement `inkoi://goodnotes-progress` (src-tauri/src/goodnotes.rs).
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string } & GoodnotesProgress>(
      'inkoi://goodnotes-progress',
      ({ payload: { opId, ...progress } }) => {
        if (opId === request.opId) onProgress(progress);
      },
    );
    try {
      return await invoke('goodnotes_import', { request });
    } finally {
      unlisten();
    }
  },
  goodnotesCancel: (opId) => invoke('goodnotes_cancel', { opId }),
  async onenoteImport(request, onProgress) {
    // Avancement par l'évènement `inkoi://onenote-progress` (src-tauri/src/onenote.rs).
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string; done: number; pending: number; title: string }>(
      'inkoi://onenote-progress',
      ({ payload: { opId, ...progress } }) => {
        if (opId === request.opId) onProgress(progress);
      },
    );
    try {
      return await invoke('onenote_import', { request });
    } finally {
      unlisten();
    }
  },
  onenoteCancel: (opId) => invoke('onenote_cancel', { opId }),

  linkPreview: (url) => invoke('links_preview', { url }),
  recipesFetch: (url) => invoke('recipes_fetch', { url }),
  recipesSavePhoto: (url) => invoke('recipes_save_photo', { url }),
  async recipeBookPdf(request) {
    // PDF rendu en binaire brut par le cœur (`tauri::ipc::Response`).
    const bytes = await invoke<ArrayBuffer>('books_export_recipes', { request });
    return new Blob([bytes], { type: 'application/pdf' });
  },
  async openUrl(url) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  },
  async notify(title, body) {
    const { isPermissionGranted, requestPermission, sendNotification } =
      await import('@tauri-apps/plugin-notification');
    const granted = (await isPermissionGranted()) || (await requestPermission()) === 'granted';
    if (granted) sendNotification({ title, body });
  },

  secretsStatus: () => invoke('secrets_status'),
  syncStatus: () => invoke('sync_status'),
  syncChooseFolder: () => invoke('sync_choose_folder'),
  syncInspectFolder: (token) => invoke('sync_inspect_folder', { token }),
  syncCheckFolder: () => invoke('sync_check_folder'),
  syncConnect: (request) => invoke('sync_connect', { request }),
  syncUnlock: (passphrase, remember) => invoke('sync_unlock', { passphrase, remember }),
  syncNow: () => invoke('sync_now'),
  syncConfigure: (settings) => invoke('sync_configure', { settings }),
  syncDisconnect: () => invoke('sync_disconnect'),
  syncChooseDestination: () => invoke('sync_choose_destination'),
  syncInspectDestination: (token) => invoke('sync_inspect_destination', { token }),
  async syncRelocate(request, onProgress, onChanged) {
    // Avancement par l'événement `inkoi://sync-relocate-progress`, pages changées par
    // `inkoi://sync-relocate-changed` (src-tauri/src/sync.rs).
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string } & Parameters<typeof onProgress>[0]>(
      'inkoi://sync-relocate-progress',
      ({ payload: { opId, ...progress } }) => {
        if (opId === request.opId) onProgress(progress);
      },
    );
    const unlistenChanged = await listen<{ opId: string; changed: string[] }>(
      'inkoi://sync-relocate-changed',
      ({ payload: { opId, changed } }) => {
        if (opId === request.opId) onChanged(changed);
      },
    );
    try {
      return await invoke('sync_relocate', { request });
    } finally {
      unlisten();
      unlistenChanged();
    }
  },
  syncRelocateCancel: (opId) => invoke('sync_relocate_cancel', { opId }),
  syncOldFolder: (action) => invoke('sync_old_folder', { action }),

  checkUpdate: (prerelease) => invoke('updates_check', { prerelease }),
  async downloadUpdate(version, onProgress) {
    // Avancement par l'événement `inkoi://update-progress` (src-tauri/src/updates.rs).
    const opId = `update-${Date.now().toString(36)}`;
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<{ opId: string; received: number; total: number }>(
      'inkoi://update-progress',
      ({ payload }) => {
        if (payload.opId === opId) onProgress(payload.received, payload.total);
      },
    );
    try {
      await invoke('updates_download', { version, opId });
    } finally {
      unlisten();
    }
  },
  installUpdate: () => invoke('updates_install'),
};
