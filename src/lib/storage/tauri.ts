import { invoke } from "@tauri-apps/api/core";
import type { Storage } from "./types";

export const tauriStorage: Storage = {
  listPages: () => invoke("list_pages"),
  getPage: (id) => invoke("get_page", { id }),
  createPage: (input) => invoke("create_page", { input }),
  updatePage: (id, patch) => invoke("update_page", { id, patch }),
  deletePage: (id) => invoke("delete_page", { id }),
  getSetting: (key) => invoke("get_setting", { key }),
  setSetting: (key, value) => invoke("set_setting", { key, value }),
};
