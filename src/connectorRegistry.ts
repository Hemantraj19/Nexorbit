import fixtureManifests from "../connectors.fixtures.json";
import extraFixtureManifests from "../connectors.fixtures.extra.json";
import { useSyncExternalStore } from "react";

export type ConnectorTool = { name: string; description: string; access: "read" | "write"; params: Record<string, unknown>; [key: string]: unknown };
export type ConnectorManifest = {
  id: string;
  name: string;
  scope: "builtin" | "workspace";
  category: string;
  description: string;
  access: "read" | "read_write";
  status: "connected" | "not_connected" | "needs_attention" | "sample";
  lastVerifiedAt: string | null;
  ai?: { useWhen: string; notFor?: string; aliases?: string[]; entities?: string[]; generated?: boolean; [key: string]: unknown };
  tools?: ConnectorTool[];
  [key: string]: unknown;
};

const STORAGE_KEY = "nexorbit-connector-registry-v1";
type PersistedRegistry = { manifests: ConnectorManifest[]; removedIds: string[] };
const listeners = new Set<() => void>();
const fixtureDefaults = [...fixtureManifests, ...extraFixtureManifests] as unknown[];
let manifests: ConnectorManifest[] = fixtureDefaults.map((item) => validateManifest(item));
let removedIds = new Set<string>();
let revision = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function generatedHints(manifest: { name: string; category: string; description: string }): NonNullable<ConnectorManifest["ai"]> {
  let text = manifest.description.trim().replace(new RegExp(`^${manifest.category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:—-]\\s*`, "i"), "");
  const useWhen = `Use for ${text.toLocaleLowerCase()}`.slice(0, 200);
  const stop = new Set<string>(["the", "and", "for", "with", "from", "when", "that", "this", "into", "their", "your", "what", "where", "which", "about", "pages", "page", "team", "data", "system"]);
  const nouns: string[] = text.toLocaleLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  const aliases = [manifest.name, ...nouns.filter((word, index) => !stop.has(word) && nouns.indexOf(word) === index)].slice(0, 12);
  return { useWhen, aliases, generated: true };
}

export function validateManifest(value: unknown): ConnectorManifest {
  if (!isRecord(value)) throw new Error("Connector manifest must be an object.");
  const { id, name, scope, category, description } = value;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) throw new Error("Connector id must be a stable lowercase slug.");
  if (typeof name !== "string" || !name.trim()) throw new Error(`Connector ${id} needs a name.`);
  if (scope !== "builtin" && scope !== "workspace") throw new Error(`Connector ${id} scope must be builtin or workspace.`);
  if (typeof category !== "string" || !category.trim()) throw new Error(`Connector ${id} needs a category.`);
  if (typeof description !== "string" || !description.trim()) throw new Error(`Connector ${id} needs a description.`);
  const access = value.access === "read_write" ? "read_write" : "read";
  const statusValues = ["connected", "not_connected", "needs_attention", "sample"];
  if (value.status !== undefined && !statusValues.includes(String(value.status))) throw new Error(`Connector ${id} has an invalid status.`);
  if (value.lastVerifiedAt !== undefined && value.lastVerifiedAt !== null && (typeof value.lastVerifiedAt !== "string" || Number.isNaN(Date.parse(value.lastVerifiedAt)))) throw new Error(`Connector ${id} has an invalid lastVerifiedAt value.`);

  const base = { ...value, id, name: name.trim(), scope, category: category.trim(), description: description.trim(), access, status: (value.status ?? "not_connected") as ConnectorManifest["status"], lastVerifiedAt: (value.lastVerifiedAt ?? null) as string | null } as ConnectorManifest;
  if (value.ai !== undefined) {
    if (!isRecord(value.ai) || typeof value.ai.useWhen !== "string" || value.ai.useWhen.length > 200 || (value.ai.notFor !== undefined && (typeof value.ai.notFor !== "string" || value.ai.notFor.length > 120))) throw new Error(`Connector ${id} has invalid AI usage hints.`);
    for (const key of ["aliases", "entities"] as const) if (value.ai[key] !== undefined && (!Array.isArray(value.ai[key]) || value.ai[key].length > 12 || !(value.ai[key] as unknown[]).every((item) => typeof item === "string"))) throw new Error(`Connector ${id} ${key} must contain up to 12 strings.`);
    base.ai = { ...value.ai, useWhen: value.ai.useWhen as string, aliases: value.ai.aliases as string[] | undefined, entities: value.ai.entities as string[] | undefined };
  } else base.ai = generatedHints(base);

  if (value.tools !== undefined && !Array.isArray(value.tools)) throw new Error(`Connector ${id} tools must be an array.`);
  const toolNames = new Set<string>();
  const accepted: ConnectorTool[] = [];
  for (const rawTool of (Array.isArray(value.tools) ? value.tools : []) as unknown[]) {
    if (!isRecord(rawTool) || typeof rawTool.name !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(rawTool.name) || typeof rawTool.description !== "string" || !rawTool.description.trim() || !isRecord(rawTool.params)) throw new Error(`Connector ${id} has an invalid tool definition.`);
    if (toolNames.has(rawTool.name)) throw new Error(`Connector ${id} has duplicate tool name ${rawTool.name}.`);
    toolNames.add(rawTool.name);
    const properties = rawTool.params.properties;
    if (properties !== undefined && (!isRecord(properties) || Object.keys(properties).length > 6)) throw new Error(`Tool ${rawTool.name} may define at most six fields.`);
    if (access === "read" && rawTool.access === "write") {
      console.warn(`Dropped write tool ${rawTool.name} from read-only connector ${id}.`);
      continue;
    }
    accepted.push({ ...rawTool, access: rawTool.access === "write" ? "write" : "read", params: { ...rawTool.params } } as ConnectorTool);
  }
  base.tools = accepted;
  return base;
}

function publish() {
  revision += 1;
  listeners.forEach((listener) => listener());
}

function persist() {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ manifests, removedIds: [...removedIds] } satisfies PersistedRegistry)); }
  catch { /* Registry remains available in memory for this browser session. */ }
}

function refreshFromStorage() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved: unknown = JSON.parse(raw);
    if (!isRecord(saved) || !Array.isArray(saved.manifests) || !Array.isArray(saved.removedIds)) return;
    manifests = saved.manifests.map(validateManifest);
    removedIds = new Set(saved.removedIds.filter((id): id is string => typeof id === "string"));
    publish();
  } catch (error) {
    console.warn(error instanceof Error ? error.message : "Could not refresh connector registry.");
  }
}

export const ConnectorRegistry = {
  list(): ConnectorManifest[] { return manifests.filter((manifest) => !removedIds.has(manifest.id)).map((manifest) => structuredClone(manifest)); },
  get(id: string): ConnectorManifest | undefined { const found = manifests.find((manifest) => manifest.id === id && !removedIds.has(id)); return found ? structuredClone(found) : undefined; },
  getLatest(id: string): ConnectorManifest | undefined {
    try {
      if (typeof window !== "undefined") {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const saved: unknown = JSON.parse(raw);
          if (isRecord(saved) && Array.isArray(saved.manifests)) {
            if (Array.isArray(saved.removedIds) && saved.removedIds.includes(id)) return undefined;
            const latest = saved.manifests.find((item) => isRecord(item) && item.id === id);
            if (latest) return validateManifest(latest);
          }
        }
      }
    } catch { /* Fall back to the in-memory snapshot if storage is unavailable. */ }
    const found = manifests.find((manifest) => manifest.id === id && !removedIds.has(id));
    return found ? structuredClone(found) : undefined;
  },
  upsert(value: unknown): ConnectorManifest {
    const manifest = validateManifest(value);
    const index = manifests.findIndex((item) => item.id === manifest.id);
    if (index < 0) manifests = [...manifests, manifest]; else manifests = manifests.map((item, itemIndex) => itemIndex === index ? manifest : item);
    removedIds.delete(manifest.id);
    persist(); publish();
    return structuredClone(manifest);
  },
  remove(id: string): void {
    manifests = manifests.filter((manifest) => manifest.id !== id);
    removedIds.add(id); persist(); publish();
  },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); },
  getRevision(): number { return revision; },
};

export function useConnectorManifests(): ConnectorManifest[] {
  useSyncExternalStore(ConnectorRegistry.subscribe, ConnectorRegistry.getRevision, ConnectorRegistry.getRevision);
  return ConnectorRegistry.list();
}

if (typeof window !== "undefined") {
  window.addEventListener("focus", refreshFromStorage);
  window.addEventListener("storage", (event) => { if (event.key === STORAGE_KEY) refreshFromStorage(); });
  window.setInterval(refreshFromStorage, 30_000);
}
