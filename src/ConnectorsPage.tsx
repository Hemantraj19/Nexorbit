import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentProfile } from "./agentTypes";
import { ConnectorIcon } from "./ConnectorIcon";
import {
  getConnectorStatus,
  type ConnectorConnection,
  type ConnectorDefinition,
  type ConnectorPermission,
  type ConnectorStatus,
} from "./connectorTypes";
import { ConnectorRegistry, useConnectorManifests } from "./connectorRegistry";
import { connectorDefinition } from "./connectorTypes";
import "./connectors-page.css";

type Category = "All" | string;
type VerificationScenario = "success" | "permission-denied" | "expired" | "rate-limited";
type Flow = { connectorId: string; step: 1 | 2 | 3 | 4; readOnly: boolean; scenario: VerificationScenario; busy: boolean; error?: { title: string; detail: string; next: string } };
type Usage = { agents: string[]; workflows: string[] };

const scenarios: { id: VerificationScenario; label: string }[] = [
  { id: "success", label: "Connection succeeds" },
  { id: "permission-denied", label: "Missing permission" },
  { id: "expired", label: "Expired session" },
  { id: "rate-limited", label: "Rate limited" },
];

function permissionLabel(permission: ConnectorPermission) { return permission === "write" ? "Read + write" : "Read only"; }
function statusLabel(status: ConnectorStatus) {
  return ({ "not-connected": "Not connected", connected: "Connected", "needs-attention": "Needs attention", "permission-denied": "Permission denied", verifying: "Verifying", sample: "Sample" })[status];
}
function relativeTime(timestamp?: number | string | null) {
  const verifiedAt = typeof timestamp === "number" ? timestamp : typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  if (!Number.isFinite(verifiedAt) || verifiedAt <= 0) return "Not verified";
  const minutes = Math.max(0, Math.floor((Date.now() - verifiedAt) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
function readWorkflowUsage(): Map<string, string[]> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem("nexorbit-workflows-v1") ?? "null");
    if (!Array.isArray(value)) return new Map();
    const result = new Map<string, string[]>();
    value.forEach((entry, index) => {
      if (!entry || typeof entry !== "object") return;
      const workflow = entry as { name?: unknown; slots?: unknown };
      if (!Array.isArray(workflow.slots)) return;
      const name = typeof workflow.name === "string" ? workflow.name : `Workflow ${index + 1}`;
      const connectorIds = new Set(workflow.slots.flatMap((slot) => slot && typeof slot === "object" && "connectorId" in slot && typeof slot.connectorId === "string" ? [slot.connectorId] : []));
      connectorIds.forEach((id) => result.set(id, [...(result.get(id) ?? []), name]));
    });
    return result;
  } catch {
    return new Map();
  }
}
function matchConnector(reference: { id?: string; name?: string }, connector: ConnectorDefinition) {
  return reference.id === connector.id || reference.id === connector.name || reference.name?.toLocaleLowerCase() === connector.name.toLocaleLowerCase();
}
function usageFor(connector: ConnectorDefinition, agents: AgentProfile[], workflows: Map<string, string[]>): Usage {
  return {
    agents: agents.filter((agent) => agent.connectors.some((reference) => matchConnector(reference, connector))).map((agent) => agent.name),
    workflows: workflows.get(connector.id) ?? [],
  };
}
function verifierResult(scenario: VerificationScenario) {
  switch (scenario) {
    case "permission-denied": return { status: "permission-denied" as const, error: { title: "A required permission is missing", detail: "The sample verifier could not read the repository metadata scope.", next: "Review the access list and retry with the required read scope enabled." } };
    case "expired": return { status: "needs-attention" as const, error: { title: "The sample session has expired", detail: "The verifier rejected the session before checking connector access.", next: "Reconnect this sample account, then test the connection again." } };
    case "rate-limited": return { status: "needs-attention" as const, error: { title: "The sample verifier is rate limited", detail: "The local verifier returned a rate limit response.", next: "Wait a moment before retrying the connection check." } };
    default: return { status: "connected" as const };
  }
}

export function ConnectorsPage({
  connections,
  agents,
  onConnectionChange,
  onUseInWorkflow,
}: {
  connections: Record<string, ConnectorConnection>;
  agents: AgentProfile[];
  onConnectionChange: (connectorId: string, connection: ConnectorConnection | null) => void;
  onUseInWorkflow: () => void;
}) {
  const registryManifests = useConnectorManifests();
  const connectors = registryManifests.map(connectorDefinition);
  const categories: Category[] = ["All", ...new Set(connectors.map((connector) => connector.category))];
  const [category, setCategory] = useState<Category>("All");
  const [query, setQuery] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [disconnectId, setDisconnectId] = useState<string | null>(null);
  const [aiUseWhen, setAiUseWhen] = useState("");
  const [aiNotFor, setAiNotFor] = useState("");
  const [aiAliases, setAiAliases] = useState<string[]>([]);
  const [aiAliasDraft, setAiAliasDraft] = useState("");
  const [hintsSaved, setHintsSaved] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const focusRestoreRef = useRef<HTMLElement | null>(null);
  const openConnector = connectors.find((connector) => connector.id === detailId) ?? null;
  const activeFlowConnector = connectors.find((connector) => connector.id === flow?.connectorId) ?? null;
  const disconnectConnector = connectors.find((connector) => connector.id === disconnectId) ?? null;
  const workflowUsage = useMemo(() => readWorkflowUsage(), [connections, detailId]);
  const overlayType = flow ? "flow" : disconnectId ? "confirm" : detailId ? "drawer" : null;
  const visibleConnectors = connectors.filter((connector) => {
    const matchesCategory = category === "All" || connector.category === category;
    const matchesQuery = `${connector.name} ${connector.purpose} ${connector.category}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
    return matchesCategory && matchesQuery;
  });

  useEffect(() => {
    if (!overlayType) return;
    focusRestoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.requestAnimationFrame(() => modalRef.current?.querySelector<HTMLElement>("[data-dialog-initial-focus]")?.focus());
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (overlayType === "flow") setFlow(null);
        else if (overlayType === "confirm") setDisconnectId(null);
        else setDetailId(null);
        return;
      }
      if (event.key !== "Tab" || !modalRef.current) return;
      const items = Array.from(modalRef.current.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter((item) => item.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(timer);
      document.removeEventListener("keydown", onKeyDown);
      focusRestoreRef.current?.focus();
    };
  }, [overlayType]);

  const openDetail = (connector: ConnectorDefinition) => {
    setFlow(null); setDisconnectId(null); setDetailId(connector.id);
    setAiUseWhen(connector.ai?.useWhen ?? ""); setAiNotFor(connector.ai?.notFor ?? ""); setAiAliases(connector.ai?.aliases ?? []); setAiAliasDraft(""); setHintsSaved(false);
  };
  const beginFlow = (connector: ConnectorDefinition, verifyOnly = false) => {
    const current = connections[connector.id];
    setDetailId(null);
    setDisconnectId(null);
    setFlow({
      connectorId: connector.id,
      step: verifyOnly ? 3 : 1,
      readOnly: verifyOnly ? current?.access !== "write" : true,
      scenario: "success",
      busy: false,
    });
  };
  const saveConnection = (connectorId: string, update: Omit<ConnectorConnection, "source">) => {
    onConnectionChange(connectorId, { ...update, source: "sample-verifier" });
  };
  const runVerification = async () => {
    if (!flow || !activeFlowConnector || flow.busy) return;
    const requestedAccess: ConnectorPermission = flow.readOnly || !activeFlowConnector.scopes.some((scope) => scope.permission === "write") ? "read" : "write";
    setFlow((current) => current ? { ...current, step: 3, busy: true, error: undefined } : current);
    saveConnection(activeFlowConnector.id, { status: "verifying", access: requestedAccess });
    await new Promise((resolve) => window.setTimeout(resolve, 520));
    const result = verifierResult(flow.scenario);
    if (result.status === "connected") {
      saveConnection(activeFlowConnector.id, { status: "connected", access: requestedAccess, verifiedAt: Date.now() });
      setFlow((current) => current ? { ...current, step: 4, busy: false, error: undefined } : current);
      return;
    }
    saveConnection(activeFlowConnector.id, { status: result.status, access: requestedAccess, lastError: result.error.title });
    setFlow((current) => current ? { ...current, busy: false, error: result.error } : current);
  };
  const disconnect = () => {
    if (!disconnectConnector) return;
    onConnectionChange(disconnectConnector.id, null);
    setDisconnectId(null);
    setDetailId(null);
  };
  const saveAiHints = () => {
    if (!openConnector) return;
    const current = ConnectorRegistry.get(openConnector.id);
    if (!current) return;
    const aliases = [...new Set([...aiAliases, aiAliasDraft.trim()].filter(Boolean))].slice(0, 12);
    try {
      ConnectorRegistry.upsert({ ...current, ai: { useWhen: aiUseWhen.trim().slice(0, 200), ...(aiNotFor.trim() ? { notFor: aiNotFor.trim().slice(0, 120) } : {}), aliases, entities: current.ai?.entities ?? [], generated: false } });
      setAiAliases(aliases); setAiAliasDraft("");
      setHintsSaved(true);
    } catch (error) {
      console.warn(error instanceof Error ? error.message : "Could not save connector hints.");
    }
  };
  const commitAliases = (values: string[]) => setAiAliases((current) => [...new Set([...current, ...values.map((value) => value.trim()).filter(Boolean)])].slice(0, 12));
  const impact = disconnectConnector ? usageFor(disconnectConnector, agents, workflowUsage) : null;
  const impactCount = impact ? impact.agents.length + impact.workflows.length : 0;
  const impactSummary = impact ? [
    impact.agents.length ? `${impact.agents.length} ${impact.agents.length === 1 ? "agent" : "agents"}` : "",
    impact.workflows.length ? `${impact.workflows.length} ${impact.workflows.length === 1 ? "workflow" : "workflows"}` : "",
  ].filter(Boolean).join(" · ") : "";
  const impactGroups = impact ? [
    impact.agents.length ? `${impact.agents.length} ${impact.agents.length === 1 ? "agent" : "agents"}` : "",
    impact.workflows.length ? `${impact.workflows.length} ${impact.workflows.length === 1 ? "workflow" : "workflows"}` : "",
  ].filter(Boolean) : [];
  const impactSentence = impactCount ? `${impactGroups.join(" and ")} ${impactCount === 1 ? "uses" : "use"} this connector. ` : "";

  useEffect(() => {
    const openRequestedConnector = (event: Event) => {
      const connectorId = (event as CustomEvent<string>).detail;
      const connector = connectors.find((item) => item.id === connectorId);
      if (connector) { openDetail(connector); window.setTimeout(() => beginFlow(connector), 0); }
    };
    window.addEventListener("nexorbit:open-connector", openRequestedConnector);
    return () => window.removeEventListener("nexorbit:open-connector", openRequestedConnector);
  }, [connectors]);

  return <section className="connectors-page" aria-label="Connectors">
    <header className="connectors-heading">
      <div>
        <p className="eyebrow"><span className="eyebrow-mark" />INTEGRATION ACCESS</p>
        <h1>Connectors</h1>
        <p>Choose what Nexorbit can read and do. Every connection is checked before it is marked ready.</p>
      </div>
      <div className="connectors-custom-action"><button className="button button-secondary connectors-custom-button" type="button" disabled title="Coming soon: secure API adapter support">＋ Add custom connector · Coming soon</button><small id="connectors-custom-note">Custom setup needs a secure API adapter.</small></div>
    </header>

    <div className="connectors-toolbar">
      <label className="connectors-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search connectors" placeholder="Search connectors" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="connectors-tabs" role="tablist" aria-label="Connector categories">
        {categories.map((item) => <button type="button" role="tab" aria-selected={category === item} className={category === item ? "is-selected" : ""} key={item} onClick={() => setCategory(item)}>{item}</button>)}
      </div>
    </div>

    <div className="connectors-list-wrap">
      <div className="connectors-list-heading"><span>INTEGRATION</span><span>ACCESS · STATUS · LAST VERIFIED</span></div>
      <div className="connectors-list" role="list" aria-label="Connector catalog">
        {visibleConnectors.map((connector) => {
          const connection = connections[connector.id];
          const status = getConnectorStatus(connector, connections);
          const permission = connection?.access ?? "read";
          return <button type="button" role="listitem" className="connector-row" key={connector.id} onClick={() => openDetail(connector)} aria-label={`${connector.name}, ${connector.category}, ${statusLabel(status)}, open details`}>
            <span className={`connector-logo connector-logo-${connector.id}`} aria-hidden="true"><ConnectorIcon connectorId={connector.id} /></span>
            <span className="connector-row-copy"><strong>{connector.name}{connector.sampleOnly && <span className="connector-sample-chip">Sample</span>}</strong><small><span className="connector-row-category">{connector.category}</span><span aria-hidden="true"> · </span>{connector.purpose}</small></span>
            <span className="connector-row-meta"><span className={`connector-permission connector-permission-${permission}`}>{connection ? permissionLabel(permission) : connector.scopes.some((scope) => scope.permission === "write") ? "Available · read + write" : "Read only"}</span><span className={`connector-status-chip connector-status-${status}`}><i />{statusLabel(status)}</span><span className="connector-verified">{relativeTime(connection?.verifiedAt ?? connector.lastVerifiedAt)}</span></span>
            <span className="connector-row-arrow" aria-hidden="true">↗</span>
          </button>;
        })}
        {!visibleConnectors.length && <div className="connectors-empty" role="status"><strong>No matching connectors</strong><span>Try another name or category.</span></div>}
      </div>
    </div>

    <footer className="connectors-footnote"><span className="connectors-footnote-mark" aria-hidden="true">i</span><p><strong>Local demo verifier</strong><span>Connection checks run against a sample verifier. No external accounts are linked and no credentials are requested or stored.</span></p></footer>

    {openConnector && !flow && !disconnectId && <div className="connector-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailId(null); }}>
      <aside className="connector-drawer" role="dialog" aria-modal="true" aria-label={`${openConnector.name} connector details`} ref={modalRef}>
        <div className="connector-drawer-head">
          <div className={`connector-logo connector-logo-${openConnector.id}`} aria-hidden="true"><ConnectorIcon connectorId={openConnector.id} /></div>
          <div className="connector-drawer-title"><span>{openConnector.category}</span><h2>{openConnector.name}</h2></div>
          <button type="button" className="connector-close" aria-label="Close connector details" data-dialog-initial-focus onClick={() => setDetailId(null)}>×</button>
        </div>
        <div className="connector-drawer-body">
          <section className="connector-drawer-section connector-overview-section"><div className="connector-section-heading"><h3>Overview</h3>{openConnector.sampleOnly && <span className="connector-sample-chip">Sample</span>}</div><p>{openConnector.overview}</p>{openConnector.sampleOnly && <p className="connector-sample-note">This sample connection is never shown as linked to a real service.</p>}</section>
          <section className="connector-drawer-section connector-ai-hints"><div className="connector-section-heading"><h3>AI usage hints</h3>{openConnector.ai?.generated && <span className="connector-sample-chip">Generated</span>}</div>
            <label>When should the assistant use this?<textarea value={aiUseWhen} maxLength={200} onChange={(event) => { setAiUseWhen(event.target.value); setHintsSaved(false); }} /></label>
            <label>Don't use it for<input value={aiNotFor} maxLength={120} placeholder="Optional" onChange={(event) => { setAiNotFor(event.target.value); setHintsSaved(false); }} /></label>
            <div className="connector-ai-hint-field"><span>Aliases</span><div className="connector-ai-alias-editor">{aiAliases.map((alias) => <span className="connector-ai-alias-tag" key={alias}>{alias}<button type="button" aria-label={`Remove alias ${alias}`} onClick={() => { setAiAliases((current) => current.filter((item) => item !== alias)); setHintsSaved(false); }}>×</button></span>)}<input aria-label="Add alias" value={aiAliasDraft} placeholder="Add alias" onChange={(event) => { const parts = event.target.value.split(","); if (parts.length > 1) { const draft = parts.pop() ?? ""; commitAliases(parts); setAiAliasDraft(draft.trim()); } else setAiAliasDraft(event.target.value); setHintsSaved(false); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === ",") { event.preventDefault(); commitAliases([aiAliasDraft]); setAiAliasDraft(""); setHintsSaved(false); } }} /></div></div>
            <div className="connector-ai-hint-footer"><small>Aliases help people and chat find this connector.</small><button type="button" className="button button-secondary" onClick={saveAiHints} disabled={!aiUseWhen.trim()}>Save hints</button></div>
            {hintsSaved && <p className="connector-ai-saved" role="status">Usage hints saved.</p>}
          </section>
          <section className="connector-drawer-section"><div className="connector-section-heading"><h3>Access</h3><span>REVIEWED SCOPES</span></div><div className="connector-scope-table">{openConnector.scopes.map((scope) => <div className="connector-scope-row" key={scope.name}><span><strong>{scope.name}</strong><small>{scope.meaning}</small></span><span className={`connector-scope-kind connector-scope-${scope.permission}`}>{scope.permission === "write" ? "Write" : "Read"}</span></div>)}</div></section>
          <section className="connector-drawer-section connector-status-section"><div className="connector-section-heading"><h3>Status</h3><span className={`connector-status-chip connector-status-${getConnectorStatus(openConnector, connections)}`}><i />{statusLabel(getConnectorStatus(openConnector, connections))}</span></div><dl><div><dt>Last verified</dt><dd>{relativeTime(connections[openConnector.id]?.verifiedAt ?? openConnector.lastVerifiedAt)}</dd></div><div><dt>Verifier</dt><dd>Local sample</dd></div><div><dt>Stored credentials</dt><dd>None · demo uses no secrets</dd></div></dl>{connections[openConnector.id]?.lastError && <p className="connector-last-error" role="status">{connections[openConnector.id].lastError}</p>}</section>
          <section className="connector-drawer-section"><div className="connector-section-heading"><h3>Used by</h3><span>{impactCount || "—"}</span></div>{(() => { const usage = usageFor(openConnector, agents, workflowUsage); return usage.agents.length || usage.workflows.length ? <ul className="connector-used-list">{usage.agents.map((name) => <li key={`agent-${name}`}><span>Agent</span>{name}</li>)}{usage.workflows.map((name) => <li key={`workflow-${name}`}><span>Workflow</span>{name}</li>)}</ul> : <p className="connector-section-empty">No agents or workflows currently reference this connector.</p>; })()}</section>
        </div>
        <div className="connector-drawer-actions">
          {connections[openConnector.id]?.status === "connected" ? <>
            <button type="button" className="button button-secondary" onClick={() => beginFlow(openConnector, true)}>Test connection</button>
            <button type="button" className="button button-secondary" onClick={() => beginFlow(openConnector)}>Reconnect</button>
            <button type="button" className="connector-disconnect-button" onClick={() => setDisconnectId(openConnector.id)}>Disconnect</button>
          </> : <button type="button" className="button button-primary" onClick={() => beginFlow(openConnector)}>{connections[openConnector.id]?.status === "needs-attention" || connections[openConnector.id]?.status === "permission-denied" ? "Reconnect" : "Connect in demo"}<span aria-hidden="true">↗</span></button>}
        </div>
      </aside>
    </div>}

    {flow && activeFlowConnector && <div className="connector-overlay connector-flow-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setFlow(null); }}>
      <section className="connector-flow-modal" role="dialog" aria-modal="true" aria-labelledby="connector-flow-title" ref={modalRef}>
        <header className="connector-flow-header"><div><p className="connector-flow-kicker">SAMPLE CONNECTION · {activeFlowConnector.category.toUpperCase()}</p><h2 id="connector-flow-title">{flow.step === 4 ? "Connection checked" : `Connect ${activeFlowConnector.name}`}</h2></div><button type="button" className="connector-close" data-dialog-initial-focus aria-label="Close connection setup" onClick={() => setFlow(null)}>×</button></header>
        <ol className="connector-stepper" aria-label="Connection steps">{["Review access", "Authenticate", "Verify", "Done"].map((label, index) => <li className={`${index + 1 === flow.step ? "is-current" : ""} ${index + 1 < flow.step ? "is-complete" : ""}`} key={label}><span>{index + 1 < flow.step ? "✓" : index + 1}</span><small>{label}</small></li>)}</ol>
        <div className="connector-flow-body">
          {flow.step === 1 && <section className="connector-flow-step"><p className="connector-step-intro">Review the exact access requested for <strong>{activeFlowConnector.name}</strong>. You can start with read-only access.</p>
            <div className="connector-access-group"><div className="connector-access-group-heading"><strong>Read access</strong><span>LOOK UP INFORMATION</span></div>{activeFlowConnector.scopes.filter((scope) => scope.permission === "read").map((scope) => <div className="connector-flow-scope" key={scope.name}><span><strong>{scope.name}</strong><small>{scope.meaning}</small></span><span className="connector-scope-kind connector-scope-read">Read</span></div>)}</div>
            {activeFlowConnector.scopes.some((scope) => scope.permission === "write") && <div className="connector-access-group connector-write-group"><div className="connector-access-group-heading"><strong>Write access</strong><span>TAKES AN ACTION</span></div>{activeFlowConnector.scopes.filter((scope) => scope.permission === "write").map((scope) => <div className="connector-flow-scope" key={scope.name}><span><strong>{scope.name}</strong><small>{scope.meaning}</small></span><span className="connector-scope-kind connector-scope-write">Write</span></div>)}</div>}
            <label className="connector-readonly-toggle"><input type="checkbox" checked={flow.readOnly} onChange={(event) => setFlow((current) => current ? { ...current, readOnly: event.target.checked } : current)} /><span><strong>Connect with read-only access</strong><small>Write permissions stay off until you reconnect and grant them.</small></span></label>
          </section>}
          {flow.step === 2 && <section className="connector-flow-step connector-auth-step"><div className="connector-auth-icon" aria-hidden="true"><ConnectorIcon connectorId={activeFlowConnector.id} /></div>{activeFlowConnector.id === "agent-browser" ? <><h3>Use the current user's SSO session</h3><p>The full connector uses the signed-in user's browser session and site permissions. This local demo does not access browser cookies or authenticated sites.</p></> : <><h3>Authenticate to the sample workspace</h3><p>This local demo uses a mock verifier. It does not contact {activeFlowConnector.name} or request an account credential.</p></>}<button type="button" className="button button-secondary" onClick={() => setFlow((current) => current ? { ...current, step: 3 } : current)}>{activeFlowConnector.id === "agent-browser" ? "Continue with demo session" : "Continue with sample account"} <span aria-hidden="true">→</span></button><small>No token or secret is requested, displayed, or saved.</small></section>}
          {flow.step === 3 && <section className="connector-flow-step connector-verify-step"><p className="connector-step-intro">A test request will be sent to the <strong>local sample verifier</strong> to confirm the selected scopes.</p>
            <label className="connector-scenario-select"><span>Demo verifier response</span><select aria-label="Demo verifier response" value={flow.scenario} onChange={(event) => setFlow((current) => current ? { ...current, scenario: event.target.value as VerificationScenario, error: undefined } : current)} disabled={flow.busy}>{scenarios.map((scenario) => <option value={scenario.id} key={scenario.id}>{scenario.label}</option>)}</select></label>
            {flow.busy ? <div className="connector-verify-progress" role="status"><span className="connector-spinner" />Checking sample permissions for {activeFlowConnector.name}…</div> : flow.error ? <div className="connector-verify-error" role="alert"><div><strong>{flow.error.title}</strong><span>{flow.error.detail}</span><small>{flow.error.next}</small></div><button type="button" className="button button-secondary" onClick={() => void runVerification()}>Retry check</button></div> : <div className="connector-verify-ready"><span className="connector-verify-ready-mark" aria-hidden="true">✓</span><span><strong>Ready to verify</strong><small>Access: {flow.readOnly || !activeFlowConnector.scopes.some((scope) => scope.permission === "write") ? "Read only" : "Read + write"} · no credentials sent</small></span></div>}
          </section>}
          {flow.step === 4 && <section className="connector-flow-step connector-done-step"><div className="connector-done-icon" aria-hidden="true">✓</div><span className="connector-sample-chip">Sample</span><h3>{activeFlowConnector.name} is verified</h3><p>Connected to the local sample verifier with {flow.readOnly || !activeFlowConnector.scopes.some((scope) => scope.permission === "write") ? "read-only" : "read and write"} access. No real {activeFlowConnector.name} account is connected.</p><div className="connector-done-summary"><span>Connection status</span><strong>Connected · Sample verifier</strong><span>Access</span><strong>{flow.readOnly || !activeFlowConnector.scopes.some((scope) => scope.permission === "write") ? "Read only" : "Read + write"}</strong></div></section>}
        </div>
        <footer className="connector-flow-footer">{flow.step === 1 && <><button type="button" className="button button-secondary" onClick={() => setFlow(null)}>Cancel</button><button type="button" className="button button-primary" onClick={() => setFlow((current) => current ? { ...current, step: 2 } : current)}>Review and continue <span aria-hidden="true">→</span></button></>}{flow.step === 2 && <><button type="button" className="button button-secondary" onClick={() => setFlow((current) => current ? { ...current, step: 1 } : current)}>Back</button><span>Connects to the local demo only</span></>}{flow.step === 3 && <><button type="button" className="button button-secondary" disabled={flow.busy} onClick={() => setFlow((current) => current ? { ...current, step: 2 } : current)}>Back</button><button type="button" className="button button-primary" disabled={flow.busy} onClick={() => void runVerification()}>{flow.busy ? "Verifying…" : flow.error ? "Retry verification" : "Verify connection"}<span aria-hidden="true">→</span></button></>}{flow.step === 4 && <><button type="button" className="button button-secondary" onClick={() => setFlow(null)}>Done</button><button type="button" className="button button-primary" onClick={onUseInWorkflow}>Use in a workflow <span aria-hidden="true">→</span></button></>}</footer>
      </section>
    </div>}

    {disconnectConnector && impact && <div className="connector-overlay connector-confirm-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setDisconnectId(null); }}><section className="connector-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="connector-disconnect-title" ref={modalRef}><button type="button" className="connector-close connector-confirm-close" aria-label="Cancel disconnect" data-dialog-initial-focus onClick={() => setDisconnectId(null)}>×</button><span className="connector-confirm-mark" aria-hidden="true">!</span><h2 id="connector-disconnect-title">Disconnect {disconnectConnector.name}?</h2><p>{impactSentence}Affected agents will show Needs attention, and workflows will keep their action steps but cannot use the connection until it is verified again.</p><div className="connector-confirm-impact"><strong>Impact</strong><span>{impactSummary || "No active references"}</span></div><div className="connector-confirm-actions"><button type="button" className="button button-secondary" onClick={() => setDisconnectId(null)}>Keep connected</button><button type="button" className="button button-danger" onClick={disconnect}>Disconnect</button></div></section></div>}
  </section>;
}
