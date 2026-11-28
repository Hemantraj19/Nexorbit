import { type ConnectorManifest, type ConnectorTool } from "./connectorRegistry";

export type ToolCallRequest = { callId: string; connectorId: string; toolName: string; args: Record<string, unknown>; sample: boolean };
export type ConnectorChatEvent =
  | { type: "tool_start"; callId: string; connectorId: string; connectorName: string; label: string }
  | { type: "tool_end"; callId: string; status: "ok" | "error"; summary: string; sample: boolean; durationMs: number; items: { id: string; title: string; url?: string }[]; details?: Record<string, unknown>; untrusted?: boolean; error?: string }
  | { type: "confirm_required"; call: ToolCallRequest; connectorName: string; title: string; preview: Record<string, unknown> }
  | { type: "connect_required"; connectorName: string; reason: string };
export type ChatTurn = { role: "user" | "assistant"; content: string };
export type ChatModelInput = { message: string; previousTurns: ChatTurn[]; manifests: ConnectorManifest[]; excludedIds: string[]; modelId: string };
export type ChatModelResult = { text: string; events: ConnectorChatEvent[]; sources: { connectorId: string; connectorName: string; title: string; url?: string; sample: boolean }[] };
export interface ChatModel { respond(input: ChatModelInput): Promise<ChatModelResult> }

export function redactUntrustedText(text: string): string {
  return text.replace(/(authorization\s*:\s*(?:bearer\s+)?)[^\s,;]+/gi, "$1[REDACTED]")
    .replace(/\b(?:ghp_|xox[baprs]-|sk-)[A-Za-z0-9_-]+\b/g, "[REDACTED TOKEN]")
    .replace(/\b[A-Za-z0-9+/]{96,}={0,2}\b/g, "[REDACTED DATA]");
}

type ModelFunctionTool = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };
type ModelToolBinding = { connector: ConnectorManifest; tool: ConnectorTool };
type ModelToolCall = { id?: string; type?: string; function: { name: string; arguments?: string } };
type ModelCompletion = { choices?: { message?: { content?: string | null; tool_calls?: ModelToolCall[] } }[] };
type RankedTool = ModelToolBinding & { score: number };
const FIND_TOOLS_NAME = "find_tools";

function oneLine(value: string): string { return value.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim(); }

function exposedParams(tool: ConnectorTool): Record<string, unknown> | null {
  const schema = objectValue(tool.params);
  if (!schema) return { type: "object", properties: {} };
  const allProperties = objectValue(schema.properties) ?? {};
  const required = Array.isArray(schema.required) ? schema.required.filter((name): name is string => typeof name === "string" && name in allProperties) : [];
  if (required.length > 3) return null;
  const keys = [...new Set([...required, ...Object.keys(allProperties)])].slice(0, 3);
  const properties: Record<string, unknown> = {};
  for (const key of keys) {
    const property = objectValue(allProperties[key]);
    properties[key] = property && typeof property.description === "string" ? { ...property, description: oneLine(property.description) } : allProperties[key];
  }
  return { ...schema, properties, required: required.filter((name) => keys.includes(name)) };
}

function connectorFunctionName(binding: ModelToolBinding): string {
  return `${binding.connector.id}__${binding.tool.name}`;
}

function makeConnectorFunction(binding: ModelToolBinding): ModelFunctionTool | null {
  const parameters = exposedParams(binding.tool);
  if (!parameters) return null;
  const { connector, tool } = binding;
  const status = connector.status === "sample" ? "sample data" : connector.status.replaceAll("_", " ");
  const description = oneLine(`${connector.name} (${status}, ${connector.access}). ${connector.description} ${tool.description}`);
  return { type: "function", function: { name: connectorFunctionName(binding), description, parameters } };
}

function manifestTools(manifests: ConnectorManifest[], excludedIds: string[]): ModelToolBinding[] {
  return manifests.filter((connector) => !excludedIds.includes(connector.id)).flatMap((connector) =>
    (connector.tools ?? []).filter((tool) => connector.access !== "read" || tool.access === "read").map((tool) => ({ connector, tool })),
  );
}

function tokenise(value: string): string[] {
  return value.toLocaleLowerCase().match(/[\p{L}\p{N}]+(?:[_-][\p{L}\p{N}]+)*/gu) ?? [];
}

function corpusFor({ connector, tool }: ModelToolBinding): string {
  return [connector.id, connector.name, connector.category, connector.description, connector.ai?.useWhen, ...(connector.ai?.aliases ?? []), ...(connector.ai?.entities ?? []), tool.name.replaceAll("_", " "), tool.description].filter(Boolean).join(" ");
}

function retrieveTools(need: string, candidates: ModelToolBinding[], limit: number): RankedTool[] {
  const queryTerms = [...new Set(tokenise(need))];
  if (!queryTerms.length || !candidates.length) return [];
  const documents = candidates.map((candidate) => tokenise(corpusFor(candidate)));
  const averageLength = Math.max(1, documents.reduce((sum, document) => sum + document.length, 0) / documents.length);
  const documentFrequency = new Map(queryTerms.map((term) => [term, documents.filter((document) => document.includes(term)).length]));
  return candidates.map((candidate, index) => {
    const terms = documents[index];
    const counts = new Map<string, number>();
    terms.forEach((term) => counts.set(term, (counts.get(term) ?? 0) + 1));
    const score = queryTerms.reduce((total, term) => {
      const frequency = counts.get(term) ?? 0;
      if (!frequency) return total;
      const df = documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (documents.length - df + 0.5) / (df + 0.5));
      const k1 = 1.2;
      const b = 0.75;
      return total + idf * (frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * terms.length / averageLength));
    }, 0);
    return { ...candidate, score };
  }).filter((candidate) => candidate.score > 0)
    .sort((left, right) => right.score - left.score || connectorFunctionName(left).localeCompare(connectorFunctionName(right)))
    .slice(0, limit);
}

function mentionedConnectorTools(message: string, manifests: ConnectorManifest[], excludedIds: string[]): ModelToolBinding[] {
  const ids = [...new Set(Array.from(message.matchAll(/@([a-z0-9][a-z0-9-]*)/gi), (match) => match[1].toLocaleLowerCase()))];
  const byId = new Map(manifests.filter((connector) => !excludedIds.includes(connector.id)).map((connector) => [connector.id.toLocaleLowerCase(), connector]));
  return ids.flatMap((id) => {
    const connector = byId.get(id);
    if (!connector) return [];
    return (connector.tools ?? []).filter((tool) => connector.access !== "read" || tool.access === "read").map((tool) => ({ connector, tool }));
  });
}

function createFunctionSet(toolBindings: ModelToolBinding[]) {
  const definitions: ModelFunctionTool[] = [];
  const bindingByName = new Map<string, ModelToolBinding>();
  for (const binding of toolBindings) {
    const definition = makeConnectorFunction(binding);
    if (!definition) continue;
    definitions.push(definition);
    bindingByName.set(definition.function.name, binding);
  }
  return { definitions, bindings: bindingByName };
}

function findToolsFunction(): ModelFunctionTool {
  return { type: "function", function: { name: FIND_TOOLS_NAME, description: "Find connector tools for a need that is not covered by the currently exposed tools.", parameters: { type: "object", properties: { need: { type: "string", description: "Short description of the capability or information needed." } }, required: ["need"], additionalProperties: false } } };
}

function initialFunctionSet(input: ChatModelInput) {
  const query = [...input.previousTurns.slice(-4).map((turn) => turn.content), input.message].join(" ");
  const connected = manifestTools(input.manifests, input.excludedIds).filter((binding) => binding.connector.status === "connected" && exposedParams(binding.tool));
  const retrieved = retrieveTools(query, connected, 3);
  const mentioned = mentionedConnectorTools(input.message, input.manifests, input.excludedIds)
    .filter((binding) => exposedParams(binding.tool));
  const candidates = [...retrieved, ...mentioned]
    .filter((binding, index, all) => all.findIndex((item) => connectorFunctionName(item) === connectorFunctionName(binding)) === index)
    .slice(0, 4);
  const connectorFunctions = createFunctionSet(candidates);
  return { definitions: [findToolsFunction(), ...connectorFunctions.definitions].slice(0, 5), bindings: connectorFunctions.bindings };
}

function findToolsResults(need: string, manifests: ConnectorManifest[], excludedIds: string[]) {
  const connected = manifestTools(manifests, excludedIds).filter((binding) => binding.connector.status === "connected" && exposedParams(binding.tool));
  const matches = retrieveTools(need, connected, 5);
  const functions = createFunctionSet(matches);
  const descriptors = functions.definitions.map(({ function: tool }) => ({
    name: tool.name,
    description: tool.description,
    access: functions.bindings.get(tool.name)?.tool.access ?? "read",
    params: tool.parameters,
  }));
  return { matches, functions, descriptors };
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function askModel(messages: Record<string, unknown>[], tools: ModelFunctionTool[], modelId: string): Promise<ModelCompletion> {
  const response = await fetch("/api/model/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, tools, model: modelId }),
    signal: AbortSignal.timeout(95_000),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const upstreamError = objectValue(payload.error);
    const message = typeof payload.detail === "string" ? payload.detail : typeof upstreamError?.message === "string" ? upstreamError.message : "The model service returned an error.";
    throw new Error(message);
  }
  return payload as ModelCompletion;
}

async function runReadTool(binding: ModelToolBinding, args: Record<string, unknown>, modelCallId: string, events: ConnectorChatEvent[], sources: ChatModelResult["sources"], messages: Record<string, unknown>[]) {
  const { connector, tool } = binding;
  const call: ToolCallRequest = { callId: crypto.randomUUID(), connectorId: connector.id, toolName: tool.name, args, sample: connector.status === "sample" };
  events.push({ type: "tool_start", callId: call.callId, connectorId: connector.id, connectorName: connector.name, label: tool.name.replaceAll("_", " ") });
  const start = performance.now();
  try {
    const response = await fetch("/api/connectors/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call, tool, connector: { id: connector.id, name: connector.name, access: connector.access, status: connector.status } }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await response.json().catch(() => ({})) as { ok?: boolean; summary?: string; items?: { id?: string; title?: string; url?: string | null }[]; sample?: boolean; error?: string };
    const summary = redactUntrustedText(typeof payload.summary === "string" ? payload.summary : "The connector returned no summary.");
    const items = (payload.items ?? []).slice(0, 5).map((item) => ({
      id: redactUntrustedText(item.id ?? ""),
      title: redactUntrustedText(item.title ?? ""),
      ...(item.url ? { url: redactUntrustedText(item.url) } : {}),
    }));
    const ok = response.ok && payload.ok === true;
    const sample = payload.sample ?? call.sample;
    events.push({
      type: "tool_end", callId: call.callId, status: ok ? "ok" : "error", summary, sample,
      durationMs: Math.round(performance.now() - start), items, details: { args, result: items }, untrusted: true,
      ...(payload.error ? { error: redactUntrustedText(payload.error) } : {}),
    });
    sources.push(...items.map((item) => ({ connectorId: connector.id, connectorName: connector.name, title: item.title, url: item.url, sample })));
    messages.push({ role: "tool", tool_call_id: modelCallId, content: JSON.stringify({ ok, summary, items, sample, ...(payload.error ? { error: redactUntrustedText(payload.error) } : {}) }) });
  } catch {
    const summary = `${connector.name} could not be reached.`;
    events.push({ type: "tool_end", callId: call.callId, status: "error", summary, sample: call.sample, durationMs: Math.round(performance.now() - start), items: [], error: "Retry when the connector service is available." });
    messages.push({ role: "tool", tool_call_id: modelCallId, content: JSON.stringify({ ok: false, summary, items: [] }) });
  }
}

/** The model chooses from a small retrieved tool set and can discover more through find_tools. */
export class ToolCallingChatModel implements ChatModel {
  async respond(input: ChatModelInput): Promise<ChatModelResult> {
    let { definitions, bindings } = initialFunctionSet(input);
    const messages: Record<string, unknown>[] = [
      ...input.previousTurns.slice(-8).map((turn) => ({ role: turn.role, content: turn.content })),
      { role: "user", content: input.message },
    ];
    const events: ConnectorChatEvent[] = [];
    const sources: ChatModelResult["sources"] = [];

    try {
      for (let round = 0; round < 8; round += 1) {
        const completion = await askModel(messages, definitions, input.modelId);
        const assistant = completion.choices?.[0]?.message;
        if (!assistant) throw new Error("The model returned no assistant message.");
        const calls = Array.isArray(assistant.tool_calls) ? assistant.tool_calls : [];
        if (!calls.length) {
          return { text: typeof assistant.content === "string" && assistant.content.trim() ? redactUntrustedText(assistant.content) : "The model returned an empty response.", events, sources };
        }

        const normalizedCalls = calls.map((call) => ({
          ...call,
          id: typeof call.id === "string" && call.id ? call.id : crypto.randomUUID(),
          type: "function",
        }));
        messages.push({ role: "assistant", content: assistant.content ?? null, tool_calls: normalizedCalls });

        let discoveredFunctions: ReturnType<typeof createFunctionSet> | null = null;
        for (const modelCall of normalizedCalls) {
          if (modelCall.function?.name === FIND_TOOLS_NAME) {
            let need = "";
            try {
              const args = objectValue(JSON.parse(modelCall.function.arguments || "{}"));
              need = typeof args?.need === "string" ? args.need.trim() : "";
            } catch {
              need = "";
            }
            const results = findToolsResults(need, input.manifests, input.excludedIds);
            discoveredFunctions = results.functions;
            messages.push({ role: "tool", tool_call_id: modelCall.id, content: JSON.stringify({ tools: results.descriptors }) });
            continue;
          }
          const binding = bindings.get(modelCall.function?.name);
          if (!binding) {
            messages.push({ role: "tool", tool_call_id: modelCall.id, content: JSON.stringify({ ok: false, error: "The selected tool is unavailable." }) });
            continue;
          }
          const { connector, tool } = binding;
          if (connector.status !== "connected" && connector.status !== "sample") {
            return {
              text: `Connect ${connector.name} to continue.`,
              events: [...events, { type: "connect_required", connectorName: connector.name, reason: "The model selected a connector that is not connected." }],
              sources,
            };
          }
          let args: Record<string, unknown>;
          try {
            const parsed = objectValue(JSON.parse(modelCall.function.arguments || "{}"));
            if (!parsed) throw new Error("Tool arguments must be an object.");
            args = parsed;
          } catch {
            messages.push({ role: "tool", tool_call_id: modelCall.id, content: JSON.stringify({ ok: false, error: "The selected tool arguments were invalid JSON." }) });
            continue;
          }

          if (tool.access === "write") {
            if (connector.access !== "read_write") {
              messages.push({ role: "tool", tool_call_id: modelCall.id, content: JSON.stringify({ ok: false, error: "This connector does not permit writes." }) });
              continue;
            }
            const call: ToolCallRequest = { callId: crypto.randomUUID(), connectorId: connector.id, toolName: tool.name, args, sample: connector.status === "sample" };
            const title = `${tool.name.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())} in ${connector.name}`;
            return {
              text: "Review the proposed change below. It will wait for your approval.",
              events: [...events, { type: "confirm_required", call, connectorName: connector.name, title, preview: args }],
              sources,
            };
          }

          await runReadTool(binding, args, modelCall.id, events, sources, messages);
        }
        if (discoveredFunctions) {
          definitions = discoveredFunctions.definitions;
          bindings = discoveredFunctions.bindings;
        }
      }
      return { text: "The model reached the tool-call round limit.", events, sources };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown model error.";
      return { text: `Model chat is unavailable: ${redactUntrustedText(detail)}`, events, sources };
    }
  }
}

export async function approveWrite(call: ToolCallRequest, connector: ConnectorManifest, tool: ConnectorTool): Promise<{ ok: boolean; summary: string; sample?: boolean; error?: string }> {
  const connectorData = { id: connector.id, name: connector.name, access: connector.access, status: connector.status };
  const failure = (payload: Record<string, unknown>, fallback: string) => {
    const summary = typeof payload.summary === "string" ? payload.summary : typeof payload.detail === "string" ? payload.detail : fallback;
    return { ok: false, summary: redactUntrustedText(summary), error: typeof payload.error === "string" ? redactUntrustedText(payload.error) : "Retry after reconnecting." };
  };
  try {
    const approved = await fetch("/api/connectors/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ call, tool, connector: connectorData }) });
    const approvalPayload = await approved.json().catch(() => ({})) as Record<string, unknown>;
    if (!approved.ok || typeof approvalPayload.approvalId !== "string") return failure(approvalPayload, "The approval could not be recorded.");
    const response = await fetch("/api/connectors/execute", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ call, tool, connector: connectorData, approvalId: approvalPayload.approvalId }), signal: AbortSignal.timeout(15_000) });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok || typeof payload.ok !== "boolean" || typeof payload.summary !== "string") return failure(payload, "The action could not be completed.");
    return { ok: payload.ok, summary: redactUntrustedText(payload.summary), ...(typeof payload.sample === "boolean" ? { sample: payload.sample } : {}), ...(typeof payload.error === "string" ? { error: redactUntrustedText(payload.error) } : {}) };
  } catch {
    return { ok: false, summary: "The action could not be completed.", error: "Retry when the connector service is available." };
  }
}
