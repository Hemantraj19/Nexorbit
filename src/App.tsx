import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { seededIncident, timeline } from "./demoData";
import WorkflowStudio from "./WorkflowStudio";
import RipplesPage from "./RipplesPage";
import { InvestigationWorkspace, InvestigationsPage, type InvestigationMode } from "./InvestigationWorkspace";
import { CustomAgentsPage } from "./CustomAgentsPage";
import { normalizeAgent, type AgentDraft, type AgentProfile } from "./agentTypes";
import { ConnectorsPage } from "./ConnectorsPage";
import { CONNECTOR_CATALOG, CONNECTOR_STATE_KEY, getConnectorStatus, getWorkflowConnectors, readConnectorConnections, type ConnectorConnection } from "./connectorTypes";
import { ConnectorRegistry, useConnectorManifests, type ConnectorManifest } from "./connectorRegistry";
import { approveWrite, ToolCallingChatModel, type ConnectorChatEvent, type ToolCallRequest } from "./connectorChat";
import { ConnectorIcon } from "./ConnectorIcon";
import "./chat-connectors.css";

type Section = "chat" | "overview" | "investigations" | "workflows" | "agents" | "connectors" | "ripples";
type Route = { section: Section; investigationId?: string };
type ChatSource = { connectorId: string; connectorName: string; title: string; url?: string; sample: boolean };
type ChatMessage = { id: string; role: "user" | "assistant"; text: string; status?: "running" | "done"; events?: ConnectorChatEvent[]; sources?: ChatSource[]; pendingCall?: ToolCallRequest; pendingExpiresAt?: number; retryText?: string };
type ChatSession = { id: string; title: string; messages: ChatMessage[]; connectorsEnabled?: boolean; disabledConnectorIds?: string[] };
type LocalDraft = { id: string; title: string; chatId: string };
type Theme = "light" | "dark";
type ApiHealth = { status: string; service: string; mode: string };
type ModelOption = { id: string; tools: boolean | null };
type ConnectionState = "checking" | "connected" | "unavailable";

const navigation: { id: Section; label: string; icon: string }[] = [
  { id: "chat", label: "Chat", icon: "chat" },
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "investigations", label: "Investigations", icon: "search" },
  { id: "workflows", label: "Workflows", icon: "workflow" },
  { id: "agents", label: "Agents", icon: "agents" },
  { id: "connectors", label: "Connectors", icon: "connectors" },
  { id: "ripples", label: "Ripples", icon: "ripples" },
];

const sampleScenarios = [
  "Payments API latency increased after deployment.",
  "Review the sample deployment context for the checkout service.",
  "Find a runbook for investigating service latency.",
];
const chatModel = new ToolCallingChatModel();

function readInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem("nexorbit-theme-v2");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // The selected theme still works for this browser session.
  }
  return "dark";
}

function readChatSessions(): ChatSession[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem("nexorbit-chat-sessions-v1") ?? "null");
    if (Array.isArray(value)) {
      const sessions = value.filter((item): item is ChatSession => {
        if (typeof item !== "object" || item === null || !("id" in item) || !("title" in item) || !("messages" in item)) return false;
        const candidate = item as ChatSession;
        return typeof candidate.id === "string" && typeof candidate.title === "string" && Array.isArray(candidate.messages) && candidate.messages.every((message) =>
          typeof message.id === "string" && (message.role === "user" || message.role === "assistant") && typeof message.text === "string",
        );
      });
      if (sessions.length > 0) return sessions;
    }
  } catch {
    // A malformed or unavailable history starts with a fresh local chat.
  }
  return [{ id: "chat-1", title: "New chat", messages: [] }];
}

function readLocalDrafts(): LocalDraft[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem("nexorbit-investigation-drafts-v1") ?? "null");
    if (Array.isArray(value)) return value.filter((item): item is LocalDraft => typeof item === "object" && item !== null && "id" in item && "title" in item && "chatId" in item && typeof item.id === "string" && typeof item.title === "string" && typeof item.chatId === "string");
  } catch {
    // A malformed or unavailable draft store does not prevent chat from opening.
  }
  return [];
}

function readCustomAgents(): { agents: AgentProfile[]; error: boolean } {
  try {
    const raw = window.localStorage.getItem("nexorbit-custom-agents-v1");
    if (raw === null) return { agents: [], error: false };
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return { agents: [], error: true };
    return { agents: value.flatMap((item) => { const agent = normalizeAgent(item); return agent ? [agent] : []; }), error: false };
  } catch {
    // A malformed or inaccessible agent store does not prevent the workspace from opening.
    return { agents: [], error: true };
  }
}

function readRoute(): Route {
  const path = window.location.hash.replace(/^#\/?/, "");
  const investigation = path.match(/^investigation\/([^/]+)$/);
  if (investigation) return { section: "investigations", investigationId: investigation[1] };
  const section = navigation.find((item) => item.id === path)?.id;
  return { section: section ?? "chat" };
}

function Icon({ name, className }: { name: string; className?: string }) {
  const paths: Record<string, ReactNode> = {
    chat: <><path d="M3 4.5h14v9H9l-4 3v-3H3z" /><path d="M6.5 8h7M6.5 10.5h4" /></>,
    overview: <path d="m3 9 7-6 7 6v7a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1V9Z" />,
    search: <><circle cx="8.8" cy="8.8" r="5.8" /><path d="m13.2 13.2 4 4" /></>,
    workflow: <><rect x="3" y="3" width="5" height="5" rx="1" /><rect x="12" y="12" width="5" height="5" rx="1" /><path d="M8 5.5h4v9h-4" /></>,
    agents: <><circle cx="7.2" cy="6.2" r="2.6" /><path d="M2.8 16a4.4 4.4 0 0 1 8.8 0M13 4.2a2.6 2.6 0 0 1 0 5.1m1.1 2.3a4.4 4.4 0 0 1 3.1 4.2" /></>,
    connectors: <path d="M7.4 12.6 5.7 14.3a3.2 3.2 0 0 1-4.5-4.5l3.2-3.2a3.2 3.2 0 0 1 4.5 0M12.6 7.4l1.7-1.7a3.2 3.2 0 0 1 4.5 4.5l-3.2 3.2a3.2 3.2 0 0 1-4.5 0M6.7 13.3l6.6-6.6" />,
    ripples: <path d="M2.5 16.5V10m5 6.5V4m5 12.5V7m5 9.5V2.5" />,
    arrow: <path d="M3.5 10h12m-5-5 5 5-5 5" />,
    external: <><path d="M11 3h6v6M17 3l-8 8" /><path d="M14 11v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
    document: <><path d="M4 2.5h6l4 4v9H4zM10 2.5v4h4M6.5 10h5M6.5 12.5h5" /></>,
    check: <path d="m4 10 4 4 8-8" />,
    download: <><path d="M10 2.5v10m-4-4 4 4 4-4" /><path d="M3 13.5v3h14v-3" /></>,
  };
  return <svg className={className} viewBox="0 0 20 20" aria-hidden="true">{paths[name] ?? paths.document}</svg>;
}

function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [workflowRailExpanded, setWorkflowRailExpanded] = useState(false);
  const [health, setHealth] = useState<ApiHealth | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [selectedModelId, setSelectedModelId] = useState(() => {
    try { return window.localStorage.getItem("nexorbit-model-choice-v1") ?? ""; }
    catch { return ""; }
  });
  const [modelListError, setModelListError] = useState("");
  const [chatSessions, setChatSessions] = useState<ChatSession[]>(readChatSessions);
  const [activeChatId, setActiveChatId] = useState(() => chatSessions[0]?.id ?? "chat-1");
  const [openChatMenuId, setOpenChatMenuId] = useState<string | null>(null);
  const [pendingDeleteChatId, setPendingDeleteChatId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [localDrafts, setLocalDrafts] = useState<LocalDraft[]>(readLocalDrafts);
  const [initialAgentStore] = useState(readCustomAgents);
  const [customAgents, setCustomAgents] = useState<AgentProfile[]>(initialAgentStore.agents);
  const [customAgentLoadError, setCustomAgentLoadError] = useState(initialAgentStore.error);
  const [customAgentsWriteError, setCustomAgentsWriteError] = useState(false);
  const customAgentsStorageError = customAgentLoadError || customAgentsWriteError;
  const [investigationMode, setInvestigationMode] = useState<InvestigationMode>("sample");
  const [searchText, setSearchText] = useState("");
  const [connectorConnections, setConnectorConnections] = useState(readConnectorConnections);
  const registryManifests = useConnectorManifests();
  const chatManifests = useMemo(() => registryManifests.map((manifest) => {
    const connection = connectorConnections[manifest.id];
    if (!connection) return manifest;
    return { ...manifest, access: connection.status === "connected" && connection.access === "read" ? "read" : manifest.access };
  }), [registryManifests, connectorConnections]);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const chatSequence = useRef(1);
  const chatDeleteMenuItemRef = useRef<HTMLButtonElement>(null);
  const chatDeleteCancelRef = useRef<HTMLButtonElement>(null);
  const activeChat = chatSessions.find((session) => session.id === activeChatId) ?? chatSessions[0];
  const isEmptyChat = route.section === "chat" && activeChat?.messages.length === 0;

  useEffect(() => {
    if (pendingDeleteChatId) chatDeleteCancelRef.current?.focus();
    else if (openChatMenuId) chatDeleteMenuItemRef.current?.focus();
  }, [openChatMenuId, pendingDeleteChatId]);

  const navigate = useCallback((path: string) => {
    if (window.location.hash === `#${path}`) setRoute(readRoute());
    else window.location.hash = path;
  }, []);

  useEffect(() => {
    const updateRoute = () => setRoute(readRoute());
    window.addEventListener("hashchange", updateRoute);
    return () => window.removeEventListener("hashchange", updateRoute);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("nexorbit-theme-v2", theme);
    } catch {
      // The selected theme still applies for this session.
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem("nexorbit-chat-sessions-v1", JSON.stringify(chatSessions));
    } catch {
      // Chat sessions remain available in memory for this browser session.
    }
  }, [chatSessions]);

  useEffect(() => {
    try {
      window.localStorage.setItem("nexorbit-investigation-drafts-v1", JSON.stringify(localDrafts));
    } catch {
      // Local drafts still work in memory if browser storage is unavailable.
    }
  }, [localDrafts]);

  useEffect(() => {
    if (customAgentLoadError) return;
    try {
      window.localStorage.setItem("nexorbit-custom-agents-v1", JSON.stringify(customAgents));
      setCustomAgentsWriteError(false);
    } catch {
      setCustomAgentsWriteError(true);
    }
  }, [customAgentLoadError, customAgents]);

  useEffect(() => {
    try { window.localStorage.setItem(CONNECTOR_STATE_KEY, JSON.stringify(connectorConnections)); }
    catch { /* Connector status remains available for this session. */ }
  }, [connectorConnections]);

  useEffect(() => {
    const refreshConnectionGrants = () => setConnectorConnections(readConnectorConnections());
    const onStorage = (event: StorageEvent) => { if (event.key === CONNECTOR_STATE_KEY) refreshConnectionGrants(); };
    window.addEventListener("focus", refreshConnectionGrants);
    window.addEventListener("storage", onStorage);
    const timer = window.setInterval(refreshConnectionGrants, 30_000);
    return () => { window.removeEventListener("focus", refreshConnectionGrants); window.removeEventListener("storage", onStorage); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    for (const [id, connection] of Object.entries(connectorConnections)) {
      const manifest = ConnectorRegistry.get(id);
      if (!manifest) continue;
      const status: ConnectorManifest["status"] = connection.status === "connected" ? "connected" : connection.status === "sample" ? "sample" : connection.status === "not-connected" ? "not_connected" : "needs_attention";
      if (manifest.status !== status) ConnectorRegistry.upsert({ ...manifest, status });
    }
  }, [connectorConnections]);

  useEffect(() => {
    setCustomAgents((current) => {
      let changed = false;
      const next = current.map((agent) => {
        const hasDisconnectedConnector = agent.connectors.some((reference) => {
          const definition = CONNECTOR_CATALOG.find((connector) => reference.id === connector.id || reference.id === connector.name || reference.name.toLocaleLowerCase() === connector.name.toLocaleLowerCase());
          return definition ? getConnectorStatus(definition, connectorConnections) !== "connected" : false;
        });
        const status = hasDisconnectedConnector && agent.status === "ready" ? "needs-attention" : !hasDisconnectedConnector && agent.status === "needs-attention" ? "ready" : agent.status;
        if (status === agent.status) return agent;
        changed = true;
        return { ...agent, status };
      });
      return changed ? next : current;
    });
  }, [connectorConnections]);

  const updateConnectorConnection = useCallback((connectorId: string, next: ConnectorConnection | null) => {
    const update: ConnectorConnection = next ?? { status: "not-connected", access: "read", source: "sample-verifier" };
    setConnectorConnections((current) => ({ ...current, [connectorId]: update }));
    const manifest = ConnectorRegistry.get(connectorId);
    if (manifest) {
      const status: ConnectorManifest["status"] = update.status === "connected" ? "connected" : update.status === "sample" ? "sample" : update.status === "not-connected" ? "not_connected" : "needs_attention";
      ConnectorRegistry.upsert({ ...manifest, status, lastVerifiedAt: update.verifiedAt ? new Date(update.verifiedAt).toISOString() : manifest.lastVerifiedAt });
    }
  }, []);

  const checkApi = useCallback(async () => {
    setConnection("checking");
    try {
      const response = await fetch("/api/health");
      if (!response.ok) throw new Error(`API returned ${response.status}`);
      setHealth((await response.json()) as ApiHealth);
      setConnection("connected");
    } catch {
      setHealth(null);
      setConnection("unavailable");
    }
  }, []);

  useEffect(() => { void checkApi(); }, [checkApi]);

  useEffect(() => {
    let active = true;
    void fetch("/api/model/models").then(async (response) => {
      const payload = await response.json().catch(() => ({})) as { models?: ModelOption[]; defaultModel?: string; detail?: string };
      if (!response.ok) throw new Error(payload.detail ?? "Could not load models from the configured endpoint.");
      const options = Array.isArray(payload.models) ? payload.models.filter((item) => item && typeof item.id === "string") : [];
      if (!options.length) throw new Error("The configured endpoint returned no selectable models.");
      if (!active) return;
      setModelOptions(options);
      setSelectedModelId((current) => {
        const preferred = current && options.some((item) => item.id === current) ? current : "";
        return preferred || (payload.defaultModel && options.some((item) => item.id === payload.defaultModel) ? payload.defaultModel : options[0].id);
      });
      setModelListError("");
    }).catch((error: unknown) => {
      if (active) setModelListError(error instanceof Error ? error.message : "Could not load models from the configured endpoint.");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedModelId) return;
    try { window.localStorage.setItem("nexorbit-model-choice-v1", selectedModelId); }
    catch { /* The chosen model still applies for this browser session. */ }
  }, [selectedModelId]);

  const startNewChat = useCallback(() => {
    if (activeChat?.title === "New chat" && activeChat.messages.length === 0) {
      setDraftText("");
      navigate("chat");
      window.setTimeout(() => composerRef.current?.focus(), 0);
      return;
    }
    const id = `chat-${Date.now()}-${chatSequence.current++}`;
    setChatSessions((current) => [{ id, title: "New chat", messages: [] }, ...current]);
    setActiveChatId(id);
    setDraftText("");
    navigate("chat");
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }, [activeChat, navigate]);

  const selectChat = useCallback((id: string) => {
    setActiveChatId(id);
    setDraftText("");
    setOpenChatMenuId(null);
    setPendingDeleteChatId(null);
    navigate("chat");
  }, [navigate]);

  const deleteChat = useCallback((id: string) => {
    const session = chatSessions.find((item) => item.id === id);
    if (!session) return;
    const remaining = chatSessions.filter((item) => item.id !== id);
    const fallback = remaining[0] ?? { id: `chat-${Date.now()}-${chatSequence.current++}`, title: "New chat", messages: [] };
    setChatSessions(remaining.length ? remaining : [fallback]);
    setLocalDrafts((current) => current.filter((draft) => draft.chatId !== id));
    if (activeChatId === id) {
      setActiveChatId(fallback.id);
      setDraftText("");
      navigate("chat");
    }
    setOpenChatMenuId(null);
    setPendingDeleteChatId(null);
  }, [activeChatId, chatSessions, navigate]);

  const persistCustomAgents = (next: AgentProfile[]) => {
    try {
      window.localStorage.setItem("nexorbit-custom-agents-v1", JSON.stringify(next));
      setCustomAgentLoadError(false);
      setCustomAgentsWriteError(false);
      return true;
    } catch {
      setCustomAgentsWriteError(true);
      return false;
    }
  };

  const retryPersistCustomAgents = () => {
    if (!customAgentLoadError) return persistCustomAgents(customAgents);
    const latest = readCustomAgents();
    setCustomAgentLoadError(latest.error);
    if (latest.error) return false;
    setCustomAgents(latest.agents);
    setCustomAgentsWriteError(false);
    return true;
  };

  const createCustomAgent = (agent: AgentDraft) => {
    const next = [{ ...agent, id: crypto.randomUUID() }, ...customAgents];
    setCustomAgents(next);
    return persistCustomAgents(next);
  };

  const updateCustomAgent = (agent: AgentProfile) => {
    const next = customAgents.map((item) => item.id === agent.id ? agent : item);
    setCustomAgents(next);
    return persistCustomAgents(next);
  };

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        startNewChat();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [startNewChat]);

  const submitChatText = async (text: string, sessionId: string) => {
    const trimmed = text.trim();
    const session = chatSessions.find((item) => item.id === sessionId);
    if (!trimmed || !session) return;
    const messageId = `${Date.now()}-${chatSequence.current++}`;
    const previousTurns = session.messages.filter((message) => message.role === "user" || message.status === "done").slice(-8).map((message) => ({ role: message.role, content: message.text }));
    const disabled = session.connectorsEnabled === false ? chatManifests.map((manifest) => manifest.id) : session.disabledConnectorIds ?? [];
    setChatSessions((current) => current.map((item) => item.id !== sessionId ? item : {
      ...item,
      title: item.title === "New chat" ? (trimmed.length > 48 ? `${trimmed.slice(0, 48)}…` : trimmed) : item.title,
      messages: [...item.messages, { id: `${messageId}-user`, role: "user", text: trimmed }, { id: `${messageId}-assistant`, role: "assistant", text: "Checking connected systems…", status: "running", retryText: trimmed }],
    }));
    setLocalDrafts((current) => current.some((draft) => draft.chatId === sessionId && draft.title === trimmed) ? current : [{ id: messageId, title: trimmed, chatId: sessionId }, ...current]);
    setDraftText("");
    const result = await chatModel.respond({ message: trimmed, previousTurns, manifests: chatManifests, excludedIds: disabled, modelId: selectedModelId });
    const pendingCall = result.events.find((event): event is Extract<ConnectorChatEvent, { type: "confirm_required" }> => event.type === "confirm_required")?.call;
    setChatSessions((current) => current.map((item) => item.id !== sessionId ? item : {
      ...item,
      messages: item.messages.map((message) => message.id === `${messageId}-assistant` ? { ...message, text: result.text, status: "done", events: result.events, sources: result.sources, ...(pendingCall ? { pendingCall, pendingExpiresAt: Date.now() + 600_000 } : {}) } : message),
    }));
  };

  const submitChat = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const mentions = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="chat-mention"]')].map((input) => `@${input.value}`);
    if (activeChat) void submitChatText([...mentions, draftText].filter(Boolean).join(" "), activeChat.id);
  };

  const setChatPreference = (chatId: string, update: Partial<Pick<ChatSession, "connectorsEnabled" | "disabledConnectorIds">>) => {
    setChatSessions((current) => current.map((session) => session.id === chatId ? { ...session, ...update } : session));
  };

  const openConnectorFlow = (connectorId: string) => {
    const open = () => window.dispatchEvent(new CustomEvent("nexorbit:open-connector", { detail: connectorId }));
    if (route.section !== "connectors") {
      navigate("connectors");
      window.setTimeout(open, 80);
    } else open();
  };

  const approveChatWrite = async (sessionId: string, messageId: string, call: ToolCallRequest) => {
    const connector = ConnectorRegistry.getLatest(call.connectorId);
    const tool = connector?.tools?.find((item) => item.name === call.toolName);
    const usable = connector && (connector.status === "connected" || connector.status === "sample");
    const permitted = connector?.access === "read_write" && tool?.access === "write";
    if (!connector || !tool || !usable || !permitted) {
      const summary = !connector || !usable ? "This connector is no longer connected. Nothing was run." : "This connector's write access changed. Nothing was run.";
      const name = connector?.name ?? call.connectorId;
      const label = tool?.name.replaceAll("_", " ") ?? call.toolName.replaceAll("_", " ");
      const events: ConnectorChatEvent[] = [
        { type: "tool_start", callId: call.callId, connectorId: call.connectorId, connectorName: name, label },
        { type: "tool_end", callId: call.callId, status: "error", summary, sample: call.sample, durationMs: 0, items: [], error: "Reconnect the connector, then retry." },
      ];
      setChatSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, messages: session.messages.map((message) => message.id === messageId ? { ...message, pendingCall: undefined, text: `${message.text} ${summary}`, events: [...(message.events ?? []), ...events] } : message) }));
      return;
    }
    const start = performance.now();
    const result = await approveWrite(call, connector, tool);
    const endEvent: ConnectorChatEvent = { type: "tool_end", callId: call.callId, status: result.ok ? "ok" : "error", summary: result.summary, sample: result.sample ?? false, durationMs: Math.round(performance.now() - start), items: [], ...(result.error ? { error: result.error } : {}) };
    setChatSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, messages: session.messages.map((message) => message.id === messageId ? { ...message, pendingCall: undefined, text: result.ok ? `${message.text} ${result.summary}` : `${message.text} ${result.summary}`, events: [...(message.events ?? []), { type: "tool_start", callId: call.callId, connectorId: connector.id, connectorName: connector.name, label: tool.name.replaceAll("_", " ") }, endEvent] } : message) }));
  };

  const cancelChatWrite = (sessionId: string, messageId: string) => {
    setChatSessions((current) => current.map((session) => session.id !== sessionId ? session : { ...session, messages: session.messages.map((message) => message.id === messageId ? { ...message, pendingCall: undefined, text: "The user declined the change. Nothing was run." } : message) }));
  };

  const chooseScenario = (scenario: string) => {
    setDraftText(scenario);
    composerRef.current?.focus();
  };

  const apiStatus = connection === "connected" ? "ONLINE" : connection === "unavailable" ? "UNAVAILABLE" : "CHECKING";
  const currentSection = navigation.find((item) => item.id === route.section)?.label ?? "Overview";
  const isWorkflowPage = route.section === "workflows" && !route.investigationId;
  const isRipplesPage = route.section === "ripples" && !route.investigationId;
  const isCanvasPage = isWorkflowPage || isRipplesPage;
  const isConnectorsPage = route.section === "connectors";
  const isDocumentPage = ["investigations", "agents", "connectors"].includes(route.section);

  return (
    <div className={`app-shell${isWorkflowPage ? " app-shell-workflows" : ""}${isRipplesPage ? " app-shell-ripples" : ""}${isDocumentPage ? " app-shell-document" : ""}${isConnectorsPage ? " app-shell-connectors" : ""}`}>
      <aside className={`sidebar${isWorkflowPage ? " workflow-sidebar" : ""}${isRipplesPage ? " ripple-sidebar" : ""}${workflowRailExpanded && isWorkflowPage ? " workflow-sidebar-expanded" : ""}`}>
        <div className="sidebar-top">
          <a className="brand" href="#chat" aria-label="Nexorbit chat">
            <span className="brand-mark" aria-hidden="true"><span /></span><span className="brand-name">NEXORBIT</span>
          </a>
          {isWorkflowPage && <button type="button" className="workflow-rail-expand" title={workflowRailExpanded ? "Collapse navigation" : "Expand navigation"} aria-label={workflowRailExpanded ? "Collapse navigation" : "Expand navigation"} aria-expanded={workflowRailExpanded} onClick={() => setWorkflowRailExpanded((value) => !value)}>☰</button>}
          <button className="new-chat" type="button" title={isCanvasPage ? "New chat" : undefined} onClick={startNewChat}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.25v13.5M3.25 10h13.5" /></svg>
            <span>New chat</span><kbd>Ctrl K</kbd>
          </button>
          <nav className="primary-nav" aria-label="Workspace sections">
            {navigation.map((item) => (
              <a className={`nav-item ${route.section === item.id ? "nav-item-active" : ""}`} href={`#${item.id}`} key={item.id} title={isCanvasPage ? item.label : undefined} aria-current={route.section === item.id ? "page" : undefined}>
                <Icon name={item.icon} />{isCanvasPage ? <span className="workflow-nav-label">{item.label}</span> : item.label}
              </a>
            ))}
          </nav>
          <div className="sidebar-chat-history">
            <div className="sidebar-section-heading"><span>RECENT CHATS</span><span>{chatSessions.length.toString().padStart(2, "0")}</span></div>
            {chatSessions.map((session) => {
              const isActive = activeChat?.id === session.id && route.section === "chat";
              const menuIsOpen = openChatMenuId === session.id;
              return <div className={`chat-history-item${isActive ? " is-active" : ""}`} key={session.id} onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setOpenChatMenuId(null);
                  setPendingDeleteChatId(null);
                }
              }} onKeyDown={(event) => {
                if (event.key === "Escape" && menuIsOpen) {
                  event.preventDefault();
                  setOpenChatMenuId(null);
                  setPendingDeleteChatId(null);
                  event.currentTarget.querySelector<HTMLButtonElement>(".chat-session-menu-trigger")?.focus();
                }
              }}>
                <button className={`chat-session-link${isActive ? " chat-session-active" : ""}`} type="button" onClick={() => selectChat(session.id)} aria-current={isActive ? "page" : undefined}>
                  <Icon name="chat" /><span>{session.title}</span>
                </button>
                <button className="chat-session-menu-trigger" type="button" aria-label={`Options for ${session.title}`} aria-haspopup="true" aria-expanded={menuIsOpen} onClick={() => {
                  setOpenChatMenuId(menuIsOpen ? null : session.id);
                  setPendingDeleteChatId(null);
                }}>
                  <span aria-hidden="true">⋯</span>
                </button>
                {menuIsOpen && (pendingDeleteChatId === session.id ? <div className="chat-session-menu chat-session-menu-confirming" role="group" aria-label={`Confirm deleting ${session.title}`}>
                  <p className="chat-session-confirm-title">Delete “{session.title}”?</p>
                  <p className="chat-session-confirm-copy">{localDrafts.some((draft) => draft.chatId === session.id) ? "This also removes its saved drafts. This can't be undone." : "This can't be undone."}</p>
                  <div className="chat-session-confirm-actions">
                    <button ref={chatDeleteCancelRef} type="button" className="chat-session-confirm-cancel" onClick={() => setPendingDeleteChatId(null)}>Cancel</button>
                    <button type="button" className="chat-session-confirm-delete" onClick={() => deleteChat(session.id)}>Delete</button>
                  </div>
                </div> : <div className="chat-session-menu" role="group" aria-label={`Options for ${session.title}`}>
                  <button ref={chatDeleteMenuItemRef} type="button" className="chat-session-menu-delete" onClick={() => setPendingDeleteChatId(session.id)}>Delete chat</button>
                </div>)}
              </div>;
            })}
          </div>
          <div className="sidebar-scenarios">
            <div className="sidebar-section-heading"><span>SAMPLE INVESTIGATION</span></div>
            <button className="scenario-item" type="button" onClick={() => navigate("investigation/payments-latency")}>
              <Icon name="document" /><span>{seededIncident.title}</span>
            </button>
          </div>
        </div>
        <div className="workspace-footer">
          <div className="workspace-row"><span className="workspace-avatar">N</span><span className="workspace-footer-copy"><strong>Nexorbit Workspace</strong><small>Local demo environment</small></span></div>
          <div className="profile-row"><span className="profile-avatar">R</span><span className="profile-copy"><strong>Local operator</strong><small>No account connected</small></span></div>
        </div>
      </aside>

      <main className={`main-area${isEmptyChat ? " main-area-chat-empty" : ""}${isWorkflowPage ? " main-area-workflows" : ""}${isRipplesPage ? " main-area-ripples" : ""}${isDocumentPage ? " main-area-document" : ""}`}>
        <header className="topbar">
          <div className="breadcrumb"><a href="#chat">Nexorbit</a><span className="breadcrumb-slash">/</span><strong>{route.investigationId ? "Investigation" : currentSection}</strong></div>
          <div className="topbar-right">
            <button className={`api-pill api-pill-${connection}`} type="button" onClick={() => void checkApi()} title={health ? `${health.service} · ${health.mode} · Local demo environment` : "Local demo environment. Recheck API status"} aria-label={`Demo mode. Local API ${apiStatus.toLowerCase()}. Recheck status`}>
              <i className={`api-dot api-${connection}`} /> Demo · API {apiStatus.toLowerCase()}
            </button>
            <button className="theme-toggle" type="button" title={`Switch to ${theme === "light" ? "dark" : "light"} theme`} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} onClick={() => setTheme((value) => value === "light" ? "dark" : "light")}>
              {theme === "dark" ? <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.1" /><path d="M10 1.75v2M10 16.25v2M18.25 10h-2M3.75 10h-2m14.1-5.85-1.4 1.4M5.55 14.45l-1.4 1.4m11.8 0-1.4-1.4M5.55 5.55l-1.4-1.4" /></svg> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.9 12.4A7.25 7.25 0 0 1 7.6 3.1 7.25 7.25 0 1 0 16.9 12.4Z" /></svg>}
              <span>{theme === "dark" ? "Light" : "Dark"}</span>
            </button>
          </div>
        </header>

        <div className={`page-content${isEmptyChat ? " page-content-chat-empty" : ""}${route.section === "chat" && (activeChat?.messages.length ?? 0) > 0 ? " page-content-chat-thread" : ""}${isWorkflowPage ? " page-content-workflows" : ""}${isRipplesPage ? " page-content-ripples" : ""}${isDocumentPage ? " page-content-document" : ""}${route.section === "investigations" && !route.investigationId ? " page-content-investigation-list" : ""}${route.investigationId ? " page-content-investigation-case" : ""}`} key={route.investigationId ?? route.section}>
          {route.section === "chat" && activeChat ? (
            <ChatPage session={activeChat} manifests={chatManifests} draftText={draftText} setDraftText={setDraftText} onSubmit={submitChat} onScenario={chooseScenario} composerRef={composerRef} onPreference={(update) => setChatPreference(activeChat.id, update)} onConnect={openConnectorFlow} onRetry={(text) => void submitChatText(text, activeChat.id)} onApprove={(messageId, call) => void approveChatWrite(activeChat.id, messageId, call)} onCancel={(messageId) => cancelChatWrite(activeChat.id, messageId)} models={modelOptions} selectedModelId={selectedModelId} modelListError={modelListError} onModelChange={setSelectedModelId} />
          ) : route.investigationId === seededIncident.id ? (
            <InvestigationWorkspace mode={investigationMode} setMode={setInvestigationMode} onBack={() => navigate("investigations")} />
          ) : route.investigationId ? (
            <NotFound onBack={() => navigate("investigations")} />
          ) : route.section === "overview" ? (
            <Overview drafts={localDrafts} onOpenIncident={() => navigate(`investigation/${seededIncident.id}`)} onOpenDrafts={() => navigate("investigations")} onOpenDraft={(chatId) => selectChat(chatId)} onOpenWorkflow={() => navigate("workflows")} />
          ) : route.section === "investigations" ? (
            <InvestigationsPage drafts={localDrafts} query={searchText} setQuery={setSearchText} onOpen={() => navigate(`investigation/${seededIncident.id}`)} onOpenChat={selectChat} onNew={startNewChat} mode={investigationMode} />
          ) : route.section === "workflows" ? (
            <WorkflowStudio customAgents={customAgents} connectors={getWorkflowConnectors(connectorConnections)} theme={theme} onToggleTheme={() => setTheme((value) => value === "light" ? "dark" : "light")} />
          ) : route.section === "agents" ? (
            <CustomAgentsPage agents={customAgents} storageError={customAgentsStorageError} onRetryStorage={retryPersistCustomAgents} onCreate={createCustomAgent} onUpdate={updateCustomAgent} />
          ) : route.section === "connectors" ? (
            <ConnectorsPage connections={connectorConnections} agents={customAgents} onConnectionChange={updateConnectorConnection} onUseInWorkflow={() => navigate("workflows")} />
          ) : (
            <RipplesPage />
          )}
        </div>
      </main>
    </div>
  );
}

function PageHeading({ eyebrow, title, subtitle, children }: { eyebrow: string; title: string; subtitle: string; children?: ReactNode }) {
  return <div className="page-heading"><div><p className="eyebrow"><span className="eyebrow-mark" />{eyebrow}</p><h1>{title}</h1><p className="page-subtitle">{subtitle}</p></div>{children && <div className="page-heading-actions">{children}</div>}</div>;
}

function ChatPage({ session, manifests, draftText, setDraftText, onSubmit, onScenario, composerRef, onPreference, onConnect, onRetry, onApprove, onCancel, models, selectedModelId, modelListError, onModelChange }: {
  session: ChatSession; manifests: ConnectorManifest[]; draftText: string; setDraftText: (text: string) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onScenario: (scenario: string) => void; composerRef: React.RefObject<HTMLTextAreaElement | null>;
  onPreference: (update: Partial<Pick<ChatSession, "connectorsEnabled" | "disabledConnectorIds">>) => void;
  onConnect: (id: string) => void; onRetry: (text: string) => void; onApprove: (messageId: string, call: ToolCallRequest) => void; onCancel: (messageId: string) => void;
  models: ModelOption[]; selectedModelId: string; modelListError: string; onModelChange: (id: string) => void;
}) {
  const hasMessages = session.messages.length > 0;
  const messagesRef = useRef<HTMLDivElement>(null);
  const latestMessageId = session.messages[session.messages.length - 1]?.id;
  useEffect(() => {
    const messages = messagesRef.current;
    if (!messages) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    messages.scrollTo({ top: messages.scrollHeight, behavior: reducedMotion ? "auto" : "smooth" });
  }, [latestMessageId, session.id]);
  return <section className={`chat-page ${hasMessages ? "chat-page-thread" : "chat-page-empty"}`} aria-label="Nexorbit chat">
    {hasMessages ? <div className="chat-thread">
      <header className="chat-thread-heading"><div><p className="section-kicker">CHAT SESSION</p><h1>{session.title}</h1></div></header>
      <div className="chat-messages" ref={messagesRef} aria-live="polite">{session.messages.map((message) => <article className={`chat-message chat-message-${message.role}`} key={message.id}>
        {message.role === "assistant" && <span className="chat-assistant-mark" aria-hidden="true">N</span>}
        <div className="chat-message-body">
          {message.status === "running" ? <p className="chat-running-line">{message.text}</p> : <p>{message.text}</p>}
          {message.role === "assistant" && message.events?.some((item) => item.type === "tool_start" || item.type === "tool_end") && <ChatActivity events={message.events} />}
          {message.pendingCall && <ChatConfirmCard message={message} manifests={manifests} onApprove={(call) => onApprove(message.id, call)} onCancel={() => onCancel(message.id)} />}
          {message.events?.filter((item) => item.type === "connect_required").map((event, index) => event.type === "connect_required" ? <div className="chat-connect-card" key={`${event.connectorName}-${index}`}><span>This needs {event.connectorName}.</span><button type="button" className="button button-secondary" onClick={() => onConnect(manifests.find((item) => item.name === event.connectorName)?.id ?? "")}>Connect</button><button type="button" className="text-button" onClick={() => message.retryText && onRetry(message.retryText)}>Retry</button></div> : null)}
          {message.events?.filter((item) => item.type === "tool_end" && item.status === "error").map((event, index) => event.type === "tool_end" ? <div className="chat-error-line" role="status" key={`${event.callId}-${index}`}><span>{event.error ?? event.summary}</span><button type="button" className="text-button" onClick={() => message.retryText && onRetry(message.retryText)}>Retry</button></div> : null)}
          {message.sources && message.sources.length > 0 && <ChatSources sources={message.sources} />}
        </div>
      </article>)}</div>
      <p className="chat-safety-note">Demo mode uses labeled sample data. Other connected services need an installed runtime.</p>
      <ChatComposer session={session} manifests={manifests} draftText={draftText} setDraftText={setDraftText} onSubmit={onSubmit} composerRef={composerRef} onPreference={onPreference} onConnect={onConnect} models={models} selectedModelId={selectedModelId} modelListError={modelListError} onModelChange={onModelChange} />
    </div> : <div className="chat-empty-state">
      <img className="chat-mountain" src="/nexorbit_misty_mountain.svg" alt="" aria-hidden="true" />
      <div className="chat-empty-copy"><p className="eyebrow"><span className="eyebrow-mark" />WORKSPACE</p>
        <h1>What needs a <span>closer look?</span></h1>
        <p className="hero-subtitle">Describe an operational issue, a recent change, or a system question. Start with the sample payments incident or write your own.</p>
      </div>
      <ChatComposer session={session} manifests={manifests} draftText={draftText} setDraftText={setDraftText} onSubmit={onSubmit} composerRef={composerRef} onPreference={onPreference} onConnect={onConnect} models={models} selectedModelId={selectedModelId} modelListError={modelListError} onModelChange={onModelChange} />
      <div className="chat-suggestions" aria-label="Sample prompts"><span>TRY A SAMPLE</span>
        <button type="button" onClick={() => onScenario(sampleScenarios[0])}><Icon name="ripples" />Payments API latency</button>
        <button type="button" onClick={() => onScenario(sampleScenarios[1])}><Icon name="workflow" />Review deployment</button>
        <button type="button" onClick={() => onScenario(sampleScenarios[2])}><Icon name="document" />Find a runbook</button>
      </div>
      <p className="chat-safety-note">Conversations and drafts are saved locally in this browser.</p>
    </div>}
  </section>;
}

function ChatActivity({ events }: { events: ConnectorChatEvent[] }) {
  const starts = events.filter((event): event is Extract<ConnectorChatEvent, { type: "tool_start" }> => event.type === "tool_start");
  const ends = new Map(events.filter((event): event is Extract<ConnectorChatEvent, { type: "tool_end" }> => event.type === "tool_end").map((event) => [event.callId, event]));
  const names = [...new Set(starts.map((event) => event.connectorName))];
  const count = starts.length;
  return <details className="chat-activity"><summary>Used {names.join(", ")} · {count} {count === 1 ? "step" : "steps"}</summary><div className="chat-activity-steps">{starts.map((start) => {
    const end = ends.get(start.callId);
    return <div className="chat-activity-step" key={start.callId}><strong>{start.connectorName}</strong><span>{start.label}</span><small>{end?.summary ?? "Checking"} · {end?.durationMs ?? 0} ms{end?.sample && <em>Sample</em>}</small>{end?.details && <details className="chat-raw-details"><summary>Details</summary><pre>{JSON.stringify(end.details, null, 2)}</pre></details>}</div>;
  })}</div></details>;
}

function ChatSources({ sources }: { sources: ChatSource[] }) {
  return <div className="chat-sources" aria-label="Sources">{sources.slice(0, 5).map((source, index) => <a className="chat-source-chip" href={source.url ?? "#"} target={source.url ? "_blank" : undefined} rel={source.url ? "noreferrer" : undefined} key={`${source.connectorId}-${source.title}-${index}`} onClick={(event) => { if (!source.url) event.preventDefault(); }}><ConnectorIcon connectorId={source.connectorId} /><span><strong>{source.title}</strong><small>{source.connectorName}{source.sample ? " · Sample" : ""}</small></span>{source.url && <span aria-hidden="true">↗</span>}</a>)}{sources.length > 5 && <span className="chat-source-more">+{sources.length - 5}</span>}</div>;
}

function ChatConfirmCard({ message, manifests, onApprove, onCancel }: { message: ChatMessage; manifests: ConnectorManifest[]; onApprove: (call: ToolCallRequest) => void; onCancel: () => void }) {
  const event = message.events?.find((item): item is Extract<ConnectorChatEvent, { type: "confirm_required" }> => item.type === "confirm_required");
  const call = message.pendingCall;
  const [editing, setEditing] = useState(false);
  const [args, setArgs] = useState<Record<string, unknown>>(call?.args ?? {});
  const [expired, setExpired] = useState((message.pendingExpiresAt ?? 0) <= Date.now());
  useEffect(() => {
    const expiresAt = message.pendingExpiresAt ?? 0;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) { setExpired(true); return; }
    const timeout = window.setTimeout(() => setExpired(true), remaining);
    return () => window.clearTimeout(timeout);
  }, [message.pendingExpiresAt, call?.callId]);
  const connector = manifests.find((item) => item.id === call?.connectorId);
  if (!call || !connector) return null;
  if (expired) return <p className="chat-confirm-expired" role="status">This approval expired. Nothing was run.</p>;
  const action = call.toolName.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
  const title = args.project && call.toolName.includes("create") ? `Create ${connector.name} issue in ${String(args.project)}?` : `${action} in ${connector.name}?`;
  const fields = Object.keys(args);
  return <section className="chat-confirm-card" aria-label="Confirm connector action"><h3>{event?.title ? title : title}</h3><div className="chat-confirm-preview">{fields.map((field) => <label key={field}><span>{field.replaceAll("_", " ")}</span>{editing ? <input value={String(args[field] ?? "")} onChange={(change) => setArgs((current) => ({ ...current, [field]: change.target.value }))} /> : <strong>{String(args[field] ?? "")}</strong>}</label>)}</div><div className="chat-confirm-actions">{editing ? <><button type="button" className="button button-secondary" onClick={() => setEditing(false)}>Save preview</button><button type="button" className="text-button" onClick={() => { setArgs(call.args); setEditing(false); }}>Reset</button></> : <><button type="button" className="button button-primary" onClick={() => onApprove({ ...call, args })}>Approve</button><button type="button" className="button button-secondary" onClick={() => setEditing(true)}>Edit</button><button type="button" className="text-button" onClick={onCancel}>Cancel</button></>}</div><small>{call.sample ? "Sample action · no live system will change." : "This action runs only after approval."}</small></section>;
}

function ChatComposer({ session, manifests, draftText, setDraftText, onSubmit, composerRef, onPreference, onConnect, models, selectedModelId, modelListError, onModelChange }: {
  session: ChatSession; manifests: ConnectorManifest[]; draftText: string; setDraftText: (text: string) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  composerRef: React.RefObject<HTMLTextAreaElement | null>; onPreference: (update: Partial<Pick<ChatSession, "connectorsEnabled" | "disabledConnectorIds">>) => void; onConnect: (id: string) => void;
  models: ModelOption[]; selectedModelId: string; modelListError: string; onModelChange: (id: string) => void;
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [mentionsOpen, setMentionsOpen] = useState(false);
  const [selectedMentions, setSelectedMentions] = useState<string[]>([]);
  useEffect(() => setSelectedMentions([]), [session.id]);
  const disabled = session.disabledConnectorIds ?? [];
  const connectorsEnabled = session.connectorsEnabled !== false;
  const active = connectorsEnabled ? manifests.filter((manifest) => (manifest.status === "connected" || manifest.status === "sample") && !disabled.includes(manifest.id)) : [];
  const available = manifests.filter((manifest) => manifest.status === "not_connected" || manifest.status === "needs_attention");
  const token = draftText.match(/(?:^|\s)@([a-z0-9-]*)$/i)?.[1];
  const filtered = [...manifests].filter((manifest) => `${manifest.name} ${manifest.id} ${(manifest.ai?.aliases ?? []).join(" ")}`.toLocaleLowerCase().includes((token ?? "").toLocaleLowerCase())).sort((a, b) => {
    const connectedA = a.status === "connected" || a.status === "sample" ? 0 : 1;
    const connectedB = b.status === "connected" || b.status === "sample" ? 0 : 1;
    return connectedA - connectedB || a.name.localeCompare(b.name);
  }).slice(0, 8);
  const toggleConnector = (id: string) => onPreference({ disabledConnectorIds: disabled.includes(id) ? disabled.filter((item) => item !== id) : [...disabled, id] });
  const selectMention = (manifest: ConnectorManifest) => {
    if (manifest.status !== "connected" && manifest.status !== "sample") { setMentionsOpen(false); onConnect(manifest.id); return; }
    const base = draftText.replace(/(?:^|\s)@[a-z0-9-]*$/i, " ").trimEnd();
    setDraftText(base);
    setSelectedMentions((current) => current.includes(manifest.id) ? current : [...current, manifest.id]);
    setMentionsOpen(false);
    composerRef.current?.focus();
  };
  return <form className="chat-composer" id="chat-composer" onSubmit={onSubmit}>
    {selectedMentions.map((id) => <input type="hidden" name="chat-mention" value={id} key={id} />)}
    {mentionsOpen && token !== undefined && <div className="chat-mention-menu" role="listbox" aria-label="Connectors">{filtered.map((manifest) => <button type="button" role="option" key={manifest.id} className={manifest.status === "not_connected" || manifest.status === "needs_attention" ? "is-unavailable" : ""} onMouseDown={(event) => event.preventDefault()} onClick={() => selectMention(manifest)}><ConnectorIcon connectorId={manifest.id} /><span><strong>{manifest.name}</strong><small>{manifest.category}</small></span>{manifest.status === "not_connected" || manifest.status === "needs_attention" ? <small>Connect</small> : null}</button>)}</div>}
    {selectedMentions.length > 0 && <div className="chat-selected-mentions" aria-label="Selected connectors">{selectedMentions.map((id) => { const manifest = manifests.find((item) => item.id === id); return <span className="chat-selected-mention" key={id}>@{manifest?.name ?? id}<button type="button" aria-label={`Remove @${manifest?.name ?? id}`} onClick={() => setSelectedMentions((current) => current.filter((item) => item !== id))}>×</button></span>; })}</div>}
    <label className="visually-hidden" htmlFor="chat-prompt">Write a chat message</label>
    <textarea id="chat-prompt" ref={composerRef} rows={3} value={draftText} onChange={(event) => { setDraftText(event.target.value); setMentionsOpen(/(?:^|\s)@[a-z0-9-]*$/i.test(event.target.value)); }} onKeyDown={(event) => {
      if (event.key === "Enter" && mentionsOpen && filtered[0]) { event.preventDefault(); selectMention(filtered[0]); return; }
      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
      event.preventDefault(); event.currentTarget.form?.requestSubmit();
    }} placeholder="Describe an incident, recent change, or system question…" />
    <div className="chat-composer-footer"><span>Starting a chat saves an investigation draft</span><div className="chat-composer-actions">
      <label className="chat-model-control"><span>Model</span><select aria-label="Model" value={selectedModelId} onChange={(event) => onModelChange(event.target.value)} disabled={!models.length} title={modelListError || undefined}>
        {!models.length && <option value={selectedModelId}>{selectedModelId || (modelListError ? "Unavailable" : "Loading…")}</option>}
        {models.map((model) => <option key={model.id} value={model.id}>{model.id}</option>)}
      </select>{modelListError && <small className="chat-model-status" id="chat-model-status">{modelListError}</small>}</label>
      <div className="chat-connector-control"><button type="button" className={`chat-connector-icon${active.length ? " is-active" : ""}`} title={`Connectors: Auto · ${active.length} active`} aria-label={`Connectors: Auto · ${active.length} active`} aria-expanded={popoverOpen} onClick={() => setPopoverOpen((value) => !value)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7V5a3 3 0 0 1 6 0v2M6 7h10v4a5 5 0 0 1-10 0V7ZM11 16v3m-4 0h8" /></svg>{active.length > 0 && <i />}</button>
          {popoverOpen && <div className="chat-connector-popover" role="dialog" aria-label="Connector preferences"><div className="chat-popover-heading"><strong>Let Nexorbit use connectors</strong><label className="chat-switch"><input type="checkbox" checked={session.connectorsEnabled !== false} onChange={(event) => onPreference({ connectorsEnabled: event.target.checked })} /><span /></label></div>
          {!manifests.length ? <div className="chat-connector-empty"><span>No connectors yet</span><a href="#connectors">Add connector</a></div> : <>
            <div className="chat-connector-list">{manifests.filter((manifest) => manifest.status === "connected" || manifest.status === "sample").map((manifest) => <div className="chat-connector-row" key={manifest.id}><ConnectorIcon connectorId={manifest.id} /><span><strong>{manifest.name}</strong><small>{manifest.status === "sample" ? "Sample" : "Connected"}</small></span><label className="chat-switch"><input type="checkbox" checked={!disabled.includes(manifest.id)} disabled={!connectorsEnabled} onChange={() => toggleConnector(manifest.id)} /><span /></label></div>)}</div>
            {available.length > 0 && <details className="chat-not-connected"><summary>Not connected ({available.length})</summary>{available.map((manifest) => <div className="chat-connector-row" key={manifest.id}><ConnectorIcon connectorId={manifest.id} /><span><strong>{manifest.name}</strong><small>{manifest.category}</small></span><button type="button" className="text-button" onClick={() => { setPopoverOpen(false); onConnect(manifest.id); }}>Connect</button></div>)}</details>}
            <a href="#connectors" className="chat-manage-connectors" onClick={() => setPopoverOpen(false)}>Manage connectors</a>
          </>}
        </div>}
      </div>
      <button className="button button-primary" type="submit" disabled={!draftText.trim() && selectedMentions.length === 0}>Send <Icon name="arrow" /></button>
    </div></div>
  </form>;
}

function Overview({ drafts, onOpenIncident, onOpenDrafts, onOpenDraft, onOpenWorkflow }: {
  drafts: LocalDraft[]; onOpenIncident: () => void; onOpenDrafts: () => void; onOpenDraft: (chatId: string) => void; onOpenWorkflow: () => void;
}) {
  return <>
    <PageHeading eyebrow="WORKSPACE" title="Operational overview" subtitle="Recent investigation activity and the workflow behind the seeded incident." />
    <section className="overview-feature" aria-labelledby="overview-incident-title">
      <div className="overview-feature-main"><div className="overview-feature-meta"><span className="status-badge status-review">Needs verification</span></div>
        <span className="incident-service">payments-api <span>·</span> {seededIncident.opened}</span>
        <h2 id="overview-incident-title">{seededIncident.title}</h2>
        <p>{seededIncident.summary}</p>
        <div className="overview-actions"><button className="button button-primary" type="button" onClick={onOpenIncident}>Open investigation <Icon name="arrow" /></button><button className="button button-secondary" type="button" onClick={onOpenWorkflow}>View workflow</button></div>
      </div>
      <aside className="overview-feature-activity"><p className="section-kicker">RECENT ACTIVITY</p><ol>{timeline.slice(0, 3).map((item) => <li key={item.time}><time>{item.time}</time><div><strong>{item.title}</strong><span>{item.detail}</span></div></li>)}</ol></aside>
    </section>

    <section className="overview-lower" aria-label="Recent work">
      <div className="overview-recent"><div className="overview-section-heading"><div><p className="section-kicker">RECENT WORK</p><h2>Investigations</h2></div><button className="text-button" type="button" onClick={onOpenDrafts}>All investigations <Icon name="arrow" /></button></div>
        <button className="overview-list-row" type="button" onClick={onOpenIncident}><span className="overview-row-dot" /><span><strong>{seededIncident.title}</strong><small>payments-api · Sample data · Needs verification</small></span><Icon name="arrow" /></button>
        {drafts.slice(0, 2).map((draft) => <button className="overview-list-row" type="button" onClick={() => onOpenDraft(draft.chatId)} key={draft.id}><span className="overview-row-dot overview-row-draft" /><span><strong>{draft.title}</strong><small>Local chat draft · Open its conversation</small></span><Icon name="arrow" /></button>)}
      </div>
      <div className="overview-resources">
        <div className="overview-resource"><div><p className="section-kicker">SAVED WORKFLOW</p><h2>Incident investigation</h2><p>Read-only evidence review · 4 steps</p></div><button className="icon-action" type="button" onClick={onOpenWorkflow} aria-label="View Incident investigation workflow"><Icon name="arrow" /></button></div>
        <a className="overview-agent-link" href="#agents"><span className="agent-link-mark"><Icon name="agents" /></span><span><strong>Agents</strong><small>Create reusable specialists for your workflows</small></span><Icon name="arrow" /></a>
      </div>
    </section>
  </>;
}

function NotFound({ onBack }: { onBack: () => void }) {
  return <div className="empty-state"><span className="empty-mark"><Icon name="document" /></span><h1>Investigation not found</h1><p>This route does not match a sample investigation in the local demo.</p><button className="button button-secondary" type="button" onClick={onBack}>Back to investigations</button></div>;
}

export default App;
