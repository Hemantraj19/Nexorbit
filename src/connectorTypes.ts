import { ConnectorRegistry, type ConnectorManifest } from "./connectorRegistry";

export type ConnectorCategory = string;
export type ConnectorPermission = "read" | "write";
export type ConnectorStatus = "not-connected" | "connected" | "needs-attention" | "permission-denied" | "verifying" | "sample";
export type ConnectorScope = { name: string; meaning: string; permission: ConnectorPermission };
export type ConnectorDefinition = {
  id: string; name: string; category: ConnectorCategory; purpose: string; overview: string; sampleOnly: boolean;
  scopes: ConnectorScope[]; access: "read" | "read_write"; status: ConnectorManifest["status"]; scope: ConnectorManifest["scope"];
  ai?: ConnectorManifest["ai"]; tools?: ConnectorManifest["tools"]; lastVerifiedAt: string | null;
};
export type ConnectorConnection = { status: ConnectorStatus; access: ConnectorPermission; verifiedAt?: number; lastError?: string; source: "sample-verifier" };
export type WorkflowConnector = { id: string; name: string; permission: ConnectorPermission; scopes: ConnectorScope[]; sample: true };
export const CONNECTOR_STATE_KEY = "nexorbit-connector-connections-v1";

export function connectorDefinition(manifest: ConnectorManifest): ConnectorDefinition {
  return {
    id: manifest.id, name: manifest.name, category: manifest.category, purpose: manifest.description, overview: manifest.description,
    sampleOnly: manifest.status === "sample", access: manifest.access, status: manifest.status, scope: manifest.scope,
    ai: manifest.ai, tools: manifest.tools, lastVerifiedAt: manifest.lastVerifiedAt,
    scopes: (manifest.tools ?? []).map((tool) => ({ name: tool.name.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()), meaning: tool.description, permission: tool.access })),
  };
}

function currentCatalog(): ConnectorDefinition[] { return ConnectorRegistry.list().map(connectorDefinition); }

/** Compatibility view for existing workflow and agent surfaces; each read reflects the live registry. */
export const CONNECTOR_CATALOG: ConnectorDefinition[] = new Proxy([] as ConnectorDefinition[], {
  get(_target, key) {
    const catalog = currentCatalog();
    const value = Reflect.get(catalog, key, catalog);
    return typeof value === "function" ? value.bind(catalog) : value;
  },
  ownKeys() { return Reflect.ownKeys(currentCatalog()); },
  getOwnPropertyDescriptor(_target, key) { return Object.getOwnPropertyDescriptor(currentCatalog(), key) ?? { configurable: true, enumerable: false, writable: false, value: undefined }; },
});

export function readConnectorConnections(): Record<string, ConnectorConnection> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(CONNECTOR_STATE_KEY) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const connections: Record<string, ConnectorConnection> = {};
    for (const [id, item] of Object.entries(value)) {
      if (!ConnectorRegistry.get(id) || !item || typeof item !== "object") continue;
      const candidate = item as Record<string, unknown>;
      const validStatus = ["connected", "needs-attention", "permission-denied", "sample", "not-connected", "verifying"].includes(String(candidate.status));
      if (!validStatus) continue;
      connections[id] = {
        status: candidate.status as ConnectorStatus,
        access: candidate.access === "write" ? "write" : "read",
        ...(typeof candidate.verifiedAt === "number" && Number.isFinite(candidate.verifiedAt) ? { verifiedAt: candidate.verifiedAt } : {}),
        ...(typeof candidate.lastError === "string" ? { lastError: candidate.lastError.slice(0, 240) } : {}),
        source: "sample-verifier",
      };
    }
    return connections;
  } catch { return {}; }
}

export function getConnectorStatus(connector: ConnectorDefinition, connections: Record<string, ConnectorConnection>): ConnectorStatus {
  const status: string = connections[connector.id]?.status ?? connector.status;
  return status === "needs_attention" ? "needs-attention" : status as ConnectorStatus;
}

export function getWorkflowConnectors(connections: Record<string, ConnectorConnection>): WorkflowConnector[] {
  return ConnectorRegistry.list().flatMap((manifest) => {
    const status = connections[manifest.id]?.status ?? manifest.status;
    if (status !== "connected" && status !== "sample") return [];
    const definition = connectorDefinition(manifest);
    return [{ id: definition.id, name: definition.name, permission: connections[manifest.id]?.access ?? (manifest.access === "read_write" ? "write" : "read"), scopes: definition.scopes, sample: true as const }];
  });
}
