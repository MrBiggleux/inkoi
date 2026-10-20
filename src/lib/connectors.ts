import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./platform";

export type Permission =
  | { kind: "network"; hosts: string[] }
  | { kind: "readPages" }
  | { kind: "writePages" };

export interface ConnectorInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: Permission[];
  actions: { id: string; title: string; description: string; inputSchema: unknown }[];
  enabled: boolean;
}

/** Les connecteurs s'exécutent côté Rust : indisponibles dans la version web. */
export const connectorsAvailable = isTauri;

export const listConnectors = (): Promise<ConnectorInfo[]> =>
  connectorsAvailable ? invoke("list_connectors") : Promise.resolve([]);

export const setConnectorEnabled = (id: string, enabled: boolean): Promise<void> =>
  invoke("set_connector_enabled", { id, enabled });

export const invokeConnector = (id: string, action: string, input: unknown): Promise<unknown> =>
  invoke("invoke_connector", { id, action, input });

export function describePermission(permission: Permission): string {
  switch (permission.kind) {
    case "network":
      return permission.hosts.includes("*") ? "Accès réseau (URL de votre choix)" : `Accès réseau : ${permission.hosts.join(", ")}`;
    case "readPages":
      return "Lecture des pages";
    case "writePages":
      return "Modification des pages";
  }
}
