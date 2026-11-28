import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { seededIncident } from "./demoData";

export type InvestigationMode = "sample" | "running" | "partial" | "failed" | "stale" | "no-evidence" | "disconnected" | "done";
type ListStatus = "Running" | "Needs review" | "Done" | "Failed";

export function listStatusForMode(mode: InvestigationMode): ListStatus {
  if (mode === "running") return "Running";
  if (mode === "done") return "Done";
  if (mode === "failed") return "Failed";
  return "Needs review";
}

type EvidenceStatus = "Fresh" | "Stale" | "Unavailable";
type EvidenceItem = {
  id: string;
  group: "Deployments" | "Logs" | "Services" | "Runbooks";
  name: string;
  source: string;
  time: string;
  excerpt: string;
  why: string;
  status: EvidenceStatus;
  findings: string[];
};

const evidenceItems: EvidenceItem[] = [
  {
    id: "deploy",
    group: "Deployments",
    name: "Release 2024.11.18.2",
    source: "Sample deployment record",
    time: "09:31 UTC",
    excerpt: "Payments API deployment completed. The release includes a database connection pool setting change. This is a seeded deployment record, not a live source control or CI connection.",
    why: "Places the configuration change before the latency symptoms in this sample timeline.",
    status: "Fresh",
    findings: ["pool-change"],
  },
  {
    id: "logs",
    group: "Logs",
    name: "payments-api.log",
    source: "Sample log excerpt",
    time: "09:38 UTC",
    excerpt: "Repeated connection acquisition waits appear in this seeded excerpt after the deployment. Values are illustrative; no live telemetry or production logs were queried.",
    why: "The waits are consistent with contention around a smaller connection pool.",
    status: "Fresh",
    findings: ["pool-change", "traffic"],
  },
  {
    id: "config",
    group: "Services",
    name: "Database pool setting",
    source: "Sample service configuration",
    time: "09:31 UTC",
    excerpt: "The configured pool size changed from 40 to 20 in the sample release notes. This value is part of the fixture and has not been checked against a running service.",
    why: "Confirms the direction of the configuration change described by the sample deployment.",
    status: "Fresh",
    findings: ["pool-change"],
  },
  {
    id: "runbook",
    group: "Runbooks",
    name: "Payments API latency runbook",
    source: "Sample runbook excerpt",
    time: "Updated Nov 18, 2024",
    excerpt: "After a deployment, compare p95 latency with connection pool saturation and database wait time. Verify the release behavior before considering a configuration change.",
    why: "Provides a safe, read-only verification sequence for the suspected cause.",
    status: "Fresh",
    findings: ["pool-change", "traffic"],
  },
];

const findings = [
  {
    id: "pool-change",
    title: "A smaller connection pool may explain the new waits",
    confidence: "Medium",
    rationale: "The sample release notes reduce the pool size, and the seeded log excerpt shows connection acquisition waits shortly afterward. The sequence is consistent with the latency increase, but does not establish causation.",
    evidence: ["deploy", "logs", "config"],
    against: "No live latency series or pool saturation metrics are available to confirm the relationship.",
    assumptions: "The deployment and log timestamps in the sample describe the same service and environment.",
    questions: "Did p95 latency and pool saturation rise together after this release?",
    change: "Live metrics showing no pool saturation, or a latency rise before the release, would weaken this explanation.",
  },
  {
    id: "traffic",
    title: "A change in request volume remains possible",
    confidence: "Low",
    rationale: "The sample log excerpt alone cannot distinguish connection contention caused by pool capacity from higher incoming request volume.",
    evidence: ["logs", "runbook"],
    against: "The fixture contains no request-rate measurements for the affected time window.",
    assumptions: "A traffic increase could create similar waits without a pool configuration issue.",
    questions: "Did request volume change during the same interval?",
    change: "A stable request rate alongside rising pool saturation would make this explanation less likely.",
  },
];

const progressLabels = ["Gathering context", "Reviewing evidence", "Comparing possible causes", "Preparing summary"];
const sectionLinks = [
  ["answer", "Answer"],
  ["question", "Question and scope"],
  ["findings", "Findings"],
  ["evidence", "Evidence"],
  ["outcome", "Outcome"],
  ["activity", "Activity"],
] as const;

function relativeTime(timestamp: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function absoluteTime(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(timestamp);
}

function sourceDateTime(timestamp: number) {
  return new Date(timestamp).toISOString();
}

const sampleUpdatedAt = Date.now() - 4 * 60_000;

function StatusPill({ status }: { status: ListStatus | string }) {
  return <span className={`iw-status-pill iw-status-${status.toLowerCase().replaceAll(" ", "-")}`}>{status}</span>;
}

export function InvestigationsPage({
  drafts,
  query,
  setQuery,
  onOpen,
  onOpenChat,
  onNew,
  mode,
}: {
  drafts: { id: string; title: string; chatId: string }[];
  query: string;
  setQuery: (value: string) => void;
  onOpen: () => void;
  onOpenChat: (chatId: string) => void;
  onNew: () => void;
  mode: InvestigationMode;
}) {
  const [statusFilter, setStatusFilter] = useState("All statuses");
  const [sortOrder, setSortOrder] = useState("Recent first");
  const items = useMemo(() => {
    const all = [
      {
        id: seededIncident.id,
        title: seededIncident.title,
        summary: "Pool change and connection waits follow the sample deployment.",
        updatedAt: sampleUpdatedAt,
        status: listStatusForMode(mode),
        open: onOpen,
      },
      ...drafts.map((draft) => ({
        id: draft.id,
        title: draft.title,
        summary: "Saved locally from Chat; no external systems were queried.",
        updatedAt: Number.parseInt(draft.id, 10) || sampleUpdatedAt,
        status: "Needs review" as ListStatus,
        open: () => onOpenChat(draft.chatId),
      })),
    ];
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = all.filter((item) =>
      (!normalizedQuery || `${item.title} ${item.summary}`.toLowerCase().includes(normalizedQuery)) &&
      (statusFilter === "All statuses" || item.status === statusFilter),
    );
    return filtered.sort((a, b) => sortOrder === "Recent first" ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt);
  }, [drafts, mode, onOpen, onOpenChat, query, sortOrder, statusFilter]);

  return <main className="iw-list-page">
    <header className="iw-list-heading">
      <div>
        <p className="iw-eyebrow">INVESTIGATIONS</p>
        <h1>Investigations</h1>
        <p>Review the answer first, then explore its evidence.</p>
      </div>
      <button className="iw-primary-button" type="button" onClick={onNew}>New investigation</button>
    </header>

    <div className="iw-list-controls">
      <label className="iw-search">
        <span aria-hidden="true">⌕</span>
        <span className="visually-hidden">Search investigations</span>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search investigations" />
      </label>
      <label className="iw-select-label"><span>Status</span><select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option>All statuses</option><option>Running</option><option>Needs review</option><option>Done</option><option>Failed</option></select></label>
      <label className="iw-select-label"><span>Updated</span><select aria-label="Sort by last updated" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}><option>Recent first</option><option>Oldest first</option></select></label>
      <span className="iw-result-count">{items.length} {items.length === 1 ? "investigation" : "investigations"}</span>
    </div>

    {items.length ? <div className="iw-investigation-rows" role="list" aria-label="Investigation results">
      {items.map((item) => <button className="iw-investigation-row" type="button" key={item.id} onClick={item.open} role="listitem">
        <StatusPill status={item.status} />
        <strong title={item.title}>{item.title}</strong>
        <time dateTime={sourceDateTime(item.updatedAt)} title={absoluteTime(item.updatedAt)}>{relativeTime(item.updatedAt)}</time>
        <span className="iw-row-summary" title={item.summary}>{item.summary}</span>
        <span className="iw-row-arrow" aria-hidden="true">↗</span>
      </button>)}
    </div> : <div className="iw-empty-state">
      <h2>{query || statusFilter !== "All statuses" ? "No matching investigations" : "No investigations yet"}</h2>
      <p>{query || statusFilter !== "All statuses" ? "Adjust the search or status filter to see more results." : "Start with a question or open the sample investigation."}</p>
      <div><button className="iw-primary-button" type="button" onClick={onNew}>New investigation</button><button className="iw-text-button" type="button" onClick={() => { setQuery(""); setStatusFilter("All statuses"); onOpen(); }}>Try the sample</button></div>
    </div>}
  </main>;
}

export function InvestigationWorkspace({ mode, setMode, onBack }: { mode: InvestigationMode; setMode: (mode: InvestigationMode) => void; onBack: () => void }) {
  const [progressStage, setProgressStage] = useState(0);
  const [activeSection, setActiveSection] = useState("answer");
  const [expandedFinding, setExpandedFinding] = useState<string | null>(null);
  const [hoveredFinding, setHoveredFinding] = useState<string | null>(null);
  const [hoveredEvidence, setHoveredEvidence] = useState<string | null>(null);
  const [selectedEvidence, setSelectedEvidence] = useState<string | null>(null);
  const [viewedEvidence, setViewedEvidence] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [scope, setScope] = useState({ service: "payments-api", window: "30 minutes", environment: "Production" });
  const [scopeDraft, setScopeDraft] = useState(scope);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewState, setReviewState] = useState<"pending" | "approved" | "changes">("pending");
  const [feedback, setFeedback] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const updatedAt = sampleUpdatedAt;

  const running = mode === "running";
  const status = mode === "running" ? "Running" : mode === "done" ? "Done" : mode === "failed" ? "Failed" : mode === "partial" ? "Partial" : "Needs review";
  const allUnavailable = mode === "disconnected";
  const noEvidence = mode === "no-evidence";
  const answer = mode === "failed"
    ? "The investigation stopped before a complete summary was prepared. Existing sample context is still available below; retry is possible."
    : mode === "no-evidence"
      ? "No supporting evidence was found in the sample sources searched. The cause is undetermined until a telemetry or deployment source is available."
      : "The latency increase is consistent with a smaller database connection pool introduced in the sample deployment. The timing makes it a plausible contributor, but sample data alone cannot confirm causation. Verify against live telemetry before changing configuration.";
  const confidence = mode === "no-evidence" || mode === "failed" ? null : mode === "partial" ? "Low" : "Medium";
  const visibleEvidence = evidenceItems.map((item) => {
    if (mode === "stale" && item.id === "logs") return { ...item, status: "Stale" as const };
    if (allUnavailable && (item.id === "deploy" || item.id === "config")) return { ...item, status: "Unavailable" as const };
    return item;
  });
  const evidenceById = useMemo(() => new Map(visibleEvidence.map((item) => [item.id, item])), [visibleEvidence]);
  const openedEvidence = selectedEvidence ? evidenceById.get(selectedEvidence) ?? null : null;

  useEffect(() => {
    if (!running) return;
    setProgressStage(0);
    const timer = window.setInterval(() => setProgressStage((current) => Math.min(progressLabels.length - 1, current + 1)), 1900);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setActiveSection(visible[0].target.id.replace("iw-", ""));
    }, { root, rootMargin: "-72px 0px -68% 0px", threshold: 0 });
    sectionLinks.forEach(([id]) => {
      const section = root.querySelector(`#iw-${id}`);
      if (section) observer.observe(section);
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!openedEvidence) return;
    setViewedEvidence((current) => current.includes(openedEvidence.id) ? current : [...current, openedEvidence.id]);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedEvidence(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [openedEvidence]);

  const openEvidence = (id: string) => setSelectedEvidence(id);
  const linkedFindingIds = (evidenceId: string | null) => evidenceId ? findings.filter((finding) => finding.evidence.includes(evidenceId)).map((finding) => finding.id) : [];
  const activeEvidenceId = hoveredEvidence ?? selectedEvidence;
  const activeFindingIds = linkedFindingIds(activeEvidenceId);

  const copySummary = async () => {
    const content = [
      `# ${seededIncident.title}`,
      "",
      answer,
      confidence ? `\nConfidence: ${confidence}. The sample sequence supports this explanation, but live telemetry has not confirmed it.` : "",
      "\n## Findings",
      ...findings.map((finding) => `- **${finding.title} (${finding.confidence})** — ${finding.rationale}`),
      "\n## Evidence",
      ...evidenceItems.map((item) => `- ${item.name} — ${item.source}, ${item.time}`),
      "\nSample data only. No production systems were queried and no changes were made.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(content);
      setFeedback("Summary copied as Markdown.");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = content;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.append(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      setFeedback(copied ? "Summary copied as Markdown." : "Copy was unavailable in this browser.");
    }
    setMenuOpen(false);
  };

  const saveScope = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setScope(scopeDraft);
    setScopeOpen(false);
    setMode("running");
    setFeedback("Scope updated. A local sample run preview has started.");
  };

  const submitReview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reviewComment.trim()) return;
    setReviewState("changes");
    setFeedback("Review request saved in this demo.");
    setReviewComment("");
  };

  const showLongText = (item: EvidenceItem) => {
    return <details className="iw-excerpt-disclosure"><summary>Show more</summary><p>{item.excerpt}</p></details>;
  };

  return <div className="iw-scroll-frame" ref={scrollRef}>
    <header className="iw-case-header">
      <div className="iw-case-header-grid">
        <div className="iw-case-header-spacer" aria-hidden="true" />
        <div className="iw-case-heading">
          <button type="button" className="iw-back-link" onClick={onBack} aria-label="Back to investigations">←</button>
          <div className="iw-case-title-block">
            <h1 title={seededIncident.title}>{seededIncident.title}</h1>
            <div className="iw-case-meta"><StatusPill status={status} /><span title={`Updated ${absoluteTime(updatedAt)}`}>Updated {relativeTime(updatedAt)}</span></div>
          </div>
          <div className="iw-case-actions">
            {running ? <button className="iw-secondary-button" type="button" onClick={() => setMode("partial")}>Stop</button> : mode === "done" || mode === "failed" ? <button className="iw-primary-button" type="button" onClick={() => setMode("running")}>Re-run</button> : mode === "sample" || mode === "partial" ? <button className="iw-primary-button" type="button" onClick={() => { setMode("done"); setFeedback("Investigation marked reviewed."); }}>Mark reviewed</button> : null}
            <div className="iw-menu-wrap">
              <button className="iw-icon-button" type="button" aria-label="More investigation actions" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>···</button>
              {menuOpen && <div className="iw-actions-menu">
                <button type="button" onClick={() => void copySummary()}>Copy summary as Markdown</button>
                <label>Preview state<select value={mode} onChange={(event) => { setMode(event.target.value as InvestigationMode); setMenuOpen(false); }}><option value="sample">Sample</option><option value="running">Running</option><option value="partial">Partial</option><option value="failed">Failed</option><option value="stale">Stale evidence</option><option value="no-evidence">No evidence found</option><option value="disconnected">Connector disconnected</option><option value="done">Done</option></select></label>
              </div>}
            </div>
          </div>
        </div>
      </div>
    </header>

    <div className="iw-case-grid">
      <nav className="iw-section-index" aria-label="Investigation sections">
        {sectionLinks.map(([id, label]) => <a className={activeSection === id ? "is-active" : ""} href={`#iw-${id}`} key={id} aria-current={activeSection === id ? "location" : undefined}>{label}</a>)}
      </nav>

      <div className="iw-reading-column">
        {feedback && <div className="iw-feedback" role="status"><span>{feedback}</span><button type="button" aria-label="Dismiss message" onClick={() => setFeedback("")}>×</button></div>}

        <section className={`iw-answer-section${running ? " is-running" : ""}`} id="iw-answer" aria-labelledby="iw-answer-title">
          <div className="iw-section-heading"><p className="iw-eyebrow">ANSWER</p>{mode === "partial" && <span className="iw-partial-pill">Partial</span>}</div>
          <div className="iw-answer-card">
            <h2 id="iw-answer-title">{running ? "Investigation in progress" : mode === "failed" ? "The investigation could not be completed" : mode === "no-evidence" ? "No supporting evidence found" : "Pool sizing is a plausible contributor"}</h2>
            {running ? <div className="iw-progress" aria-live="polite"><span className="iw-progress-dot" /><span key={progressStage}>{progressLabels[progressStage]}</span><small>Local preview · no live systems queried</small></div> : <p className="iw-answer-copy">{answer}</p>}
            {!running && <div className="iw-answer-footer">
              {confidence && <div className="iw-confidence"><span>Confidence</span><strong>{confidence}</strong><small>{confidence === "Medium" ? "Sample sequence supports this; live metrics are needed to confirm it." : "Only partial sample context is available."}</small></div>}
              <div className="iw-support-count"><strong>{noEvidence ? "0" : mode === "failed" ? "2" : mode === "partial" ? "2" : "4"}</strong><span>supporting evidence items</span></div>
              <div className="iw-next-step"><span>Recommended next step</span><strong>{noEvidence ? "Connect a telemetry source, then retry the search." : "Compare live p95 latency, pool saturation, and database wait time."}</strong></div>
            </div>}
            {mode === "failed" && <p className="iw-inline-state">The sample context step completed, but evidence comparison did not. Retry is available.</p>}
          </div>
        </section>

        <section className="iw-content-section" id="iw-question" aria-labelledby="iw-question-title">
          <div className="iw-section-heading"><div><p className="iw-eyebrow">QUESTION AND SCOPE</p><h2 id="iw-question-title">Why did payments API latency increase after deployment?</h2></div>
            <div className="iw-scope-wrap"><button className="iw-text-button" type="button" aria-expanded={scopeOpen} onClick={() => { setScopeDraft(scope); setScopeOpen((open) => !open); }}>Refine scope</button>
              {scopeOpen && <form className="iw-scope-popover" onSubmit={saveScope}><strong>Investigation scope</strong><label>Service<input value={scopeDraft.service} onChange={(event) => setScopeDraft({ ...scopeDraft, service: event.target.value })} /></label><label>Time window<select value={scopeDraft.window} onChange={(event) => setScopeDraft({ ...scopeDraft, window: event.target.value })}><option>30 minutes</option><option>1 hour</option><option>24 hours</option></select></label><label>Environment<select value={scopeDraft.environment} onChange={(event) => setScopeDraft({ ...scopeDraft, environment: event.target.value })}><option>Production</option><option>Staging</option><option>Development</option></select></label><button className="iw-primary-button" type="submit">Save and re-run</button></form>}
            </div>
          </div>
          <div className="iw-scope-chips"><span>{scope.service}</span><span>{scope.window}</span><span>{scope.environment}</span></div>
        </section>

        <section className="iw-content-section" id="iw-findings" aria-labelledby="iw-findings-title">
          <div className="iw-section-heading"><div><p className="iw-eyebrow">FINDINGS</p><h2 id="iw-findings-title">Possible causes</h2></div><span className="iw-muted-count">Ranked by current support</span></div>
          {noEvidence ? <div className="iw-no-evidence"><strong>Nothing supports a conclusion yet.</strong><p>Sample deployment notes, log excerpts, and the latency runbook were searched. Connect a telemetry source or broaden the time window, then retry.</p><a href="#connectors">Open Connectors</a></div> : <div className="iw-findings-list">{findings.map((finding, index) => {
            const active = hoveredFinding === finding.id || activeFindingIds.includes(finding.id);
            const expanded = expandedFinding === finding.id;
            return <article id={`iw-finding-${finding.id}`} className={`iw-finding${active ? " is-highlighted" : ""}${expanded ? " is-expanded" : ""}`} key={finding.id} onMouseEnter={() => setHoveredFinding(finding.id)} onMouseLeave={() => setHoveredFinding(null)} onFocus={() => setHoveredFinding(finding.id)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHoveredFinding(null); }}>
              <button className="iw-finding-toggle" type="button" aria-expanded={expandedFinding === finding.id} onClick={() => setExpandedFinding((current) => current === finding.id ? null : finding.id)}><span className="iw-finding-rank">{index + 1}</span><span className="iw-finding-copy"><strong>{finding.title}</strong><span>{finding.rationale}</span></span><span className="iw-finding-confidence">{mode === "partial" ? "Low" : finding.confidence}</span><span className="iw-finding-evidence-count">{finding.evidence.length} evidence items</span><span className={`iw-disclosure-chevron${expandedFinding === finding.id ? " is-open" : ""}`} aria-hidden="true">⌄</span></button>
              <div className="iw-finding-details" aria-hidden={!expanded} inert={!expanded}>
                <div><span className="iw-fact-tag is-observed">Observed</span><p>Connection waits appear in the sample log excerpt, and a pool size change is recorded in the sample deployment notes.</p></div>
                <div><span className="iw-fact-tag is-inferred">Inferred</span><p><em>{finding.rationale}</em></p></div>
                <div className="iw-finding-evidence-links"><strong>Supporting evidence</strong>{finding.evidence.map((id) => { const item = evidenceById.get(id); return item ? <button type="button" key={id} onClick={() => openEvidence(id)}>{item.name} <span>{item.status}</span></button> : null; })}</div>
                <dl><div><dt>Evidence against</dt><dd>{finding.against}</dd></div><div><dt>Assumptions</dt><dd>{finding.assumptions}</dd></div><div><dt>Open question</dt><dd>{finding.questions}</dd></div><div><dt>What would change this conclusion</dt><dd>{finding.change}</dd></div></dl>
              </div>
            </article>;
          })}</div>}
        </section>

        <section className="iw-content-section" id="iw-evidence" aria-labelledby="iw-evidence-title">
          <div className="iw-section-heading"><div><p className="iw-eyebrow">EVIDENCE</p><h2 id="iw-evidence-title">Sources reviewed</h2></div><span className="iw-muted-count">{noEvidence ? "0 items" : `${visibleEvidence.length} items`}</span></div>
          {allUnavailable && <div className="iw-connector-notice" role="status"><span><strong>Deployment connector disconnected.</strong> Deployment and service configuration records are unavailable.</span><a href="#connectors">Open Connectors</a></div>}
          {noEvidence ? <div className="iw-no-evidence"><strong>No evidence rows to display.</strong><p>Search covered sample logs, deployment notes, service configuration, and runbooks.</p></div> : <div className="iw-evidence-groups">{["Logs", "Deployments", "Runbooks", "Services"].map((group) => {
            const groupItems = visibleEvidence.filter((item) => item.group === group);
            if (!groupItems.length) return null;
            return <div className="iw-evidence-group" key={group}><h3>{group}</h3>{groupItems.map((item) => {
              const related = item.findings.some((id) => hoveredFinding === id);
              const highlighted = related || item.id === activeEvidenceId;
              return <article className={`iw-evidence-row${highlighted ? " is-highlighted" : ""}${viewedEvidence.includes(item.id) ? " is-viewed" : " is-new"}`} key={item.id} onMouseEnter={() => setHoveredEvidence(item.id)} onMouseLeave={() => setHoveredEvidence(null)} onFocus={() => setHoveredEvidence(item.id)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHoveredEvidence(null); }}>
                <span className="iw-source-icon" aria-hidden="true">{group === "Logs" ? "≋" : group === "Deployments" ? "↗" : group === "Services" ? "◇" : "▤"}</span>
                <div className="iw-evidence-copy"><div className="iw-evidence-title-row"><strong>{item.name}</strong><span className={`iw-evidence-status iw-evidence-${item.status.toLowerCase()}`}>{item.status}</span>{!viewedEvidence.includes(item.id) && <span className="iw-new-label">New</span>}</div><span className="iw-source-line"><span>Sample</span> · {item.source} · <time>{item.time}</time></span><p className="iw-evidence-excerpt">{item.excerpt}</p>{showLongText(item)}<p className="iw-why-line"><strong>Why it matters</strong> {item.why}</p></div>
                <button type="button" className="iw-open-evidence" onClick={() => openEvidence(item.id)} aria-label={`Open ${item.name}`}>View</button>
              </article>;
            })}</div>;
          })}</div>}
        </section>

        <section className="iw-content-section" id="iw-outcome" aria-labelledby="iw-outcome-title">
          <div className="iw-section-heading"><div><p className="iw-eyebrow">OUTCOME AND NEXT STEPS</p><h2 id="iw-outcome-title">Verify before changing configuration</h2></div></div>
          <p className="iw-outcome-copy">The sample points to a possible pool sizing issue. Compare live p95 latency, pool saturation, and database wait time around release 2024.11.18.2 before deciding whether the setting should change.</p>
          <ul className="iw-actions-list"><li><span>Read-only</span><p>Compare p95 latency and connection pool saturation for the affected service and time window.</p></li><li><span>Changes something</span><p>Adjusting pool size would affect production capacity. This workspace does not execute that change.</p></li></ul>
          <div className="iw-review-block"><div><strong>Human review</strong><p>{reviewState === "approved" ? "You approved the sample recommendation." : reviewState === "changes" ? "Changes requested. Your note is saved in this demo." : "Approve the read-only recommendation or request changes with a comment."}</p></div>{reviewState === "pending" && <div className="iw-review-actions"><button className="iw-primary-button" type="button" onClick={() => { setReviewState("approved"); setFeedback("Recommendation approved. No action was run."); }}>Approve recommendation</button><form onSubmit={submitReview}><label className="visually-hidden" htmlFor="iw-review-comment">Comment for requested changes</label><input id="iw-review-comment" value={reviewComment} onChange={(event) => setReviewComment(event.target.value)} placeholder="Comment to request changes" /><button className="iw-secondary-button" type="submit" disabled={!reviewComment.trim()}>Request changes</button></form></div>}</div>
        </section>

        <details className="iw-activity-section" id="iw-activity">
          <summary><span><span className="iw-eyebrow">ACTIVITY</span><strong>Investigation history</strong></span><span className="iw-activity-summary">4 updates <span aria-hidden="true">⌄</span></span></summary>
          <ol><li><time>09:42 UTC</time><span>Investigation opened</span><small>Sample payments latency scenario</small></li><li><time>09:43 UTC</time><span>Context gathered</span><small>Deployment and service notes reviewed</small></li><li><time>09:44 UTC</time><span>Evidence reviewed</span><small>Log excerpt and runbook compared</small></li><li><time>09:45 UTC</time><span>Summary prepared</span><small>Human verification recommended</small></li></ol>
        </details>
        <p className="iw-safety-note">Sample data · No live systems were queried and no production changes were made.</p>
      </div>
    </div>

    {openedEvidence && <div className="iw-drawer-layer">
      <button className="iw-drawer-backdrop" type="button" aria-label="Close evidence details" onClick={() => setSelectedEvidence(null)} />
      <aside className="iw-evidence-drawer" aria-labelledby="iw-drawer-title" role="dialog" aria-modal="true">
        <header><div><p className="iw-eyebrow">EVIDENCE DETAIL</p><h2 id="iw-drawer-title">{openedEvidence.name}</h2></div><button type="button" className="iw-icon-button" onClick={() => setSelectedEvidence(null)} aria-label="Close evidence drawer">×</button></header>
        <div className="iw-drawer-meta"><span>{openedEvidence.group}</span><time>{openedEvidence.time}</time><span className={`iw-evidence-status iw-evidence-${openedEvidence.status.toLowerCase()}`}>{openedEvidence.status}</span></div>
        <p className="iw-drawer-source">{openedEvidence.source}</p>
        <div className="iw-drawer-excerpt"><p>{openedEvidence.excerpt}</p></div>
        <section><h3>Why it matters</h3><p>{openedEvidence.why}</p></section>
        <section><h3>Used by findings</h3><div className="iw-drawer-findings">{openedEvidence.findings.map((id) => { const finding = findings.find((item) => item.id === id); return finding ? <button type="button" key={id} onClick={() => { setExpandedFinding(id); setSelectedEvidence(null); window.setTimeout(() => document.getElementById(`iw-finding-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 0); }}>{finding.title}</button> : null; })}</div></section>
        <a className="iw-source-link" href="#connectors">View connector details <span aria-hidden="true">↗</span></a>
      </aside>
    </div>}
  </div>;
}
