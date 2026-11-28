import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

type NodeType = "service" | "file" | "repo" | "config" | "dependency";
type Confidence = "confirmed" | "inferred";
type Direction = "upstream" | "downstream";
type RippleNode = {
  id: string;
  name: string;
  meta: string;
  type: NodeType;
  detail: string;
  source: string;
  aliases?: string[];
};
type RippleEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
  relation: string;
  confidence: Confidence;
};
type ReachableNode = RippleNode & {
  distance: number;
  direction?: Direction;
  confidence: Confidence;
  parentEdge?: RippleEdge;
  parentId?: string;
  pathNodes: string[];
  pathEdges: string[];
  x: number;
  y: number;
};

const sampleQueries = [
  { label: "Payments API", query: "Payments API latency increased after deployment." },
  { label: "Charge file", query: "src/payments/charge.ts" },
  { label: "Checkout repo", query: "apps/checkout-web" },
];

const nodes: RippleNode[] = [
  { id: "payments-api", name: "Payments API", meta: "payments-api · service", type: "service", detail: "The changed service in the seeded deployment scenario.", source: "Seeded service map", aliases: ["payments-api", "payments api", "api latency", "payments service"] },
  { id: "checkout-service", name: "Checkout service", meta: "checkout-service · service", type: "service", detail: "Sends authorization requests to Payments API.", source: "Seeded service map", aliases: ["checkout service"] },
  { id: "checkout-web", name: "Checkout web", meta: "apps/checkout-web · repo", type: "repo", detail: "The web application calls the Checkout service.", source: "Seeded repository map", aliases: ["apps/checkout-web", "checkout-web", "checkout repo"] },
  { id: "card-tokenizer", name: "Card tokenizer", meta: "@nexorbit/card-tokenizer · dependency", type: "dependency", detail: "The Checkout service uses the shared card tokenization package.", source: "Seeded dependency map", aliases: ["card tokenizer", "card-tokenizer"] },
  { id: "charge-file", name: "charge.ts", meta: "src/payments/charge.ts · file", type: "file", detail: "Handles payment authorization in the seeded source map.", source: "Seeded source map", aliases: ["src/payments/charge.ts", "charge.ts", "charge file"] },
  { id: "payment-timeout", name: "Request timeout", meta: "payments.timeout_ms · config", type: "config", detail: "Sets the request timeout used by Payments API.", source: "Seeded config map", aliases: ["payments.timeout_ms", "timeout config", "request timeout"] },
  { id: "mobile-client", name: "Mobile checkout", meta: "mobile-checkout · service", type: "service", detail: "Routes checkout requests through the web checkout API.", source: "Seeded service map", aliases: ["mobile checkout"] },
  { id: "ledger-writer", name: "Ledger writer", meta: "ledger-writer · service", type: "service", detail: "Persists authorization events from Payments API.", source: "Seeded service map", aliases: ["ledger writer", "ledger-writer"] },
  { id: "billing-events", name: "Billing events", meta: "billing.events · dependency", type: "dependency", detail: "Carries accepted payment events to downstream consumers.", source: "Seeded event map", aliases: ["billing.events", "billing events"] },
  { id: "fraud-rules", name: "Fraud rules", meta: "fraud/rules.yaml · config", type: "config", detail: "Rule evaluation runs during payment authorization.", source: "Seeded config map", aliases: ["fraud rules", "fraud/rules.yaml"] },
  { id: "receipt-worker", name: "Receipt worker", meta: "receipt-worker · service", type: "service", detail: "Builds receipts after a ledger event is written.", source: "Seeded service map", aliases: ["receipt worker", "receipt-worker"] },
  { id: "revenue-analytics", name: "Revenue analytics", meta: "revenue-analytics · service", type: "service", detail: "Consumes billing events for revenue reporting.", source: "Seeded service map", aliases: ["revenue analytics"] },
  { id: "invoice-generator", name: "Invoice generator", meta: "invoice-generator · service", type: "service", detail: "Creates invoices from accepted billing events.", source: "Seeded service map", aliases: ["invoice generator"] },
  { id: "fraud-model", name: "Fraud model", meta: "fraud-score · dependency", type: "dependency", detail: "Provides a score used by the fraud rule set.", source: "Seeded dependency map", aliases: ["fraud model"] },
  { id: "webhook-dispatcher", name: "Webhook dispatcher", meta: "webhook-dispatcher · service", type: "service", detail: "Delivers billing event notifications to configured clients.", source: "Seeded service map", aliases: ["webhook dispatcher"] },
  { id: "settlement-export", name: "Settlement export", meta: "settlement-export · service", type: "service", detail: "Builds settlement records from ledger entries.", source: "Seeded service map", aliases: ["settlement export"] },
  { id: "customer-timeline", name: "Customer timeline", meta: "customer-timeline · service", type: "service", detail: "Adds payment events to the customer activity timeline.", source: "Seeded service map", aliases: ["customer timeline"] },
  { id: "finance-warehouse", name: "Finance warehouse", meta: "finance/payments · repo", type: "repo", detail: "Loads billing events into the finance reporting workspace.", source: "Seeded repository map", aliases: ["finance warehouse"] },
  { id: "ops-alert", name: "Payment alerts", meta: "payment-latency · config", type: "config", detail: "Routes elevated payment latency to the operations alert rule.", source: "Seeded config map", aliases: ["payment alerts", "payment-latency"] },
  { id: "charge-tests", name: "Charge tests", meta: "tests/payments/charge.spec.ts · file", type: "file", detail: "Covers the authorization path for the charge handler.", source: "Seeded source map", aliases: ["charge tests", "charge.spec.ts"] },
  { id: "risk-dashboard", name: "Risk dashboard", meta: "risk-overview · service", type: "service", detail: "Reads fraud rule outcomes for the risk operations dashboard.", source: "Seeded service map", aliases: ["risk dashboard"] },
];

const edges: RippleEdge[] = [
  { id: "checkout-api", from: "checkout-service", to: "payments-api", label: "calls", relation: "Checkout service calls Payments API", confidence: "confirmed" },
  { id: "web-checkout", from: "checkout-web", to: "checkout-service", label: "routes to", relation: "Checkout web routes requests to Checkout service", confidence: "confirmed" },
  { id: "tokenizer-checkout", from: "card-tokenizer", to: "checkout-service", label: "used by", relation: "Card tokenization package is used by Checkout service", confidence: "inferred" },
  { id: "charge-api", from: "charge-file", to: "payments-api", label: "implements", relation: "charge.ts implements the Payments API authorization path", confidence: "confirmed" },
  { id: "timeout-api", from: "payment-timeout", to: "payments-api", label: "configures", relation: "payments.timeout_ms configures Payments API", confidence: "confirmed" },
  { id: "mobile-web", from: "mobile-client", to: "checkout-web", label: "requests", relation: "Mobile checkout requests the Checkout web application", confidence: "inferred" },
  { id: "api-ledger", from: "payments-api", to: "ledger-writer", label: "writes to", relation: "Payments API writes authorization events to Ledger writer", confidence: "confirmed" },
  { id: "api-billing", from: "payments-api", to: "billing-events", label: "publishes", relation: "Payments API publishes accepted billing events", confidence: "confirmed" },
  { id: "api-fraud", from: "payments-api", to: "fraud-rules", label: "evaluates", relation: "Payments API evaluates Fraud rules during authorization", confidence: "inferred" },
  { id: "ledger-receipt", from: "ledger-writer", to: "receipt-worker", label: "triggers", relation: "Ledger events trigger Receipt worker", confidence: "inferred" },
  { id: "billing-analytics", from: "billing-events", to: "revenue-analytics", label: "consumed by", relation: "Revenue analytics consumes billing events", confidence: "inferred" },
  { id: "billing-invoice", from: "billing-events", to: "invoice-generator", label: "consumed by", relation: "Invoice generator consumes billing events", confidence: "inferred" },
  { id: "fraud-model-rules", from: "fraud-model", to: "fraud-rules", label: "scored by", relation: "Fraud rules use the Fraud model score", confidence: "inferred" },
  { id: "billing-webhook", from: "billing-events", to: "webhook-dispatcher", label: "delivered to", relation: "Webhook dispatcher receives billing events", confidence: "inferred" },
  { id: "ledger-settlement", from: "ledger-writer", to: "settlement-export", label: "exported by", relation: "Settlement export reads ledger entries", confidence: "inferred" },
  { id: "receipt-timeline", from: "receipt-worker", to: "customer-timeline", label: "updates", relation: "Receipt worker updates the customer timeline", confidence: "inferred" },
  { id: "analytics-warehouse", from: "revenue-analytics", to: "finance-warehouse", label: "loads to", relation: "Revenue analytics loads data into Finance warehouse", confidence: "inferred" },
  { id: "ledger-alert", from: "ledger-writer", to: "ops-alert", label: "monitored by", relation: "Payment alerts monitor the ledger path", confidence: "inferred" },
  { id: "tests-charge", from: "charge-tests", to: "charge-file", label: "covers", relation: "Charge tests cover the charge handler", confidence: "confirmed" },
  { id: "fraud-dashboard", from: "fraud-rules", to: "risk-dashboard", label: "reported to", relation: "Risk dashboard reports fraud rule outcomes", confidence: "inferred" },
];

const TYPE_LABELS: Record<NodeType, string> = { service: "Service", file: "File", repo: "Repo", config: "Config", dependency: "Dependency" };
const DEPTHS = [1, 2, 3] as const;
const DEFAULT_VISIBLE_INDIRECT = 2;
const DEFAULT_VISIBLE_UPSTREAM = 1;
const GROUP_X = 1120;
const ORIGIN_X = 560;
const COLUMN_GAP = 280;
const CARD_W = 232;
const CARD_H = 104;
const ROW_GAP = 152;
const START_Y = 150;
const SAMPLE_SOURCE_HREF = "#investigation/payments-latency";

function findOrigin(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  return nodes.find((node) => node.aliases?.some((alias) => alias.toLocaleLowerCase() === normalized || normalized.includes(alias.toLocaleLowerCase()))) ?? null;
}

function buildReachable(originId: string, maxDepth: number) {
  const start = nodes.find((node) => node.id === originId);
  if (!start) return [] as ReachableNode[];
  const visited = new Map<string, Omit<ReachableNode, "x" | "y">>();
  visited.set(start.id, { ...start, distance: 0, confidence: "confirmed", pathNodes: [start.id], pathEdges: [] });
  const queue = [start.id];
  while (queue.length) {
    const currentId = queue.shift()!;
    const current = visited.get(currentId)!;
    if (current.distance >= maxDepth) continue;
    const neighbors: { edge: RippleEdge; id: string; direction: Direction }[] = [];
    for (const edge of edges) {
      if (edge.from === currentId) neighbors.push({ edge, id: edge.to, direction: "downstream" });
      else if (edge.to === currentId) neighbors.push({ edge, id: edge.from, direction: "upstream" });
    }
    for (const neighbor of neighbors) {
      if (visited.has(neighbor.id)) continue;
      const next = nodes.find((node) => node.id === neighbor.id);
      if (!next) continue;
      visited.set(neighbor.id, {
        ...next,
        distance: current.distance + 1,
        direction: current.distance === 0 ? neighbor.direction : current.direction,
        confidence: current.confidence === "inferred" || neighbor.edge.confidence === "inferred" ? "inferred" : "confirmed",
        parentEdge: neighbor.edge,
        parentId: currentId,
        pathNodes: [...current.pathNodes, neighbor.id],
        pathEdges: [...current.pathEdges, neighbor.edge.id],
      });
      queue.push(neighbor.id);
    }
  }
  const columns = new Map<string, Omit<ReachableNode, "x" | "y">[]>();
  for (const node of visited.values()) {
    const column = `${node.direction ?? "origin"}:${node.distance}`;
    columns.set(column, [...(columns.get(column) ?? []), node]);
  }
  return [...visited.values()].map((node) => {
    const column = `${node.direction ?? "origin"}:${node.distance}`;
    const siblings = columns.get(column) ?? [];
    const index = siblings.findIndex((item) => item.id === node.id);
    const x = node.distance === 0 ? ORIGIN_X : node.direction === "upstream" ? ORIGIN_X - node.distance * COLUMN_GAP : ORIGIN_X + node.distance * COLUMN_GAP;
    const y = node.distance === 0 ? 390 : START_Y + index * ROW_GAP;
    return { ...node, x, y };
  });
}

function getEdgePath(source: ReachableNode, target: ReachableNode) {
  const sourceX = source.x + CARD_W / 2;
  const targetX = target.x + CARD_W / 2;
  const sourceY = source.y + CARD_H / 2;
  const targetY = target.y + CARD_H / 2;
  const bend = Math.max(50, Math.abs(targetX - sourceX) * .45);
  const sign = targetX >= sourceX ? 1 : -1;
  return `M ${sourceX} ${sourceY} C ${sourceX + bend * sign} ${sourceY}, ${targetX - bend * sign} ${targetY}, ${targetX} ${targetY}`;
}

function RippleNodeCard({ node, selected, dimmed, onSelect }: { node: ReachableNode; selected: boolean; dimmed: boolean; onSelect: () => void }) {
  return <button type="button" className={`ripple-graph-node ripple-confidence-${node.confidence}${selected ? " is-selected" : ""}${dimmed ? " is-dimmed" : ""}${node.distance === 0 ? " is-origin" : ""}`} style={{ left: node.x, top: node.y }} onPointerDown={(event) => event.stopPropagation()} onClick={onSelect} aria-pressed={selected}>
    <span className="ripple-node-mark" aria-hidden="true">{TYPE_LABELS[node.type].slice(0, 1)}</span>
    <span className="ripple-node-copy"><strong>{node.name}</strong><span>{node.meta}</span></span>
    <span className={`ripple-node-confidence ${node.confidence}`}>{node.confidence === "confirmed" ? "Confirmed" : "Inferred"}</span>
  </button>;
}

export default function RipplesPage() {
  const [draftQuery, setDraftQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [originId, setOriginId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"map" | "list">("map");
  const [depth, setDepth] = useState<1 | 2 | 3>(2);
  const [expanded, setExpanded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(true);
  const [confirmedOnly, setConfirmedOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState<NodeType | "all">("all");
  const [directionFilter, setDirectionFilter] = useState<"both" | Direction>("both");
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [zoom, setZoom] = useState(.85);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerX: number; pointerY: number; panX: number; panY: number } | null>(null);

  const emptyMatch = Boolean(activeQuery && !originId);
  const allReachable = useMemo(() => originId ? buildReachable(originId, depth) : [], [originId, depth]);
  const eligibleNodes = allReachable.filter((node) => {
    if (node.distance > 0 && confirmedOnly && node.confidence !== "confirmed") return false;
    if (node.distance > 0 && typeFilter !== "all" && node.type !== typeFilter) return false;
    if (node.distance > 0 && directionFilter !== "both" && node.direction !== directionFilter) return false;
    return true;
  });
  const downstreamIndirect = eligibleNodes.filter((node) => node.direction === "downstream" && node.distance > 1);
  const upstreamIndirect = eligibleNodes.filter((node) => node.direction === "upstream" && node.distance > 1);
  const visibleDownstreamIndirect = expanded ? downstreamIndirect : downstreamIndirect.slice(0, DEFAULT_VISIBLE_INDIRECT);
  const visibleUpstreamIndirect = expanded ? upstreamIndirect : upstreamIndirect.slice(0, DEFAULT_VISIBLE_UPSTREAM);
  const hiddenDownstream = expanded ? [] : downstreamIndirect.slice(DEFAULT_VISIBLE_INDIRECT);
  const hiddenUpstream = expanded ? [] : upstreamIndirect.slice(DEFAULT_VISIBLE_UPSTREAM);
  const renderedNodes = eligibleNodes.filter((node) => node.distance <= 1 || node.distance > 1 && node.direction === "upstream" && visibleUpstreamIndirect.some((visible) => visible.id === node.id) || node.distance > 1 && node.direction === "downstream" && visibleDownstreamIndirect.some((visible) => visible.id === node.id));
  const selectedNode = allReachable.find((node) => node.id === selectedId) ?? null;
  const listedSelected = renderedNodes.find((node) => node.id === selectedId) ?? null;
  const pathNodeIds = new Set(selectedNode?.pathNodes ?? []);
  const pathEdgeIds = new Set(selectedNode?.pathEdges ?? []);
  const visibleNodeById = new Map(renderedNodes.map((node) => [node.id, node]));
  const visibleEdges = edges.flatMap((edge) => {
    const source = visibleNodeById.get(edge.from);
    const target = visibleNodeById.get(edge.to);
    if (!source || !target || source.distance > depth || target.distance > depth) return [];
    const relation = source.parentEdge?.id === edge.id ? source.parentEdge : target.parentEdge?.id === edge.id ? target.parentEdge : null;
    if (!relation) return [];
    if (confirmedOnly && edge.confidence !== "confirmed") return [];
    return [{ edge, source, target }];
  });
  const moreX = hiddenDownstream.length ? ORIGIN_X + Math.max(...hiddenDownstream.map((node) => node.distance)) * COLUMN_GAP : GROUP_X;
  const moreUpstreamX = hiddenUpstream.length ? ORIGIN_X - Math.max(...hiddenUpstream.map((node) => node.distance)) * COLUMN_GAP : -GROUP_X;
  const moreY = START_Y + DEFAULT_VISIBLE_INDIRECT * ROW_GAP;
  const moreUpstreamY = START_Y + DEFAULT_VISIBLE_UPSTREAM * ROW_GAP;
  const minX = renderedNodes.length ? Math.min(...renderedNodes.map((node) => node.x), hiddenDownstream.length ? moreX : Number.POSITIVE_INFINITY, hiddenUpstream.length ? moreUpstreamX : Number.POSITIVE_INFINITY) - 56 : 0;
  const maxX = renderedNodes.length ? Math.max(...renderedNodes.map((node) => node.x + CARD_W), hiddenDownstream.length ? moreX + CARD_W : Number.NEGATIVE_INFINITY, hiddenUpstream.length ? moreUpstreamX + CARD_W : Number.NEGATIVE_INFINITY) + 56 : 0;
  const minY = renderedNodes.length ? Math.min(...renderedNodes.map((node) => node.y)) - 78 : 0;
  const maxY = renderedNodes.length ? Math.max(...renderedNodes.map((node) => node.y + CARD_H), hiddenDownstream.length ? moreY + CARD_H : Number.NEGATIVE_INFINITY, hiddenUpstream.length ? moreUpstreamY + CARD_H : Number.NEGATIVE_INFINITY) + 100 : 0;
  const world = { left: minX, top: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
  const worldRef = useRef(world);
  worldRef.current = world;
  const activeGroup = typeFilter !== "all" || directionFilter !== "both" || confirmedOnly;

  const fitMap = useCallback(() => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const bounds = worldRef.current;
    if (!rect || !bounds.width || !bounds.height) return;
    const scale = Math.max(.75, Math.min(1, (rect.width - 72) / bounds.width, (rect.height - 76) / bounds.height));
    setZoom(scale);
    setPan({ x: (rect.width - bounds.width * scale) / 2 - bounds.left * scale, y: (rect.height - bounds.height * scale) / 2 - bounds.top * scale });
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!originId || view !== "map" || !viewport) return;
    fitMap();
    const observer = new ResizeObserver(fitMap);
    observer.observe(viewport);
    window.addEventListener("resize", fitMap);
    return () => { observer.disconnect(); window.removeEventListener("resize", fitMap); };
    // A new search or depth change gets a comfortable fit; expanding groups preserves the view.
  }, [originId, depth, view, fitMap]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (filtersOpen) setFiltersOpen(false);
        else if (selectedId) setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filtersOpen, selectedId]);

  const search = (query: string) => {
    const found = findOrigin(query);
    setDraftQuery(query);
    setActiveQuery(query.trim());
    setOriginId(found?.id ?? null);
    setSelectedId(null);
    setExpanded(false);
    setView("map");
  };

  const focusNode = (node: ReachableNode) => {
    setOriginId(node.id);
    setActiveQuery(node.name);
    setDraftQuery(node.name);
    setSelectedId(node.id);
    setExpanded(false);
    setDepth(2);
    setView("map");
  };

  const adjustZoom = (next: number) => {
    const scale = Math.max(.75, Math.min(2, next));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    setPan({ x: centerX - (centerX - pan.x) * scale / zoom, y: centerY - (centerY - pan.y) * scale / zoom });
    setZoom(scale);
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("button, a, [data-ripple-edge]")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerX: event.clientX, pointerY: event.clientY, panX: pan.x, panY: pan.y };
  };

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPan({ x: dragRef.current.panX + event.clientX - dragRef.current.pointerX, y: dragRef.current.panY + event.clientY - dragRef.current.pointerY });
  };

  const stopPan = () => { dragRef.current = null; };

  const handleCopy = async () => {
    if (!selectedNode) return;
    const names = selectedNode.pathNodes.map((id) => nodes.find((node) => node.id === id)?.name ?? id);
    if (selectedNode.direction === "upstream") names.reverse();
    try {
      await navigator.clipboard.writeText(names.join(" → "));
      setToast("Path copied");
    } catch {
      setToast("Clipboard access is unavailable here");
    }
  };

  const renderedSelectedId = listedSelected?.id ?? selectedId;
  const listGroups = [
    { label: "Direct", description: "One relationship from the change", nodes: renderedNodes.filter((node) => node.distance === 1 && node.direction === "downstream") },
    { label: "Indirect", description: "Further along the dependency chain", nodes: renderedNodes.filter((node) => node.distance > 1 && node.direction === "downstream") },
    { label: "Upstream", description: "Callers and inputs into the change", nodes: renderedNodes.filter((node) => node.distance > 0 && node.direction === "upstream") },
  ];

  return <section className="ripples-page" aria-label="Ripples dependency impact">
    <div className="ripples-toolbar">
      <form className="ripple-search" role="search" onSubmit={(event) => { event.preventDefault(); if (draftQuery.trim()) search(draftQuery); }}>
        <span aria-hidden="true" className="ripple-search-icon">⌕</span>
        <input aria-label="Search a service, file, repo, or config key" placeholder="Search a service, file, repo, config key…" value={draftQuery} onChange={(event) => setDraftQuery(event.target.value)} />
        {draftQuery && <button type="button" aria-label="Clear search" onClick={() => { setDraftQuery(""); setActiveQuery(""); setOriginId(null); setSelectedId(null); setExpanded(false); }}>×</button>}
        <kbd>↵</kbd>
      </form>
      <div className="ripple-view-toggle" role="group" aria-label="View style">
        <button type="button" aria-pressed={view === "map"} className={view === "map" ? "is-active" : ""} onClick={() => setView("map")}>Map</button>
        <button type="button" aria-pressed={view === "list"} className={view === "list" ? "is-active" : ""} onClick={() => setView("list")}>List</button>
      </div>
      <div className="ripple-depth" role="group" aria-label="Dependency depth">
        <span>Depth</span>{DEPTHS.map((value) => <button type="button" key={value} aria-pressed={depth === value} className={depth === value ? "is-active" : ""} onClick={() => setDepth(value)}>{value}</button>)}
      </div>
      <div className="ripple-filter-anchor">
        <button type="button" className={`ripple-tool-button${filtersOpen || activeGroup ? " is-on" : ""}`} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}><span aria-hidden="true">☷</span>Filters{activeGroup && <i />}</button>
        {filtersOpen && <div className="ripple-filter-popover" role="dialog" aria-label="Filter dependency map">
          <div className="ripple-filter-head"><strong>Filter map</strong><button type="button" aria-label="Close filters" onClick={() => setFiltersOpen(false)}>×</button></div>
          <label>Type<select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as NodeType | "all")}><option value="all">All types</option>{Object.entries(TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Direction<select value={directionFilter} onChange={(event) => setDirectionFilter(event.target.value as "both" | Direction)}><option value="both">Both directions</option><option value="upstream">Upstream only</option><option value="downstream">Downstream only</option></select></label>
          <label className="ripple-check-row"><input type="checkbox" checked={confirmedOnly} onChange={(event) => setConfirmedOnly(event.target.checked)} /><span>Confirmed only</span></label>
          {activeGroup && <button type="button" className="ripple-reset-filter" onClick={() => { setTypeFilter("all"); setDirectionFilter("both"); setConfirmedOnly(false); }}>Reset filters</button>}
        </div>}
      </div>
      <span className="ripple-toolbar-divider" aria-hidden="true" />
      <button type="button" className="ripple-fit-button" onClick={fitMap}><span aria-hidden="true">⌗</span>Fit</button>
      <div className="ripple-zoom-control" aria-label={`Zoom ${Math.round(zoom * 100)} percent`}>
        <button type="button" aria-label="Zoom out" disabled={zoom <= .75} onClick={() => adjustZoom(zoom - .1)}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" disabled={zoom >= 2} onClick={() => adjustZoom(zoom + .1)}>＋</button>
      </div>
    </div>

    <div className={`ripples-canvas-area${originId ? " has-origin" : ""}`}>
      {originId && <div className="ripple-query-context"><span className="ripple-context-dot" /><strong>{nodes.find((node) => node.id === originId)?.name}</strong><span>·</span><span>{renderedNodes.length}{hiddenUpstream.length + hiddenDownstream.length ? ` +${hiddenUpstream.length + hiddenDownstream.length} collapsed` : ""} nodes</span></div>}
      <div className={`ripple-content${view === "list" ? " is-list-view" : ""}`}>
        {!activeQuery && <div className="ripple-empty-state">
          <div className="ripple-empty-art" aria-hidden="true"><span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" /><span className="art-node art-node-center" /><span className="art-node art-node-left" /><span className="art-node art-node-right" /><i className="art-link art-link-left" /><i className="art-link art-link-right" /></div>
          <p className="ripple-empty-kicker">IMPACT ANALYSIS</p><h1>See what a change touches.</h1><p>Start with a service, file, repository, or config key. Follow the shortest path to what depends on it.</p>
          <div className="ripple-samples" aria-label="Sample searches">{sampleQueries.map((sample) => <button type="button" key={sample.query} onClick={() => search(sample.query)}><span aria-hidden="true">⌕</span>{sample.label}<b>↗</b></button>)}</div>
        </div>}

        {emptyMatch && <div className="ripple-no-match"><div className="ripple-no-match-icon">⌕</div><h2>No match in this sample map</h2><p>Try one of these known services, files, repositories, or config keys.</p><div className="ripple-samples">{sampleQueries.map((sample) => <button type="button" key={sample.query} onClick={() => search(sample.query)}>{sample.label}<b>↗</b></button>)}</div></div>}

        {originId && view === "map" && <div ref={viewportRef} className="ripple-map-viewport" onPointerDown={startPan} onPointerMove={movePan} onPointerUp={stopPan} onPointerCancel={stopPan} onLostPointerCapture={stopPan}>
          <div className="ripple-canvas-grid" />
          {renderedNodes.length === 0 && <div className="ripple-filter-empty">No relationships match these filters.</div>}
          {!!renderedNodes.length && <div className="ripple-world" style={{ width: `${Math.max(world.width, 1)}px`, height: `${Math.max(world.height, 1)}px`, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
            <div className="ripple-world-inner" style={{ width: `${world.width}px`, height: `${world.height}px`, transform: `translate(${-world.left}px, ${-world.top}px)` }}>
              <div className="ripple-column-label" style={{ left: ORIGIN_X - 2 * COLUMN_GAP, top: 66 }}>UPSTREAM</div><div className="ripple-column-label ripple-label-origin" style={{ left: ORIGIN_X, top: 66 }}>CHANGE</div><div className="ripple-column-label" style={{ left: ORIGIN_X + COLUMN_GAP, top: 66 }}>DOWNSTREAM</div>
              <svg className="ripple-edge-layer" width={Math.max(world.width + Math.abs(world.left), 1)} height={Math.max(world.height + Math.abs(world.top), 1)} aria-label="Dependency relationships">
                <defs><marker id="ripple-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 8 4 L 0 8 z" /></marker><marker id="ripple-arrow-muted" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 8 4 L 0 8 z" /></marker></defs>
                {visibleEdges.map(({ edge, source, target }) => {
                  const isPath = pathEdgeIds.has(edge.id);
                  const isHovered = hoveredEdge === edge.id;
                  const dimmed = Boolean(selectedNode && !isPath && selectedNode.id !== source.id && selectedNode.id !== target.id);
                  const labelVisible = isPath || isHovered;
                  const labelWidth = Math.max(92, edge.label.length * 9 + 22);
                  const middleX = (source.x + CARD_W / 2 + target.x + CARD_W / 2) / 2;
                  const middleY = (source.y + CARD_H / 2 + target.y + CARD_H / 2) / 2;
                  return <g key={edge.id} className={`${edge.confidence === "inferred" ? "edge-inferred" : "edge-confirmed"}${isPath ? " edge-path" : ""}${dimmed ? " edge-dimmed" : ""}`}>
                    <path data-ripple-edge="true" d={getEdgePath(source, target)} markerEnd={`url(#${dimmed ? "ripple-arrow-muted" : "ripple-arrow"})`} onPointerEnter={() => setHoveredEdge(edge.id)} onPointerLeave={() => setHoveredEdge((value) => value === edge.id ? null : value)} aria-label={`${edge.relation}. ${edge.confidence}`} />
                    {labelVisible && <g className="ripple-edge-label" transform={`translate(${middleX - labelWidth / 2}, ${middleY - 15})`}><rect width={labelWidth} height="30" rx="15" /><text x={labelWidth / 2} y="20" textAnchor="middle">{edge.label}</text></g>}
                  </g>;
                })}
              </svg>
              {renderedNodes.map((node) => <RippleNodeCard key={node.id} node={node} selected={node.id === renderedSelectedId} dimmed={Boolean(selectedNode && !pathNodeIds.has(node.id))} onSelect={() => setSelectedId(node.id)} />)}
              {!!hiddenUpstream.length && <button type="button" className="ripple-more-node ripple-more-upstream" style={{ left: moreUpstreamX, top: moreUpstreamY }} onPointerDown={(event) => event.stopPropagation()} onClick={() => setExpanded(true)}><span>＋</span><strong>+{hiddenUpstream.length} more</strong><small>upstream dependencies</small></button>}
              {!!hiddenDownstream.length && <button type="button" className="ripple-more-node" style={{ left: moreX, top: moreY }} onPointerDown={(event) => event.stopPropagation()} onClick={() => setExpanded(true)}><span>＋</span><strong>+{hiddenDownstream.length} more</strong><small>downstream dependencies</small></button>}
            </div>
          </div>}
          <div className={`ripple-legend${legendOpen ? " is-open" : ""}`}>
            <button type="button" className="ripple-legend-toggle" aria-expanded={legendOpen} onClick={() => setLegendOpen((open) => !open)}><span className="ripple-legend-caret">{legendOpen ? "⌄" : "⌃"}</span>Relationship confidence</button>
            {legendOpen && <div className="ripple-legend-items"><span><i className="legend-solid" />Confirmed</span><span><i className="legend-dashed" />Inferred</span></div>}
          </div>
          <span className="ripple-map-hint">Drag to pan <kbd>Esc</kbd> clears selection</span>
          {selectedNode && <aside className="ripple-inspector" aria-label={`${selectedNode.name} details`}>
            <div className="ripple-inspector-head"><div><span className="ripple-inspector-eyebrow">{selectedNode.distance === 0 ? "CHANGE ORIGIN" : `${selectedNode.direction === "upstream" ? "UPSTREAM" : "DOWNSTREAM"} · ${selectedNode.distance === 1 ? "DIRECT" : `HOP ${selectedNode.distance}`}`}</span><h2>{selectedNode.name}</h2><span className="ripple-inspector-type">{TYPE_LABELS[selectedNode.type]} · {selectedNode.meta.split(" · ")[0]}</span></div><button type="button" aria-label="Close inspector" onClick={() => setSelectedId(null)}>×</button></div>
            <div className="ripple-inspector-body">
              <div className={`ripple-confidence-card ${selectedNode.confidence}`}><span className="ripple-confidence-mark">{selectedNode.confidence === "confirmed" ? "✓" : "~"}</span><div><strong>{selectedNode.confidence === "confirmed" ? "Confirmed" : "Inferred"}</strong><span>{selectedNode.distance === 0 ? "Search result" : selectedNode.parentEdge?.relation}</span></div></div>
              <section><span className="ripple-field-label">WHY IT APPEARS</span><p>{selectedNode.distance === 0 ? selectedNode.detail : selectedNode.parentEdge?.relation}</p></section>
              <section><span className="ripple-field-label">EVIDENCE</span><p>{selectedNode.source} · {selectedNode.confidence === "confirmed" ? "direct sample relationship" : "derived from the sample dependency chain"}</p><a href={SAMPLE_SOURCE_HREF}>Open seeded evidence <span aria-hidden="true">↗</span></a></section>
              <div className="ripple-inspector-stats"><span><small>Confidence</small><strong>{selectedNode.confidence === "confirmed" ? "Confirmed" : "Inferred"}</strong></span><span><small>Distance</small><strong>{selectedNode.distance === 0 ? "Origin" : `${selectedNode.distance} ${selectedNode.distance === 1 ? "hop" : "hops"}`}</strong></span></div>
              <div className="ripple-inspector-actions"><button type="button" className="ripple-focus-button" onClick={() => focusNode(selectedNode)}>◎ Focus here</button><button type="button" onClick={() => void handleCopy()}>Copy path</button><a href={SAMPLE_SOURCE_HREF}>Open in source <span aria-hidden="true">↗</span></a></div>
              <p className="ripple-inspector-note">Sample graph for the local demo. No live systems were queried.</p>
            </div>
          </aside>}
        </div>}

        {originId && view === "list" && <div className="ripple-list-view">
          <div className="ripple-list-origin"><span className="ripple-list-origin-mark">↗</span><div><span>CHANGE ORIGIN</span><strong>{nodes.find((node) => node.id === originId)?.name}</strong></div></div>
          {listGroups.map((group) => group.nodes.length > 0 && <section className="ripple-list-group" key={group.label}><header><div><h2>{group.label}</h2><p>{group.description}</p></div><span>{group.nodes.length}</span></header>
            {group.nodes.map((node) => <button type="button" key={node.id} className={`ripple-list-row${selectedId === node.id ? " is-selected" : ""}`} onClick={() => { setSelectedId(node.id); setView("map"); }}><span className="ripple-list-type">{TYPE_LABELS[node.type].slice(0, 1)}</span><span className="ripple-list-name"><strong>{node.name}</strong><small>{node.meta}</small></span><span className="ripple-list-reason">{node.parentEdge?.relation}</span><span className={`ripple-list-confidence ${node.confidence}`}>{node.confidence}</span><span className="ripple-list-arrow">↗</span></button>)}
          </section>)}
          {!!(hiddenUpstream.length + hiddenDownstream.length) && <button type="button" className="ripple-list-more" onClick={() => setExpanded(true)}>Show {hiddenUpstream.length + hiddenDownstream.length} more relationships <span>↓</span></button>}
          {!renderedNodes.some((node) => node.distance > 0) && <p className="ripple-list-empty">No relationships match these filters.</p>}
        </div>}
      </div>
    </div>
    {toast && <div className="ripple-toast" role="status">{toast}</div>}
  </section>;
}
