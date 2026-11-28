import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useConnectorManifests } from "./connectorRegistry";
import { ConnectorIcon } from "./ConnectorIcon";
import { AGENT_COLORS, AGENT_ICONS, DEFAULT_AGENT_DRAFT, type AgentDraft, type AgentProfile, type AgentStatus } from "./agentTypes";
import "./custom-agents.css";

type WorkflowReference = { name: string; id: string };
type EditorState = { id: string | null; profile: AgentDraft; baseline: string };
type AgentExample = { name: string; purpose: string; instructions: string; inputExample: string; outputExample: string };

const examples: AgentExample[] = [
  { name: "Release notes writer", purpose: "Turn merged changes into clear, audience-friendly release notes.", instructions: "Review the supplied change list. Group related updates, explain user impact in plain language, and flag anything that needs confirmation. Do not invent details that are not present in the input.", inputExample: "Changes: Add export to CSV; fix empty search results; update dependencies.", outputExample: "Added CSV export. Fixed an issue where searches with no results appeared blank. Updated project dependencies." },
  { name: "Log triage", purpose: "Group log events into likely causes and next checks.", instructions: "Identify repeated patterns, separate observed facts from likely causes, and suggest the smallest safe next check. Include relevant timestamps or request identifiers from the input. Never claim that a suggested cause is confirmed.", inputExample: "Paste a short log excerpt or describe the errors to review.", outputExample: "Observed: repeated connection timeouts. Likely cause: a downstream service is slow. Next check: compare timeout counts with service health during the same window." },
  { name: "Runbook checker", purpose: "Check an operational procedure for clarity and missing steps.", instructions: "Review the supplied procedure for prerequisites, ordered steps, verification, rollback guidance, and unclear language. Return concise, actionable findings and quote only the relevant short phrase when needed.", inputExample: "Paste the runbook steps you want reviewed.", outputExample: "Checklist: prerequisites are stated; verification is missing; rollback steps need an owner and a clear stop condition." },
  { name: "Change summary", purpose: "Summarize a proposed change and the questions it raises.", instructions: "Summarize the requested change, affected areas, stated risks, and open questions using only the supplied information. Keep assumptions separate from confirmed facts.", inputExample: "Describe the planned change and any known constraints.", outputExample: "Change: update the service connection pool. Risk: capacity impact is not quantified. Open question: what metric confirms the new setting is safe?" },
];

function workflowReferences(): Map<string, WorkflowReference[]> | null {
  try {
    const raw = window.localStorage.getItem("nexorbit-workflows-v1");
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    const references = new Map<string, WorkflowReference[]>();
    value.forEach((entry, index) => {
      if (typeof entry !== "object" || entry === null) return;
      const workflow = entry as { id?: unknown; name?: unknown; slots?: unknown };
      if (typeof workflow.id !== "string" || !Array.isArray(workflow.slots)) return;
      const agentIds = new Set(workflow.slots.flatMap((slot) => typeof slot === "object" && slot !== null && "agentId" in slot && typeof slot.agentId === "string" ? [slot.agentId] : []));
      agentIds.forEach((agentId) => references.set(agentId, [...(references.get(agentId) ?? []), { id: workflow.id as string, name: typeof workflow.name === "string" ? workflow.name : `Workflow ${index + 1}` }]));
    });
    return references;
  } catch {
    return null;
  }
}

function statusLabel(status: AgentStatus) {
  return status === "needs-attention" ? "Needs attention" : status === "disabled" ? "Disabled" : status[0].toUpperCase() + status.slice(1);
}

function profileFrom(agent: AgentProfile): AgentDraft {
  const { id: _id, ...profile } = agent;
  return { ...profile, connectors: profile.connectors.map((connector) => ({ ...connector })) };
}

function AgentAvatar({ agent, size = "normal" }: { agent: Pick<AgentDraft, "color" | "icon">; size?: "normal" | "large" }) {
  return <span className={`agent-avatar agent-avatar-${size}`} style={{ "--agent-tint": AGENT_COLORS[agent.color] } as CSSProperties} aria-hidden="true">{agent.icon}</span>;
}

export function CustomAgentsPage({ agents, storageError, onRetryStorage, onCreate, onUpdate }: {
  agents: AgentProfile[];
  storageError: boolean;
  onRetryStorage: () => boolean;
  onCreate: (agent: AgentDraft) => boolean;
  onUpdate: (agent: AgentProfile) => boolean;
}) {
  const [editing, setEditing] = useState<EditorState | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<AgentProfile | null>(null);
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null);
  const [testInput, setTestInput] = useState("");
  const [testRun, setTestRun] = useState(false);
  const undoTimer = useRef<number | null>(null);
  const workflowUsage = useMemo(() => workflowReferences(), [agents]);
  const dirty = Boolean(editing && JSON.stringify({ id: editing.id, ...editing.profile }) !== editing.baseline);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const guardNavigation = (event: MouseEvent) => {
      if (!dirtyRef.current) return;
      const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>("a[href^='#']");
      if (anchor && anchor.hash && anchor.hash !== window.location.hash && !window.confirm("You have unsaved agent changes. Leave this page and discard them?")) event.preventDefault();
    };
    const guardUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    document.addEventListener("click", guardNavigation, true);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      document.removeEventListener("click", guardNavigation, true);
      window.removeEventListener("beforeunload", guardUnload);
      if (undoTimer.current !== null) window.clearTimeout(undoTimer.current);
    };
  }, []);

  const startNew = () => {
    const profile = { ...DEFAULT_AGENT_DRAFT, connectors: [] };
    setEditing({ id: null, profile, baseline: JSON.stringify({ id: null, ...profile }) });
    setTestInput("");
    setTestRun(false);
  };
  const startEdit = (agent: AgentProfile) => {
    const profile = profileFrom(agent);
    setEditing({ id: agent.id, profile, baseline: JSON.stringify({ id: agent.id, ...profile }) });
    setTestInput(agent.inputExample);
    setTestRun(false);
    setMenuId(null);
  };
  const leaveEditor = () => {
    if (dirty && !window.confirm("You have unsaved agent changes. Discard them and return to your agents?")) return;
    setEditing(null);
    setTestRun(false);
  };
  const save = (status: "draft" | "ready") => {
    if (!editing) return;
    const profile = { ...editing.profile, name: editing.profile.name.trim(), purpose: editing.profile.purpose.trim(), description: editing.profile.purpose.trim(), instructions: editing.profile.instructions.trim(), status };
    const saved = editing.id ? onUpdate({ ...profile, id: editing.id }) : onCreate(profile);
    setEditing(null);
    setToast({ message: saved ? status === "ready" ? "Agent is available in Studio" : "Draft saved" : "Saved for this session · storage unavailable" });
    window.setTimeout(() => setToast(null), 3200);
  };
  const updateProfile = (patch: Partial<AgentDraft>) => setEditing((current) => current ? { ...current, profile: { ...current.profile, ...patch } } : current);
  const blockers = editing ? [
    !editing.profile.name.trim() ? "Add a name" : "",
    !editing.profile.purpose.trim() ? "Add a one-line purpose" : "",
    !editing.profile.instructions.trim() ? "Add instructions" : "",
  ].filter(Boolean) : [];

  const showToast = (message: string, undo?: () => void) => {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current);
    setToast({ message, undo });
    if (undo) undoTimer.current = window.setTimeout(() => setToast(null), 8000);
    else window.setTimeout(() => setToast(null), 3200);
  };
  const archive = () => {
    if (!archiveTarget) return;
    const previous = archiveTarget;
    onUpdate({ ...previous, status: "archived" });
    setArchiveTarget(null);
    showToast(`${previous.name} archived`, () => { onUpdate(previous); setToast({ message: `${previous.name} restored` }); window.setTimeout(() => setToast(null), 3200); });
  };
  const toggleStatus = (agent: AgentProfile) => {
    const status = agent.status === "disabled" ? "ready" : "disabled";
    onUpdate({ ...agent, status });
    setMenuId(null);
    showToast(status === "ready" ? `${agent.name} is available` : `${agent.name} disabled`);
  };
  const duplicate = (agent: AgentProfile) => {
    const profile = { ...profileFrom(agent), name: `${agent.name} copy`, status: "draft" as const };
    setEditing({ id: null, profile, baseline: JSON.stringify({ id: null, ...profile }) });
    setMenuId(null);
    setTestInput(profile.inputExample);
  };
  const filteredAgents = agents.filter((agent) => {
    const matchesQuery = `${agent.name} ${agent.purpose} ${agent.instructions}`.toLowerCase().includes(query.trim().toLowerCase());
    const matchesStatus = filter === "all" || agent.status === filter;
    return matchesQuery && matchesStatus;
  });

  if (editing) return <AgentEditor
    editor={editing}
    dirty={dirty}
    storageError={storageError}
    onRetryStorage={onRetryStorage}
    testInput={testInput}
    testRun={testRun}
    blockers={blockers}
    onBack={leaveEditor}
    onChange={updateProfile}
    onInputChange={setTestInput}
    onTest={() => setTestRun(true)}
    onSaveDraft={() => save("draft")}
    onPublish={() => save("ready")}
  />;

  return <section className="agents-library" aria-label="Your agents">
    {storageError && <div className="agents-storage-error" role="alert"><span>!</span><p><strong>Saved agent data needs attention.</strong> Changes are kept in this session until local storage is available.</p><button type="button" onClick={onRetryStorage}>Retry</button></div>}
    <header className="agents-library-heading">
      <div className="agents-title-wrap"><p className="eyebrow"><span className="eyebrow-mark" />WORKSPACE LIBRARY</p><h1>Your agents</h1><p>Reusable specialists you define: instructions, tools and limits. Add them to any workflow.</p></div>
      <button type="button" className="button button-primary agents-create-button" onClick={startNew}><span aria-hidden="true">＋</span>Create agent</button>
    </header>
    <div className="agents-toolbar">
      <label className="agents-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search agents" placeholder="Search your agents" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <label className="agents-filter"><span>Status</span><select aria-label="Filter by status" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All</option><option value="ready">Ready</option><option value="draft">Draft</option><option value="needs-attention">Needs attention</option></select></label>
      <span className="agents-count">{agents.length} {agents.length === 1 ? "agent" : "agents"}</span>
    </div>

    {agents.length === 0 ? <div className="agents-empty-state">
      <span className="agents-empty-art" aria-hidden="true"><i /><i /><i /><b>✦</b></span>
      <div className="agents-empty-copy"><span className="agents-overline">A workspace that thinks your way</span><h2>Make your first agent yours.</h2><p>Agents are reusable specialists you define with their own instructions, tools and limits. Create one once, then add it to any workflow.</p>
        <div className="agents-empty-actions"><button type="button" className="button button-primary" onClick={startNew}>Create agent</button><button type="button" className="agents-example-jump" onClick={() => document.getElementById("agent-examples")?.scrollIntoView({ behavior: "smooth", block: "center" })}>Explore examples <span aria-hidden="true">↓</span></button></div>
      </div>
      <div className="agents-examples" id="agent-examples"><div className="agents-examples-heading"><div><span className="agents-overline">A FEW PLACES TO START</span><h3>Start from an example</h3></div><span>Editable drafts · yours after creation</span></div><div className="agents-example-grid">{examples.map((example, index) => <button className="agents-example-card" key={example.name} type="button" onClick={() => {
        const profile = { ...DEFAULT_AGENT_DRAFT, name: example.name, purpose: example.purpose, description: example.purpose, instructions: example.instructions, inputExample: example.inputExample, outputExample: example.outputExample, icon: AGENT_ICONS[(index + 2) % AGENT_ICONS.length], color: (Object.keys(AGENT_COLORS)[index] as AgentDraft["color"]) };
        setEditing({ id: null, profile, baseline: JSON.stringify({ id: null, ...profile }) }); setTestInput(example.inputExample); setTestRun(false);
      }}><span className="agent-avatar" style={{ "--agent-tint": AGENT_COLORS[Object.keys(AGENT_COLORS)[index] as AgentDraft["color"]] } as CSSProperties}>{AGENT_ICONS[(index + 2) % AGENT_ICONS.length]}</span><span><strong>{example.name}</strong><small>{example.purpose}</small></span><span className="agents-example-arrow" aria-hidden="true">↗</span></button>)}</div></div>
    </div> : <>
      {filteredAgents.length ? <div className="agents-card-grid">{filteredAgents.map((agent) => {
        const references = workflowUsage?.get(agent.id) ?? [];
        const visibleConnectors = agent.connectors.slice(0, 3);
        return <article className={`agent-library-card${agent.status === "archived" ? " is-archived" : ""}`} key={agent.id}>
          <div className="agent-card-top"><AgentAvatar agent={agent} /><span className={`agent-status-chip status-${agent.status}`}><i />{statusLabel(agent.status)}</span><div className="agent-overflow-wrap"><button type="button" className="agent-overflow-button" aria-label={`Actions for ${agent.name}`} aria-expanded={menuId === agent.id} onClick={() => setMenuId(menuId === agent.id ? null : agent.id)}>···</button>{menuId === agent.id && <div className="agent-overflow-menu" role="menu">
            <button role="menuitem" type="button" onClick={() => startEdit(agent)}>Edit</button>
            <button role="menuitem" type="button" onClick={() => duplicate(agent)}>Duplicate</button>
            {agent.status === "archived" ? <button role="menuitem" type="button" onClick={() => { onUpdate({ ...agent, status: "draft" }); setMenuId(null); showToast(`${agent.name} restored as a draft`); }}>Restore from archive</button> : <button role="menuitem" type="button" onClick={() => toggleStatus(agent)}>{agent.status === "disabled" ? "Enable" : "Disable"}</button>}
            {agent.status !== "archived" && <button role="menuitem" className="is-danger" type="button" onClick={() => { setArchiveTarget(agent); setMenuId(null); }}>Archive</button>}
          </div>}</div></div>
          <button className="agent-card-main" type="button" onClick={() => startEdit(agent)}><strong>{agent.name || "Untitled agent"}</strong><span>{agent.purpose || "Add a purpose so teammates know when to use this agent."}</span></button>
          <div className="agent-card-meta"><div className="agent-connector-chips">{visibleConnectors.map((connector) => <span className="agent-connector-chip" key={connector.id} title={`${connector.name} · ${connector.permission} · preview only`}>{connector.name}<i>{connector.permission === "write" ? "W" : "R"}</i></span>)}{agent.connectors.length > 3 && <span className="agent-connector-more">+{agent.connectors.length - 3}</span>}{agent.connectors.length === 0 && <span className="agent-connector-none">No connectors</span>}</div>
            {workflowUsage && references.length > 0 && <span className="agent-usage">Used in {references.length} {references.length === 1 ? "workflow" : "workflows"}</span>}
          </div>
          {agent.status === "needs-attention" && <a href="#connectors" className="agent-attention-link">A connector needs attention <span>Fix connection ↗</span></a>}
        </article>;
      })}</div> : <div className="agents-filter-empty"><h2>No agents match these filters.</h2><p>Try a different search or status.</p><button type="button" className="button button-secondary" onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</button></div>}
    </>}

    {toast && <div className="agents-toast" role="status" aria-live="polite"><span className="agents-toast-check">✓</span>{toast.message}{toast.undo && <button type="button" onClick={() => { const undo = toast.undo; if (undoTimer.current !== null) window.clearTimeout(undoTimer.current); setToast(null); undo?.(); }}>Undo</button>}<button type="button" className="agents-toast-close" aria-label="Dismiss notification" onClick={() => setToast(null)}>×</button></div>}
    {archiveTarget && <div className="agents-dialog-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) setArchiveTarget(null); }}><section className="agents-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="archive-agent-title"><span className="agents-dialog-icon">↗</span><h2 id="archive-agent-title">Archive {archiveTarget.name || "this agent"}?</h2><p>Archived agents stay in your library and remain on any workflow that already uses them. You can restore this agent later.</p>
      <div className="agents-reference-note">{workflowUsage ? (workflowUsage.get(archiveTarget.id)?.length ?? 0) > 0 ? <><strong>Referenced by {workflowUsage.get(archiveTarget.id)!.length} {workflowUsage.get(archiveTarget.id)!.length === 1 ? "workflow" : "workflows"}</strong><span>{workflowUsage.get(archiveTarget.id)!.map((item) => item.name).join(" · ")}</span><small>Those workflow steps will show “Archived agent” and keep their current assignment until you replace it.</small></> : <><strong>No workflows currently reference this agent.</strong><small>It will remain in your library with Archived status.</small></> : <><strong>Workflow references are unavailable.</strong><small>Archiving keeps the agent record so any existing workflow assignment can be recovered.</small></>}</div>
      <div className="agents-dialog-actions"><button type="button" className="button button-secondary" onClick={() => setArchiveTarget(null)}>Keep agent</button><button type="button" className="button button-danger" onClick={archive}>Archive agent</button></div>
    </section></div>}
  </section>;
}

function AgentEditor({ editor, dirty, storageError, onRetryStorage, testInput, testRun, blockers, onBack, onChange, onInputChange, onTest, onSaveDraft, onPublish }: {
  editor: EditorState; dirty: boolean; storageError: boolean; onRetryStorage: () => boolean; testInput: string; testRun: boolean; blockers: string[];
  onBack: () => void; onChange: (patch: Partial<AgentDraft>) => void; onInputChange: (value: string) => void; onTest: () => void; onSaveDraft: () => void; onPublish: () => void;
}) {
  const profile = editor.profile;
  const registryManifests = useConnectorManifests();
  const verifiedConnectors = registryManifests.filter((connector) => connector.status === "connected" || connector.status === "sample");
  const [openSections, setOpenSections] = useState<string[]>(["Basics", "Instructions"]);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const saveStateLabel = dirty ? "Unsaved changes" : editor.id ? "Saved" : "New draft · not saved";
  const footerSaveLabel = dirty ? "Unsaved changes" : editor.id ? "All changes saved" : "Not saved yet";
  const saveStateClass = dirty ? " is-dirty" : editor.id ? "" : " is-unsaved";
  const connectorToggle = (id: string, checked: boolean) => onChange({ connectors: checked ? [...profile.connectors, { id, name: verifiedConnectors.find((item) => item.id === id)?.name ?? id, permission: "read" }] : profile.connectors.filter((item) => item.id !== id && item.name !== verifiedConnectors.find((candidate) => candidate.id === id)?.name) });
  const updatePermission = (id: string, enabled: boolean) => onChange({ connectors: profile.connectors.map((connector) => connector.id === id || connector.name === verifiedConnectors.find((item) => item.id === id)?.name ? { ...connector, permission: enabled ? "write" : "read" } : connector) });
  const inputTypeLabel = { text: "Free text", file: "File", structured: "Structured fields" }[profile.inputType];
  const outputTypeLabel = { text: "Text", checklist: "Checklist", json: "JSON" }[profile.outputType];
  const connectorCalls = profile.connectors.map((connector) => `${connector.permission === "write" ? "Write" : "Read"} · ${connector.name}`);
  const controls = [
    { title: "Basics", summary: profile.name || "Name your agent", open: true, content: <div className="agent-form-grid">
      <label className="agent-field agent-field-wide">Name<input autoFocus value={profile.name} maxLength={60} onChange={(event) => { setTouched((current) => ({ ...current, name: true })); onChange({ name: event.target.value }); }} placeholder="e.g. Release notes writer" aria-invalid={Boolean(touched.name && !profile.name.trim())} />{touched.name && !profile.name.trim() && <small className="agent-field-error">A name is required before this agent can be made available.</small>}</label>
      <label className="agent-field agent-field-wide">One-line purpose<input value={profile.purpose} maxLength={160} onChange={(event) => { setTouched((current) => ({ ...current, purpose: true })); onChange({ purpose: event.target.value, description: event.target.value }); }} placeholder="What should this agent help with?" aria-invalid={Boolean(touched.purpose && !profile.purpose.trim())} />{touched.purpose && !profile.purpose.trim() && <small className="agent-field-error">Add a short purpose for the library and Studio.</small>}</label>
      <div className="agent-field agent-field-wide"><span className="agent-field-label">Color</span><div className="agent-color-picker" role="group" aria-label="Choose avatar color">{Object.entries(AGENT_COLORS).map(([name, color]) => <button key={name} type="button" className={profile.color === name ? "is-selected" : ""} aria-label={`${name} color`} aria-pressed={profile.color === name} style={{ "--agent-tint": color } as CSSProperties} onClick={() => onChange({ color: name as AgentDraft["color"] })}><i /></button>)}</div></div>
      <div className="agent-field agent-field-wide"><span className="agent-field-label">Icon</span><div className="agent-icon-picker" role="group" aria-label="Choose avatar icon">{AGENT_ICONS.map((icon) => <button key={icon} type="button" aria-label={`Use ${icon} icon`} aria-pressed={profile.icon === icon} className={profile.icon === icon ? "is-selected" : ""} onClick={() => onChange({ icon })}>{icon}</button>)}</div></div>
    </div> },
    { title: "Instructions", summary: profile.instructions ? `${profile.instructions.trim().slice(0, 76)}${profile.instructions.length > 76 ? "…" : ""}` : "Add the guidance this agent should follow", open: true, content: <>
      <label className="agent-field">Instructions<textarea value={profile.instructions} maxLength={5000} rows={8} onChange={(event) => { setTouched((current) => ({ ...current, instructions: true })); onChange({ instructions: event.target.value }); }} placeholder="Describe the responsibilities, context, and response style." aria-invalid={Boolean(touched.instructions && !profile.instructions.trim())} />{touched.instructions && !profile.instructions.trim() && <small className="agent-field-error">Instructions are required before this agent can be made available.</small>}<span className="agent-char-count">{profile.instructions.length.toLocaleString()} / 5,000</span></label>
      <details className="agent-writing-guide"><summary>Writing effective instructions</summary><p>Define the agent’s job, the context it can trust, and the shape of a useful answer. State what it should do when information is missing.</p></details>
    </> },
    { title: "Input and output", summary: `${inputTypeLabel} → ${outputTypeLabel}`, open: false, content: <><div className="agent-form-grid">
      <label className="agent-field">Expects<select value={profile.inputType} onChange={(event) => onChange({ inputType: event.target.value as AgentDraft["inputType"] })}><option value="text">Free text</option><option value="file">File</option><option value="structured">Structured fields</option></select></label>
      <label className="agent-field">Returns<select value={profile.outputType} onChange={(event) => onChange({ outputType: event.target.value as AgentDraft["outputType"] })}><option value="text">Text</option><option value="checklist">Checklist</option><option value="json">JSON</option></select></label>
      <label className="agent-field">Example input<textarea rows={3} value={profile.inputExample} onChange={(event) => onChange({ inputExample: event.target.value })} placeholder="A short change list to summarize" /></label>
      <label className="agent-field">Example output<textarea rows={3} value={profile.outputExample} onChange={(event) => onChange({ outputExample: event.target.value })} placeholder="A concise summary and an open question" /></label>
    </div><div className="agent-example-pair"><span>EXAMPLE PAIR</span><p><strong>Input</strong> Review a short release summary and flag missing details.</p><p><strong>Output</strong> A clear summary, key risks, and questions to confirm.</p></div></> },
    { title: "Tools and connectors", summary: profile.connectors.length ? `${profile.connectors.length} selected · preview only` : "No connectors selected", open: false, content: <div className="agent-connectors-section"><p className="agent-section-intro">Available connectors are read-only in this preview. Connector settings do not run live actions.</p>
      {verifiedConnectors.map((connector) => {
        const selected = profile.connectors.find((item) => item.id === connector.id || item.name === connector.name);
        return <div className={`agent-connector-option${selected ? " is-selected" : ""}`} key={connector.id}><label><input type="checkbox" checked={Boolean(selected)} onChange={(event) => connectorToggle(connector.id, event.target.checked)} /><span className="agent-connector-mark"><ConnectorIcon connectorId={connector.id} /></span><span className="agent-connector-option-copy"><strong>{connector.name}</strong><small>{connector.description}</small></span><span className="agent-demo-pill">{connector.status === "sample" ? "Sample" : "Connected"}</span></label>
          {selected && <div className="agent-connector-permission"><span className="agent-permission-read">Read</span><label className="agent-write-toggle"><input type="checkbox" checked={selected.permission === "write"} onChange={(event) => updatePermission(connector.id, event.target.checked)} /><span className="agent-switch" /><span>Allow write access</span></label>{selected.permission === "write" && <small>Write access is an explicit saved permission preference. It does not connect to a service or perform writes in this preview.</small>}</div>}
        </div>;
      })}
    </div> },
    { title: "Limits (advanced)", summary: `${profile.maxSteps} steps · ${profile.timeoutSeconds}s timeout`, open: false, content: <><p className="agent-section-intro">These preview limits are saved with the agent. A connected execution service is not available in this prototype.</p><div className="agent-limits-grid"><label className="agent-field">Maximum steps<input type="number" min={1} max={30} value={profile.maxSteps} onChange={(event) => onChange({ maxSteps: Math.min(30, Math.max(1, Number(event.target.value) || 1)) })} /><small>1–30 steps</small></label><label className="agent-field">Timeout<input type="number" min={5} max={300} value={profile.timeoutSeconds} onChange={(event) => onChange({ timeoutSeconds: Math.min(300, Math.max(5, Number(event.target.value) || 5)) })} /><small>5–300 seconds</small></label></div></> },
  ];

  return <div className="agent-editor">
    <header className="agent-editor-heading">{storageError && <div className="agents-storage-error" role="alert"><span>!</span><p><strong>Saved agent data needs attention.</strong> Changes are kept in this session until local storage is available.</p><button type="button" onClick={onRetryStorage}>Retry</button></div>}<button type="button" className="agent-back-link" onClick={onBack}><span aria-hidden="true">←</span> Your agents</button><div className="agent-editor-title-row"><div><p className="eyebrow"><span className="eyebrow-mark" />AGENT BUILDER</p><h1>{editor.id ? profile.name || "Edit agent" : "Create an agent"}</h1><p>Shape a focused specialist, then preview how it receives work.</p></div><span className={`agent-dirty-state${saveStateClass}`}><i />{saveStateLabel}</span></div></header>
    <div className="agent-editor-layout"><div className="agent-editor-form-column">{controls.map((section) => <details className="agent-editor-section" key={section.title} open={openSections.includes(section.title)} onToggle={(event) => { const isOpen = event.currentTarget.open; setOpenSections((current) => isOpen ? current.includes(section.title) ? current : [...current, section.title] : current.filter((item) => item !== section.title)); }}><summary><span className="agent-section-index">{String(controls.indexOf(section) + 1).padStart(2, "0")}</span><span className="agent-section-heading"><strong>{section.title}</strong><small>{section.summary}</small></span><span className="agent-section-chevron" aria-hidden="true">⌄</span></summary><div className="agent-section-content">{section.content}</div></details>)}</div>
      <aside className="agent-test-panel"><div className="agent-test-header"><div><span className="agents-overline">CURRENT CONFIGURATION</span><h2>Test your agent</h2></div><span className="agent-preview-badge"><i />Preview only</span></div><p className="agent-test-intro">See what this agent would receive. Nothing is sent to a connector.</p>
        <label className="agent-field agent-test-input">Sample input<textarea rows={5} value={testInput} onChange={(event) => { onInputChange(event.target.value); }} placeholder={profile.inputExample || "Enter a sample request to preview"} /></label>
        <button type="button" className="button button-primary agent-run-test" disabled={!testInput.trim()} onClick={onTest}><span aria-hidden="true">▷</span>Run test</button>
        {testRun ? <div className="agent-test-result" aria-live="polite"><span className="agent-result-kicker">PREVIEW RESULT</span><p>This agent would receive the sample input alongside its instructions and {profile.connectors.length ? "the selected connector permissions" : "no connector permissions"}. Live execution is not connected, so no agent or tool was run.</p><div className="agent-test-input-received"><span>INPUT RECEIVED</span><p>{testInput}</p></div></div> : <div className="agent-test-placeholder"><span className="agent-preview-glyph">✦</span><p>Run a preview to inspect the input this agent would receive.</p></div>}
        <div className="agent-tool-call-list"><div><strong>Tool calls</strong><span>{testRun ? connectorCalls.length : "—"}</span></div>{testRun && connectorCalls.length ? connectorCalls.map((call) => <span className="agent-tool-call" key={call}><i />{call}<small>preview</small></span>) : <p>{profile.connectors.length ? "Selected connectors appear here during a preview." : "No connectors selected."}</p>}</div>
        <div className="agent-no-secrets"><span>◇</span><p>Preview uses only your sample input. Connector credentials are never included or displayed.</p></div>
      </aside></div>
    <footer className="agent-editor-footer"><div className="agent-footer-status"><span className={`agent-dirty-state${saveStateClass}`}><i />{footerSaveLabel}</span>{blockers.length > 0 && <span className="agent-blocker-summary">To make available: {blockers.join(" · ")}</span>}</div><div className="agent-footer-actions"><button type="button" className="button button-secondary" onClick={onBack}>Cancel</button><button type="button" className="button button-secondary" onClick={onSaveDraft}>Save draft</button><button type="button" className="button button-primary" disabled={blockers.length > 0} title={blockers.length ? blockers.join(" · ") : "Make this agent available in Studio"} onClick={onPublish}>Make available <span aria-hidden="true">↗</span></button></div></footer>
  </div>;
}
