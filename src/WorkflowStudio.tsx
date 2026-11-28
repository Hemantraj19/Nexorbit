import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import "./workflow-studio.css";
import { AGENT_COLORS, type AgentProfile } from "./agentTypes";
import { ConnectorIcon } from "./ConnectorIcon";
import type { ConnectorPermission, ConnectorScope, WorkflowConnector } from "./connectorTypes";

export type WorkflowAgent = Pick<AgentProfile, "id" | "name" | "description" | "instructions"> & Partial<Pick<AgentProfile, "purpose" | "color" | "icon" | "status" | "connectors">>;
type Slot = { id: string; role: string; agentId: string | null; col: number; row: number; connectorId?: string; connectorName?: string; connectorPermission?: ConnectorPermission; connectorScopes?: ConnectorScope[] };
type Edge = { from: string; to: string };
type Loop = { enabled: boolean; maxRounds: number; fromSlotId: string | null; toSlotId: string | null };
type Workflow = { id: string; name: string; templateId: string; task: string; slots: Slot[]; edges: Edge[]; loop: Loop };
type Template = { id: string; name: string; description: string; roles: Array<{ id: string; role: string; col: number; row: number }>; edges: Edge[]; loop?: { from: string; to: string } };
type Status = "waiting" | "running" | "done" | "failed" | "would-run";
type SlotSide = "input" | "output";
type LinkMode = "connect" | "loop";
type PendingEndpoint = { slotId: string; side: SlotSide };
type DragState = { kind: "pan" | "slot"; pointerX: number; pointerY: number; panX?: number; panY?: number; slotId?: string; col?: number; row?: number; moved: boolean };

const STORE_KEY = "nexorbit-workflows-v1";
const TIP_KEY = "nexorbit-workflow-tip-dismissed";
const SLOT_WIDTH = 12;
const SLOT_HEIGHT = 4.25;
const GRID_X = 16.5;
const GRID_Y = 6;
const WORLD_PAD = 1.5;
const INTERNAL_NAMES = new Set(["orchestrator", "librarian", "fetcher", "gatekeeper", "investigator", "coder", "reviewer"]);
const templates: Template[] = [
  { id: "ralph-loop", name: "Ralph Loop", description: "A planning step, specialist work, and a bounded quality pass.", roles: [{ id: "plan", role: "Planner", col: 0, row: 0 }, { id: "work", role: "Specialist", col: 1, row: 0 }, { id: "check", role: "Quality check", col: 2, row: 0 }], edges: [{ from: "plan", to: "work" }, { from: "work", to: "check" }], loop: { from: "check", to: "work" } },
  { id: "review-loop", name: "Review Loop", description: "Prepare, check, and refine the result until it passes.", roles: [{ id: "prepare", role: "Planner", col: 0, row: 0 }, { id: "revise", role: "Specialist", col: 1, row: 0 }, { id: "check", role: "Quality check", col: 2, row: 0 }], edges: [{ from: "prepare", to: "revise" }, { from: "revise", to: "check" }], loop: { from: "check", to: "revise" } },
  { id: "gauntlet", name: "Gauntlet", description: "Move work through research, validation, and handoff.", roles: [{ id: "plan", role: "Planner", col: 0, row: 0 }, { id: "research", role: "Research", col: 1, row: 0 }, { id: "validate", role: "Validation", col: 2, row: 0 }, { id: "handoff", role: "Handoff", col: 3, row: 0 }], edges: [{ from: "plan", to: "research" }, { from: "research", to: "validate" }, { from: "validate", to: "handoff" }] },
  { id: "chain", name: "Chain", description: "A clear sequence from planning to final check.", roles: [{ id: "plan", role: "Planner", col: 0, row: 0 }, { id: "gather", role: "Research", col: 1, row: 0 }, { id: "build", role: "Specialist", col: 2, row: 0 }, { id: "check", role: "Quality check", col: 3, row: 0 }], edges: [{ from: "plan", to: "gather" }, { from: "gather", to: "build" }, { from: "build", to: "check" }] },
  { id: "fan-out", name: "Fan-out Graph", description: "Split work across three specialists, then combine the results.", roles: [{ id: "plan", role: "Planner", col: 0, row: 1 }, { id: "part-a", role: "Specialist", col: 1, row: 0 }, { id: "part-b", role: "Specialist", col: 1, row: 1 }, { id: "part-c", role: "Specialist", col: 1, row: 2 }, { id: "merge", role: "Merger", col: 2, row: 1 }], edges: [{ from: "plan", to: "part-a" }, { from: "plan", to: "part-b" }, { from: "plan", to: "part-c" }, { from: "part-a", to: "merge" }, { from: "part-b", to: "merge" }, { from: "part-c", to: "merge" }], loop: { from: "merge", to: "plan" } },
  { id: "review-panel", name: "Review Panel", description: "Gather independent reviews and consolidate them.", roles: [{ id: "plan", role: "Planner", col: 0, row: 0 }, { id: "review-a", role: "Perspective", col: 1, row: 0 }, { id: "review-b", role: "Perspective", col: 1, row: 1 }, { id: "merge", role: "Merger", col: 2, row: 0 }], edges: [{ from: "plan", to: "review-a" }, { from: "plan", to: "review-b" }, { from: "review-a", to: "merge" }, { from: "review-b", to: "merge" }] },
  { id: "debate", name: "Debate", description: "Compare two approaches and consolidate a decision.", roles: [{ id: "approach-a", role: "Approach A", col: 0, row: 0 }, { id: "approach-b", role: "Approach B", col: 0, row: 1 }, { id: "compare", role: "Comparison", col: 1, row: 0 }, { id: "decide", role: "Decision", col: 2, row: 0 }], edges: [{ from: "approach-a", to: "compare" }, { from: "approach-b", to: "compare" }, { from: "compare", to: "decide" }] },
  { id: "custom", name: "Custom graph", description: "Choose a template above, or add slots to start from scratch.", roles: [], edges: [] },
];

function id(prefix: string) { return prefix + "-" + Math.random().toString(36).slice(2, 9); }
function freshWorkflow(name = "Untitled workflow"): Workflow { return { id: id("workflow"), name, templateId: "custom", task: "", slots: [], edges: [], loop: { enabled: false, maxRounds: 4, fromSlotId: null, toSlotId: null } }; }
function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function fromTemplate(template: Template): Workflow {
  const slotMap = new Map(template.roles.map((item) => [item.id, id("slot")]));
  const slots = template.roles.map((item) => ({ id: slotMap.get(item.id)!, role: item.role, agentId: null, col: item.col, row: item.row }));
  return {
    id: id("workflow"), name: template.name, templateId: template.id, task: "", slots,
    edges: template.edges.map((edge) => ({ from: slotMap.get(edge.from)!, to: slotMap.get(edge.to)! })),
    loop: { enabled: Boolean(template.loop), maxRounds: 4, fromSlotId: template.loop ? slotMap.get(template.loop.from)! : null, toSlotId: template.loop ? slotMap.get(template.loop.to)! : null },
  };
}
function safeRole(title: string, index: number) {
  return INTERNAL_NAMES.has(title.trim().toLowerCase()) ? "Step " + (index + 1) : title || "Step " + (index + 1);
}
function normalizeWorkflow(value: unknown): Workflow | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || typeof raw.name !== "string") return null;
  if (Array.isArray(raw.slots)) {
    const slots = raw.slots.filter((slot): slot is Slot => Boolean(slot && typeof slot === "object" && typeof (slot as Slot).id === "string" && typeof (slot as Slot).role === "string"))
      .map((slot) => ({ id: slot.id, role: safeRole(slot.role, 0), agentId: typeof slot.agentId === "string" ? slot.agentId : null, col: Number.isFinite(slot.col) ? Math.max(0, Math.floor(slot.col)) : 0, row: Number.isFinite(slot.row) ? Math.max(0, Math.floor(slot.row)) : 0, ...(typeof slot.connectorId === "string" ? { connectorId: slot.connectorId } : {}), ...(typeof slot.connectorName === "string" ? { connectorName: slot.connectorName } : {}), ...(slot.connectorPermission === "read" || slot.connectorPermission === "write" ? { connectorPermission: slot.connectorPermission } : {}), ...(Array.isArray(slot.connectorScopes) ? { connectorScopes: slot.connectorScopes.filter((scope): scope is ConnectorScope => typeof scope === "object" && scope !== null && typeof scope.name === "string" && typeof scope.meaning === "string" && (scope.permission === "read" || scope.permission === "write")) } : {}) }));
    const ids = new Set(slots.map((slot) => slot.id));
    const edges = Array.isArray(raw.edges) ? raw.edges.map((edge) => {
      const candidate = edge as Record<string, unknown>;
      return { from: typeof candidate.from === "string" ? candidate.from : typeof candidate.source === "string" ? candidate.source : "", to: typeof candidate.to === "string" ? candidate.to : typeof candidate.target === "string" ? candidate.target : "" };
    }).filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to) : [];
    const rawLoop = raw.loop && typeof raw.loop === "object" ? raw.loop as Record<string, unknown> : {};
    const maxRounds = Number(rawLoop.maxRounds ?? raw.maxRounds ?? 4);
    const fromSlotId = typeof rawLoop.fromSlotId === "string" && ids.has(rawLoop.fromSlotId) ? rawLoop.fromSlotId : null;
    const toSlotId = typeof rawLoop.toSlotId === "string" && ids.has(rawLoop.toSlotId) ? rawLoop.toSlotId : null;
    return { id: raw.id, name: raw.name, templateId: typeof raw.templateId === "string" ? (raw.templateId === "blank" ? "custom" : raw.templateId) : "custom", task: typeof raw.task === "string" ? raw.task : typeof raw.instruction === "string" ? raw.instruction : "", slots, edges, loop: { enabled: Boolean(rawLoop.enabled ?? raw.loopEnabled), maxRounds: Math.max(1, Math.min(10, Number.isInteger(maxRounds) ? maxRounds : 4)), fromSlotId, toSlotId } };
  }
  if (!Array.isArray(raw.nodes)) return null;
  const nodes = raw.nodes as Array<Record<string, unknown>>;
  const eligible = nodes.filter((node) => !["condition", "merge", "approval"].includes(String(node.kind)));
  const slots = eligible.map((node, index) => ({ id: String(node.id ?? id("slot")), role: safeRole(String(node.title ?? ""), index), agentId: typeof node.agentId === "string" ? node.agentId : null, col: Math.max(0, Math.round(Number(node.x ?? index * 264) / 264)), row: Math.max(0, Math.round(Number(node.y ?? 0) / 96)) }));
  const validIds = new Set(slots.map((slot) => slot.id));
  const edges = Array.isArray(raw.edges) ? (raw.edges as Array<Record<string, unknown>>).map((edge) => ({ from: String(edge.source ?? edge.from ?? ""), to: String(edge.target ?? edge.to ?? "") })).filter((edge) => validIds.has(edge.from) && validIds.has(edge.to) && edge.from !== edge.to) : [];
  const legacyLoop = eligible.find((node) => node.kind === "loop");
  const first = slots[0];
  return { id: raw.id, name: raw.name, templateId: typeof raw.templateId === "string" && raw.templateId !== "blank" ? raw.templateId : "custom", task: typeof raw.instruction === "string" ? raw.instruction : "", slots, edges, loop: { enabled: Boolean(raw.loopEnabled || legacyLoop), maxRounds: Math.max(1, Math.min(10, Number.isInteger(raw.maxRounds) ? Number(raw.maxRounds) : 4)), fromSlotId: legacyLoop ? String(legacyLoop.id) : null, toSlotId: legacyLoop && first ? first.id : null } };
}
function readWorkflows(): Workflow[] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? "null") as unknown;
    if (Array.isArray(stored)) return stored.map(normalizeWorkflow).filter((item): item is Workflow => item !== null);
  } catch { /* Keep the workspace available when the local store is unreadable. */ }
  return [];
}
function handleFor(agent: WorkflowAgent) { return "@" + agent.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""); }
function rootRem() { return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16; }
function slotLeft(slot: Slot) { return slot.col * GRID_X; }
function slotTop(slot: Slot) { return slot.row * GRID_Y; }
function worldSize(workflow: Workflow) {
  if (!workflow.slots.length) return { width: 36, height: 18, laneY: 0, contentWidth: 0, contentHeight: 0, minX: 0, minY: 0, offsetX: WORLD_PAD, offsetY: WORLD_PAD };
  let minX = Math.min(...workflow.slots.map(slotLeft));
  const minY = Math.min(...workflow.slots.map(slotTop));
  let right = Math.max(...workflow.slots.map((slot) => slotLeft(slot) + SLOT_WIDTH));
  let bottom = Math.max(...workflow.slots.map((slot) => slotTop(slot) + SLOT_HEIGHT));
  const loopFrom = workflow.slots.find((slot) => slot.id === workflow.loop.fromSlotId);
  const loopTo = workflow.slots.find((slot) => slot.id === workflow.loop.toSlotId);
  if (workflow.loop.enabled && loopFrom && loopTo && loopFrom.id === loopTo.id) {
    minX = Math.min(minX, slotLeft(loopFrom) - 1.75);
    right = Math.max(right, slotLeft(loopFrom) + SLOT_WIDTH + 1.75);
    bottom = Math.max(bottom, slotTop(loopFrom) + SLOT_HEIGHT + 1.75);
  }
  const laneY = bottom + 2.25;
  const contentBottom = workflow.loop.enabled ? laneY + 1.25 : bottom;
  const contentWidth = right - minX;
  const contentHeight = contentBottom - minY;
  return { width: contentWidth + WORLD_PAD * 2, height: contentHeight + WORLD_PAD * 2, laneY, contentWidth, contentHeight, minX, minY, offsetX: WORLD_PAD - minX, offsetY: WORLD_PAD - minY };
}
function slotCycle(workflow: Workflow, from: string, to: string) {
  const edges = workflow.edges;
  const seen = new Set<string>();
  const visit = (current: string): boolean => {
    if (current === from) return true;
    if (seen.has(current)) return false;
    seen.add(current);
    return edges.filter((edge) => edge.from === current).some((edge) => visit(edge.to));
  };
  return visit(to);
}
function orderSlots(workflow: Workflow) {
  const incoming = new Map(workflow.slots.map((slot) => [slot.id, 0]));
  workflow.edges.forEach((edge) => incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1));
  const ready = workflow.slots.filter((slot) => incoming.get(slot.id) === 0).sort((a, b) => a.col - b.col || a.row - b.row);
  const result: Slot[] = [];
  while (ready.length) {
    const current = ready.shift()!;
    result.push(current);
    workflow.edges.filter((edge) => edge.from === current.id).forEach((edge) => {
      const count = (incoming.get(edge.to) ?? 1) - 1;
      incoming.set(edge.to, count);
      if (count === 0) {
        const next = workflow.slots.find((slot) => slot.id === edge.to);
        if (next) ready.push(next);
      }
    });
  }
  workflow.slots.filter((slot) => !result.some((item) => item.id === slot.id)).sort((a, b) => a.col - b.col || a.row - b.row).forEach((slot) => result.push(slot));
  return result;
}
function previewPath(source: Slot, target: Slot, offsetX: number, offsetY: number) {
  const x1 = slotLeft(source) + offsetX + SLOT_WIDTH;
  const y1 = slotTop(source) + offsetY + SLOT_HEIGHT / 2;
  const x2 = slotLeft(target) + offsetX;
  const y2 = slotTop(target) + offsetY + SLOT_HEIGHT / 2;
  const reach = Math.max(2.5, Math.abs(x2 - x1) / 2);
  return "M " + x1 + " " + y1 + " C " + (x1 + reach) + " " + y1 + ", " + (x2 - reach) + " " + y2 + ", " + x2 + " " + y2;
}
function loopPath(source: Slot, target: Slot, laneY: number, offsetX: number, offsetY: number) {
  const sx = slotLeft(source) + offsetX + SLOT_WIDTH;
  const sy = slotTop(source) + offsetY + SLOT_HEIGHT / 2;
  const tx = slotLeft(target) + offsetX;
  const ty = slotTop(target) + offsetY + SLOT_HEIGHT / 2;
  const radius = .875;
  if (source.id === target.id) {
    const outerX = sx + 1.75;
    const lowerY = slotTop(source) + offsetY + SLOT_HEIGHT + 1.75;
    const leftX = slotLeft(source) + offsetX - 1.75;
    return "M " + sx + " " + sy + " H " + outerX + " V " + lowerY + " H " + leftX + " V " + ty + " H " + tx;
  }
  const direction = tx >= sx ? 1 : -1;
  const startX = sx + direction * radius;
  const endX = tx - direction * radius;
  const localLaneY = laneY + offsetY;
  return "M " + sx + " " + sy + " C " + startX + " " + sy + ", " + startX + " " + localLaneY + ", " + startX + " " + localLaneY + " H " + endX + " C " + endX + " " + localLaneY + ", " + tx + " " + ty + ", " + tx + " " + ty;
}
function avatarText(name: string) { return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join(""); }
function ready(agent: WorkflowAgent) { return (agent.status ?? "ready") === "ready"; }
function agentTint(agent: WorkflowAgent) { return agent.color && agent.color in AGENT_COLORS ? AGENT_COLORS[agent.color as keyof typeof AGENT_COLORS] : "hsl(" + (agent.id.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360) + " 24% 38%)"; }
function agentGlyph(agent: WorkflowAgent) { return agent.icon || avatarText(agent.name); }

export default function WorkflowStudio({ customAgents, connectors, theme, onToggleTheme }: { customAgents: WorkflowAgent[]; connectors: WorkflowConnector[]; theme: "light" | "dark"; onToggleTheme: () => void }) {
  const boot = useMemo(() => { const saved = readWorkflows(); return { saved, current: saved[0] ?? freshWorkflow() }; }, []);
  const [savedWorkflows, setSavedWorkflows] = useState(boot.saved);
  const [workflow, setWorkflow] = useState(boot.current);
  const [savedSignature, setSavedSignature] = useState(boot.saved.length ? JSON.stringify(boot.current) : "");
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null);
  const [linkMode, setLinkMode] = useState<LinkMode | null>(null);
  const [pendingEndpoint, setPendingEndpoint] = useState<PendingEndpoint | null>(null);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [runPhase, setRunPhase] = useState<"idle" | "running" | "done">("idle");
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [filter, setFilter] = useState("");
  const [pickerSlotId, setPickerSlotId] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const [writeConfirmSlotId, setWriteConfirmSlotId] = useState<string | null>(null);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo: boolean } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
  const [openList, setOpenList] = useState(false);
  const [replaceTemplate, setReplaceTemplate] = useState<Template | null>(null);
  const [showTip, setShowTip] = useState(() => { try { return !window.localStorage.getItem(TIP_KEY); } catch { return true; } });
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const workflowRef = useRef(workflow);
  const historyRef = useRef<{ past: Workflow[]; future: Workflow[] }>({ past: [], future: [] });
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const runRef = useRef(0);
  const dirty = JSON.stringify(workflow) !== savedSignature;
  const filteredAgents = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return customAgents.filter((agent) => !INTERNAL_NAMES.has(agent.name.trim().toLowerCase()) && agent.status !== "archived" && (!query || (agent.name + " " + agent.description).toLowerCase().includes(query)));
  }, [customAgents, filter]);
  const pickerAgents = useMemo(() => {
    const query = pickerSearch.trim().toLowerCase();
    return customAgents.filter((agent) => !INTERNAL_NAMES.has(agent.name.trim().toLowerCase()) && ready(agent) && (!query || (agent.name + " " + agent.description).toLowerCase().includes(query)));
  }, [customAgents, pickerSearch]);
  const emptyCount = workflow.slots.filter((slot) => slot.connectorId ? !connectors.some((connector) => connector.id === slot.connectorId) : !slot.agentId || !customAgents.some((agent) => agent.id === slot.agentId && ready(agent) && !INTERNAL_NAMES.has(agent.name.trim().toLowerCase()))).length;
  const blockedReason = emptyCount ? "Fill " + emptyCount + " empty " + (emptyCount === 1 ? "slot" : "slots") : !workflow.task.trim() ? "Write a task" : "";
  const canRun = !blockedReason && runPhase !== "running";
  const currentTemplate = templates.find((item) => item.id === workflow.templateId);
  const dimensions = worldSize(workflow);
  const currentLoopSource = workflow.slots.find((slot) => slot.id === workflow.loop.fromSlotId);
  const currentLoopTarget = workflow.slots.find((slot) => slot.id === workflow.loop.toSlotId);
  const selectedConnectorSlot = workflow.slots.find((slot) => slot.id === selectedSlotId && slot.connectorId);
  const selectedConnectorDefinition = selectedConnectorSlot ? connectors.find((connector) => connector.id === selectedConnectorSlot.connectorId) : undefined;
  const selectedConnectorScopes = (selectedConnectorDefinition?.scopes ?? selectedConnectorSlot?.connectorScopes ?? []).filter((scope) => scope.permission === (selectedConnectorSlot?.connectorPermission ?? "read"));

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const dimensionsKey = JSON.stringify({ slots: workflow.slots.map((slot) => [slot.id, slot.col, slot.row]), loop: workflow.loop.enabled });
    const canvas = canvasRef.current;
    if (!canvas) return;
    const fit = () => {
      if (dragRef.current?.kind === "slot") return;
      const rect = canvas.getBoundingClientRect();
      const rem = rootRem();
      const box = worldSize(workflow);
      if (!workflow.slots.length) { setZoom(1); setPan({ x: 0, y: 0 }); return; }
      const availableWidth = rect.width / rem - WORLD_PAD * 2;
      const availableHeight = rect.height / rem - WORLD_PAD * 2;
      const scale = Math.max(.75, Math.min(1, availableWidth / box.contentWidth, availableHeight / box.contentHeight));
      setZoom(scale);
      setPan({ x: (rect.width / rem - box.width * scale) / 2, y: (rect.height / rem - box.height * scale) / 2 });
    };
    const frame = window.requestAnimationFrame(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    return () => { window.cancelAnimationFrame(frame); observer.disconnect(); void dimensionsKey; };
  }, [workflow.templateId, workflow.slots.length, JSON.stringify(workflow.slots.map((slot) => [slot.id, slot.col, slot.row])), workflow.loop.enabled]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setLinkMode(null); setPendingEndpoint(null); setPickerSlotId(null); setReplaceTemplate(null); setMenuOpen(false); setCanvasMenuOpen(false); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedEdge !== null && !((event.target as HTMLElement).matches("input,textarea"))) {
        event.preventDefault();
        commit({ ...workflowRef.current, edges: workflowRef.current.edges.filter((_, index) => index !== selectedEdge) });
        setSelectedEdge(null);
      } else if ((event.key === "Delete" || event.key === "Backspace") && selectedSlotId && !((event.target as HTMLElement).matches("input,textarea"))) {
        event.preventDefault(); removeSlot(selectedSlotId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const commit = useCallback((next: Workflow, remember = true) => {
    const previous = workflowRef.current;
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    if (remember) historyRef.current = { past: [...historyRef.current.past, copy(previous)].slice(-50), future: [] };
    workflowRef.current = next;
    setWorkflow(next);
    runRef.current += 1;
    setRunPhase("idle");
    setStatuses({});
  }, []);
  const undo = () => {
    const previous = historyRef.current.past.at(-1);
    if (!previous) return;
    historyRef.current = { past: historyRef.current.past.slice(0, -1), future: [copy(workflowRef.current), ...historyRef.current.future].slice(0, 50) };
    workflowRef.current = previous;
    setWorkflow(previous);
    setSelectedSlotId(null);
    setSelectedEdge(null);
    setRunPhase("idle");
    setStatuses({});
  };
  const redo = () => {
    const next = historyRef.current.future[0];
    if (!next) return;
    historyRef.current = { past: [...historyRef.current.past, copy(workflowRef.current)].slice(-50), future: historyRef.current.future.slice(1) };
    workflowRef.current = next;
    setWorkflow(next);
    setSelectedSlotId(null);
    setSelectedEdge(null);
    setRunPhase("idle");
    setStatuses({});
  };
  const fit = (value: Workflow = workflowRef.current) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const rem = rootRem();
    const box = worldSize(value);
    if (!value.slots.length) { setZoom(1); setPan({ x: 0, y: 0 }); return; }
    const scale = Math.max(.75, Math.min(1, (rect.width / rem - WORLD_PAD * 2) / box.contentWidth, (rect.height / rem - WORLD_PAD * 2) / box.contentHeight));
    const nextPan = { x: (rect.width / rem - box.width * scale) / 2, y: (rect.height / rem - box.height * scale) / 2 };
    setZoom(scale);
    setPan(nextPan);
  };
  const save = () => {
    const saved = { ...workflowRef.current, name: workflowRef.current.name.trim() || "Untitled workflow" };
    const nextList = savedWorkflows.some((item) => item.id === saved.id) ? savedWorkflows.map((item) => item.id === saved.id ? saved : item) : [saved, ...savedWorkflows];
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(nextList)); } catch { /* The current workflow remains editable if storage is unavailable. */ }
    setSavedWorkflows(nextList);
    workflowRef.current = saved;
    setWorkflow(saved);
    setSavedSignature(JSON.stringify(saved));
    setToast({ text: "Saved", undo: false });
  };
  const chooseTemplate = (template: Template) => {
    if (workflowRef.current.slots.some((slot) => slot.agentId)) { setReplaceTemplate(template); return; }
    replaceWithTemplate(template);
  };
  const replaceWithTemplate = (template: Template) => {
    const next = fromTemplate(template);
    commit(next);
    setSavedSignature("");
    setSelectedSlotId(null);
    setSelectedEdge(null);
    setPickerSlotId(null);
    setLinkMode(null);
    setPendingEndpoint(null);
    setReplaceTemplate(null);
    setMenuOpen(false);
    setOpenList(false);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => fit(next)));
  };
  const createNew = () => {
    const next = freshWorkflow();
    commit(next);
    setSavedSignature("");
    setMenuOpen(false);
    setOpenList(false);
    setSelectedSlotId(null);
    setSelectedEdge(null);
    setLinkMode(null);
    setPendingEndpoint(null);
  };
  const duplicate = () => {
    const next = copy(workflowRef.current);
    next.id = id("workflow");
    next.name += " copy";
    commit(next);
    setSavedSignature("");
    setMenuOpen(false);
  };
  const openWorkflow = (item: Workflow) => {
    commit(copy(item));
    setSavedSignature(JSON.stringify(item));
    setMenuOpen(false);
    setOpenList(false);
    setSelectedSlotId(null);
    setSelectedEdge(null);
    setLinkMode(null);
    setPendingEndpoint(null);
  };
  const removeWorkflow = () => {
    const next = savedWorkflows.filter((item) => item.id !== workflowRef.current.id);
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* Keep this session usable. */ }
    setSavedWorkflows(next);
    createNew();
  };
  const addSlot = () => {
    const current = workflowRef.current;
    const selected = current.slots.find((slot) => slot.id === selectedSlotId);
    const row = selected?.row ?? 0;
    const startCol = selected ? selected.col + 1 : current.slots.length ? Math.max(...current.slots.map((slot) => slot.col)) + 1 : 0;
    let col = startCol;
    while (current.slots.some((slot) => slot.col === col && slot.row === row)) col += 1;
    const added: Slot = { id: id("slot"), role: "Step " + (current.slots.length + 1), agentId: null, col, row };
    commit({ ...current, slots: [...current.slots, added] });
    setSelectedSlotId(added.id);
  };
  const addConnectorAction = (connector: WorkflowConnector) => {
    const current = workflowRef.current;
    const col = current.slots.length ? Math.max(...current.slots.map((slot) => slot.col)) + 1 : 0;
    const added: Slot = { id: id("slot"), role: `${connector.name} action`, agentId: null, connectorId: connector.id, connectorName: connector.name, connectorPermission: "read", connectorScopes: connector.scopes, col, row: 0 };
    commit({ ...current, slots: [...current.slots, added] });
    setSelectedSlotId(added.id);
    setSelectedEdge(null);
    setPickerSlotId(null);
    setWriteConfirmSlotId(null);
  };
  const setConnectorPermission = (slotId: string, permission: ConnectorPermission) => {
    const current = workflowRef.current;
    const slot = current.slots.find((item) => item.id === slotId);
    if (!slot?.connectorId) return;
    const definition = connectors.find((item) => item.id === slot.connectorId);
    if (permission === "write" && definition?.permission !== "write") return;
    commit({ ...current, slots: current.slots.map((item) => item.id === slotId ? { ...item, connectorPermission: permission } : item) });
    setWriteConfirmSlotId(null);
  };
  const removeSlot = (slotId: string) => {
    const current = workflowRef.current;
    commit({ ...current, slots: current.slots.filter((slot) => slot.id !== slotId), edges: current.edges.filter((edge) => edge.from !== slotId && edge.to !== slotId), loop: { ...current.loop, fromSlotId: current.loop.fromSlotId === slotId ? null : current.loop.fromSlotId, toSlotId: current.loop.toSlotId === slotId ? null : current.loop.toSlotId } });
    setSelectedSlotId(null);
    setPickerSlotId(null);
  };
  const chooseAgent = (slotId: string, agentId: string | null) => {
    const current = workflowRef.current;
    commit({ ...current, slots: current.slots.map((slot) => slot.id === slotId ? { ...slot, agentId, connectorId: undefined, connectorName: undefined, connectorPermission: undefined, connectorScopes: undefined } : slot) });
    setPickerSlotId(null);
    setPickerSearch("");
  };
  const fillFirst = (agent: WorkflowAgent) => {
    if (!ready(agent)) return;
    const first = workflowRef.current.slots.find((slot) => !slot.agentId && !slot.connectorId);
    if (first) chooseAgent(first.id, agent.id);
  };
  const onAgentDrag = (event: DragEvent<HTMLElement>, agentId: string) => { event.dataTransfer.setData("text/plain", agentId); event.dataTransfer.effectAllowed = "copy"; };
  const onSlotDrop = (event: DragEvent<HTMLElement>, slotId: string) => { event.preventDefault(); if (workflowRef.current.slots.some((slot) => slot.id === slotId && slot.connectorId)) return; const agentId = event.dataTransfer.getData("text/plain"); if (agentId && customAgents.some((agent) => agent.id === agentId && ready(agent))) chooseAgent(slotId, agentId); };
  const autoFill = () => {
    const agents = customAgents.filter((agent) => ready(agent) && !INTERNAL_NAMES.has(agent.name.trim().toLowerCase()));
    if (!agents.length) return;
    const current = workflowRef.current;
    let cursor = 0;
    const used = new Set(current.slots.flatMap((slot) => slot.agentId ? [slot.agentId] : []));
    let filled = 0;
    const slots = current.slots.map((slot) => {
      if (slot.connectorId || slot.agentId && agents.some((candidate) => candidate.id === slot.agentId)) return slot;
      const words = slot.role.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);
      let agent = agents.find((candidate) => words.some((word) => (candidate.name + " " + candidate.description).toLowerCase().includes(word)));
      if (!agent) agent = agents.find((candidate) => !used.has(candidate.id));
      if (!agent) { agent = agents[cursor % agents.length]; cursor += 1; }
      used.add(agent.id);
      filled += 1;
      return { ...slot, agentId: agent.id };
    });
    if (!filled) return;
    commit({ ...current, slots });
    setToast({ text: "Filled " + filled + " slots · ", undo: true });
  };
  const clearSlots = () => {
    const current = workflowRef.current;
    const filled = current.slots.some((slot) => slot.connectorId || slot.agentId && customAgents.some((agent) => agent.id === slot.agentId && !INTERNAL_NAMES.has(agent.name.trim().toLowerCase())));
    if (!filled) return;
    commit({ ...current, slots: current.slots.map((slot) => ({ ...slot, agentId: null, connectorId: undefined, connectorName: undefined, connectorPermission: undefined, connectorScopes: undefined })) });
    setToast({ text: "Slots cleared · ", undo: true });
    setMenuOpen(false);
    setCanvasMenuOpen(false);
  };
  const chooseEndpoint = (slotId: string, side: SlotSide) => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    const mode = linkMode ?? (workflowRef.current.loop.enabled ? "loop" : "connect");
    if (!linkMode) setLinkMode(mode);
    const first = pendingEndpoint;
    if (!first) { setPendingEndpoint({ slotId, side }); setSelectedSlotId(slotId); return; }
    if (first.side === side) {
      setPendingEndpoint(null);
      setToast({ text: "Choose one output end and one input end.", undo: false });
      return;
    }
    if (first.slotId === slotId && mode === "connect") {
      setPendingEndpoint(null);
      setToast({ text: "A connection needs two different slots.", undo: false });
      return;
    }
    const sourceId = first.side === "output" ? first.slotId : slotId;
    const targetId = first.side === "input" ? first.slotId : slotId;
    const current = workflowRef.current;
    if (mode === "loop") {
      commit({ ...current, loop: { ...current.loop, enabled: true, fromSlotId: sourceId, toSlotId: targetId } });
    } else if (slotCycle(current, sourceId, targetId)) {
      setPendingEndpoint(null);
      setToast({ text: "That connection would create a cycle. Use Loop for a feedback path.", undo: false });
      return;
    } else if (current.edges.some((edge) => edge.from === sourceId && edge.to === targetId)) {
      setPendingEndpoint(null);
      setToast({ text: "Those slots are already connected.", undo: false });
      return;
    } else {
      commit({ ...current, edges: [...current.edges, { from: sourceId, to: targetId }] });
    }
    setPendingEndpoint(null);
    setLinkMode(null);
  };
  const clickSlot = (slotId: string) => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (linkMode) {
      chooseEndpoint(slotId, pendingEndpoint?.side === "output" ? "input" : "output");
      return;
    }
    const clickedSlot = workflowRef.current.slots.find((slot) => slot.id === slotId);
    setSelectedSlotId(slotId);
    setSelectedEdge(null);
    if (clickedSlot?.connectorId) {
      setPickerSlotId(null);
      setPickerSearch("");
      return;
    }
    setPickerSlotId(slotId);
    setPickerSearch("");
  };
  const startSlotDrag = (event: ReactPointerEvent<HTMLElement>, slot: Slot) => {
    if ((event.target as HTMLElement).closest("button,input")) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer capture is optional. */ }
    const rem = rootRem();
    dragRef.current = { kind: "slot", pointerX: event.clientX / rem, pointerY: event.clientY / rem, slotId: slot.id, col: slot.col, row: slot.row, moved: false };
    setSelectedSlotId(slot.id);
  };
  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button,input,textarea,.workflow-slot-card,.workflow-edge-hit,.workflow-edge-visible,.workflow-loop-path,.workflow-loop-pill,.workflow-picker")) return;
    const rem = rootRem();
    dragRef.current = { kind: "pan", pointerX: event.clientX / rem, pointerY: event.clientY / rem, panX: pan.x, panY: pan.y, moved: false };
  };
  const worldPoint = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const rem = rootRem();
    return { x: ((clientX - rect.left) / rem - pan.x) / zoom, y: ((clientY - rect.top) / rem - pan.y) / zoom };
  };
  const onCanvasMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = worldPoint(event.clientX, event.clientY);
    setCursorWorld(point);
    const drag = dragRef.current;
    if (!drag) return;
    const rem = rootRem();
    const dx = event.clientX / rem - drag.pointerX;
    const dy = event.clientY / rem - drag.pointerY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > .35) { drag.moved = true; if (drag.kind === "slot") historyRef.current = { past: [...historyRef.current.past, copy(workflowRef.current)].slice(-50), future: [] }; }
    if (drag.kind === "pan") setPan({ x: (drag.panX ?? 0) + dx, y: (drag.panY ?? 0) + dy });
    else if (drag.moved && drag.slotId) {
      const current = workflowRef.current;
      const left = (drag.col ?? 0) * GRID_X + dx / zoom;
      const top = (drag.row ?? 0) * GRID_Y + dy / zoom;
      const col = left / GRID_X;
      const row = top / GRID_Y;
      const next = { ...current, slots: current.slots.map((slot) => slot.id === drag.slotId ? { ...slot, col, row } : slot) };
      const previousBounds = worldSize(current);
      const nextBounds = worldSize(next);
      if (previousBounds.offsetX !== nextBounds.offsetX || previousBounds.offsetY !== nextBounds.offsetY) {
        setPan((value) => ({ x: value.x - zoom * (nextBounds.offsetX - previousBounds.offsetX), y: value.y - zoom * (nextBounds.offsetY - previousBounds.offsetY) }));
      }
      commit(next, false);
    }
  };
  const endDrag = () => { if (dragRef.current?.kind === "slot" && dragRef.current.moved) suppressClick.current = true; dragRef.current = null; };
  const toggleLoop = (enabled: boolean) => {
    const current = workflowRef.current;
    const hasEndpoints = Boolean(current.loop.fromSlotId && current.loop.toSlotId);
    commit({ ...current, loop: { ...current.loop, enabled } });
    setLinkMode(enabled && !hasEndpoints ? "loop" : null);
    setPendingEndpoint(null);
  };
  const runPreview = async () => {
    if (!canRun) return;
    setDrawerOpen(true);
    const run = ++runRef.current;
    const order = orderSlots(workflowRef.current);
    setRunPhase("running");
    setStatuses(Object.fromEntries(order.map((slot) => [slot.id, "waiting" as Status])));
    for (const slot of order) {
      if (runRef.current !== run) return;
      if (slot.connectorId) {
        const available = connectors.some((connector) => connector.id === slot.connectorId);
        setStatuses((current) => ({ ...current, [slot.id]: available ? "would-run" : "failed" }));
        continue;
      }
      setStatuses((current) => ({ ...current, [slot.id]: "running" }));
      await new Promise((resolve) => window.setTimeout(resolve, 380));
      if (runRef.current !== run) return;
      setStatuses((current) => ({ ...current, [slot.id]: "done" }));
    }
    if (runRef.current === run) setRunPhase("done");
  };
  const dismissTip = () => { setShowTip(false); try { window.localStorage.setItem(TIP_KEY, "1"); } catch { /* Dismiss for this visit. */ } };
  const pickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-picker-option]"));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? Math.min(items.length - 1, current + 1) : Math.max(0, current - 1);
    items[next]?.focus();
  };

  return (
    <section ref={rootRef} className="workflow-studio" aria-label="Workflow Studio">
      <header className="workflow-topbar" data-testid="topbar">
        <div className="workflow-name-wrap"><span className="workflow-crumb">Workflows</span><span className="workflow-crumb-sep">›</span><input ref={nameRef} aria-label="Workflow name" value={workflow.name} maxLength={72} onChange={(event) => commit({ ...workflowRef.current, name: event.target.value }, false)} /><button type="button" className="workflow-name-edit" title="Rename workflow" aria-label="Rename workflow" onClick={() => { nameRef.current?.focus(); nameRef.current?.select(); }}>✎</button><span className={"workflow-dirty-dot" + (dirty ? " is-dirty" : "")} title={dirty ? "Unsaved changes" : "Saved"} aria-label={dirty ? "Unsaved changes" : "Saved"} /></div>
        <div className="workflow-top-actions">
          <button type="button" className="studio-button studio-save" onClick={save} disabled={!dirty || !workflow.name.trim()}>Save</button>
          <div className="workflow-menu-anchor"><button type="button" className="studio-icon-button" aria-label="Workflow menu" aria-expanded={menuOpen} onClick={() => { setCanvasMenuOpen(false); setMenuOpen((open) => !open); setOpenList(false); }}>⋯</button>
            {menuOpen && <div className="workflow-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => setOpenList((open) => !open)}>Open <span>›</span></button>
              {openList && <div className="workflow-open-list">{savedWorkflows.length ? savedWorkflows.map((item) => <button type="button" key={item.id} onClick={() => openWorkflow(item)}>{item.name}</button>) : <span>No saved workflows</span>}</div>}
              <button type="button" role="menuitem" onClick={createNew}>New</button>
              <button type="button" role="menuitem" onClick={duplicate}>Duplicate</button>
              <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); nameRef.current?.focus(); nameRef.current?.select(); }}>Rename</button>
              {savedWorkflows.some((item) => item.id === workflow.id) && <button type="button" role="menuitem" className="workflow-menu-danger" onClick={removeWorkflow}>Delete</button>}
            </div>}
          </div>
          <button type="button" className="studio-button studio-run-top" onClick={() => setDrawerOpen(true)}>Run</button>
          <span className="workflow-demo-chip" title="Local demo · preview only">Demo</span>
          <button type="button" className="studio-icon-button" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title="Switch theme" onClick={onToggleTheme}>{theme === "dark" ? "☼" : "☾"}</button>
        </div>
      </header>

      <aside className="workflow-agents" data-testid="agents-column">
        <div className="workflow-agents-head"><div className="workflow-agents-title"><h2>Agents</h2><a href="#agents" className="workflow-new-agent" title="Create agent" aria-label="New agent">＋</a></div><label className="workflow-agent-filter"><span aria-hidden="true">⌕</span><input aria-label="Filter agents" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter agents" /></label></div>
        <div className="workflow-agent-list">
          {filteredAgents.length ? filteredAgents.map((agent) => <article className={`workflow-agent-card${ready(agent) ? "" : " is-unavailable"}`} key={agent.id} draggable={ready(agent)} onDragStart={ready(agent) ? (event) => onAgentDrag(event, agent.id) : undefined} title={ready(agent) ? agent.description : `${agent.status === "draft" ? "Draft" : "Disabled"} agents cannot be assigned. Make this agent available first.`}>
            <span className="workflow-avatar" style={{ backgroundColor: agentTint(agent) }}>{agentGlyph(agent)}</span><div className="workflow-agent-copy"><strong>{handleFor(agent)}</strong><p>{agent.description || agent.name}</p></div>{ready(agent) ? <button type="button" className="workflow-agent-add" aria-label={"Add " + handleFor(agent) + " to first empty slot"} title="Add to first empty slot" onClick={() => fillFirst(agent)}>＋</button> : <span className="workflow-agent-locked">{agent.status === "draft" ? "Draft" : "Disabled"}</span>}
          </article>) : customAgents.filter((agent) => !INTERNAL_NAMES.has(agent.name.trim().toLowerCase())).length ? <p className="workflow-agent-empty-filter">No matching agents</p> : <div className="workflow-no-agents"><span className="workflow-agent-empty-icon">♙</span><strong>No agents yet</strong><a href="#agents">Create agent</a></div>}
        </div>
        <section className="workflow-connector-library" aria-label="Connector actions">
          <div className="workflow-connector-library-heading"><h3>Connector actions</h3><span>Sample</span></div>
          {connectors.length ? <div className="workflow-connector-library-list">{connectors.map((connector) => {
            const readScopes = connector.scopes.filter((scope) => scope.permission === "read").length;
            const writeScopes = connector.scopes.filter((scope) => scope.permission === "write").length;
            return <button type="button" className="workflow-connector-card" key={connector.id} onClick={() => addConnectorAction(connector)} title={`Add ${connector.name} as a connector action`}>
              <span className="workflow-connector-glyph" aria-hidden="true"><ConnectorIcon connectorId={connector.id} /></span><span><strong>{connector.name}</strong><small>{readScopes} read scope{readScopes === 1 ? "" : "s"}{writeScopes ? ` · ${writeScopes} write` : ""}</small></span><i aria-hidden="true">＋</i>
            </button>;
          })}</div> : <div className="workflow-connector-empty"><span>Verified sample connectors appear here.</span><a href="#connectors">Open Connectors</a></div>}
        </section>
      </aside>

      <div className="workflow-template-strip" data-testid="template-strip" aria-label="Workflow templates">
        {templates.map((template) => <button type="button" key={template.id} data-testid={"template-tile-" + template.id} className={"workflow-template-tile" + (workflow.templateId === template.id ? " is-selected" : "")} title={template.description + " · " + template.roles.length + " steps"} onClick={() => chooseTemplate(template)}>
          <svg className="workflow-template-preview" viewBox="0 0 76 24" aria-hidden="true">
            {template.edges.map((edge, index) => { const from = template.roles.find((slot) => slot.id === edge.from)!; const to = template.roles.find((slot) => slot.id === edge.to)!; const x1 = 4 + from.col * 18 + 12; const y1 = 5 + from.row * 7 + 2; const x2 = 4 + to.col * 18; const y2 = 5 + to.row * 7 + 2; const reach = Math.max(4, Math.abs(x2 - x1) / 2); return <path key={index} d={"M " + x1 + " " + y1 + " C " + (x1 + reach) + " " + y1 + ", " + (x2 - reach) + " " + y2 + ", " + x2 + " " + y2} />; })}
            {template.roles.slice(0, 6).map((slot) => <rect key={slot.id} x={4 + slot.col * 18} y={5 + slot.row * 7} width="12" height="4.5" rx="1" />)}
            {template.loop && (() => { const from = template.roles.find((slot) => slot.id === template.loop!.from)!; const to = template.roles.find((slot) => slot.id === template.loop!.to)!; const x1 = 10 + from.col * 18; const y1 = 9.5 + from.row * 7; const x2 = 10 + to.col * 18; const y2 = 9.5 + to.row * 7; const laneY = Math.min(22, 5 + Math.max(from.row, to.row) * 7 + 11); const arrowY = y2 - .5; return <g><path className="workflow-template-loop-preview" d={"M " + x1 + " " + y1 + " C " + x1 + " " + laneY + ", " + x2 + " " + laneY + ", " + x2 + " " + arrowY} /><path className="workflow-template-loop-arrow" d={"M " + (x2 - 1.6) + " " + (arrowY + 2.2) + " L " + x2 + " " + arrowY + " L " + (x2 + 1.6) + " " + (arrowY + 2.2) + " Z"} /></g>; })()}
            {template.id === "custom" && <g className="workflow-template-custom-preview"><path d="M 19 12 H 28 M 48 12 H 57" /><rect x="5" y="7" width="14" height="10" rx="2" /><rect x="31" y="3" width="16" height="8" rx="2" /><rect x="31" y="13" width="16" height="8" rx="2" /><rect x="57" y="7" width="14" height="10" rx="2" /></g>}
          </svg><span>{template.name}</span>
        </button>)}
      </div>
      {replaceTemplate && <div className="workflow-replace-popover" role="dialog" aria-label="Replace current workflow"><strong>Replace current workflow?</strong><div><button type="button" onClick={() => replaceWithTemplate(replaceTemplate)}>Replace</button><button type="button" onClick={() => setReplaceTemplate(null)}>Cancel</button></div></div>}

      <main ref={canvasRef} className="workflow-canvas" data-testid="canvas" data-zoom={zoom.toFixed(2)} data-lane-y={dimensions.laneY + dimensions.offsetY} onPointerDown={startPan} onPointerMove={onCanvasMove} onPointerUp={endDrag} onPointerCancel={endDrag} onPointerLeave={() => { if (!pendingEndpoint) setCursorWorld(null); }}>
        <div className="workflow-canvas-toolbar" aria-label="Canvas tools">
          <button type="button" data-testid="add-slot-button" className="studio-tool-button" onClick={addSlot}>＋ Slot</button>
          <button type="button" className={"studio-tool-button" + (linkMode === "connect" ? " is-active" : "")} aria-pressed={linkMode === "connect"} onClick={() => { setLinkMode((value) => value === "connect" ? null : "connect"); setPendingEndpoint(null); }}>Connect</button>
          <button type="button" className={"studio-tool-button" + (linkMode === "loop" ? " is-active" : "")} aria-label="Choose loop endpoints" aria-pressed={linkMode === "loop"} onClick={() => { const current = workflowRef.current; if (!current.loop.enabled) commit({ ...current, loop: { ...current.loop, enabled: true } }); setLinkMode((value) => value === "loop" ? null : "loop"); setPendingEndpoint(null); }}>↻ Loop path</button>
          <button type="button" className="studio-tool-button" data-testid="autofill-button" disabled={!customAgents.some((agent) => ready(agent) && !INTERNAL_NAMES.has(agent.name.trim().toLowerCase()))} title={customAgents.some((agent) => ready(agent) && !INTERNAL_NAMES.has(agent.name.trim().toLowerCase())) ? "Fill empty slots from your agents" : "Create and make an agent available first"} onClick={autoFill}>Auto-fill</button>
          <div className="workflow-menu-anchor"><button type="button" className="studio-icon-button" aria-label="More canvas actions" aria-expanded={canvasMenuOpen} onClick={() => { setMenuOpen(false); setCanvasMenuOpen((open) => !open); }}>⋯</button>
            {canvasMenuOpen && <div className="workflow-menu workflow-canvas-menu" role="menu"><button type="button" role="menuitem" data-testid="clear-button" onClick={clearSlots}>Clear slots</button><button type="button" role="menuitem" onClick={undo}>Undo</button><button type="button" role="menuitem" onClick={redo}>Redo</button><button type="button" role="menuitem" onClick={() => fit()}>Fit</button></div>}
          </div>
        </div>

        {workflow.slots.length ? <div className="workflow-world" style={{ width: dimensions.width + "rem", height: dimensions.height + "rem", transform: "translate(" + pan.x + "rem," + pan.y + "rem) scale(" + zoom + ")" }}>
          <svg className="workflow-edges" width={dimensions.width + "rem"} height={dimensions.height + "rem"} viewBox={"0 0 " + dimensions.width + " " + dimensions.height} aria-label="Workflow connections">
            <defs><marker id="studio-arrow" markerWidth=".8" markerHeight=".8" refX=".68" refY=".4" orient="auto"><path d="M 0 0 L .8 .4 L 0 .8 z" /></marker></defs>
            {workflow.edges.map((edge, index) => { const source = workflow.slots.find((slot) => slot.id === edge.from); const target = workflow.slots.find((slot) => slot.id === edge.to); if (!source || !target) return null; const path = previewPath(source, target, dimensions.offsetX, dimensions.offsetY); return <g key={index} onClick={(event) => { event.stopPropagation(); setSelectedEdge(index); setSelectedSlotId(null); }}><path className="workflow-edge-hit" d={path} /><path className={"workflow-edge-visible" + (selectedEdge === index ? " is-selected" : "")} d={path} markerEnd="url(#studio-arrow)" /></g>; })}
            {workflow.loop.enabled && currentLoopSource && currentLoopTarget && <path data-testid="loop-path" className="workflow-loop-path" d={loopPath(currentLoopSource, currentLoopTarget, dimensions.laneY, dimensions.offsetX, dimensions.offsetY)} markerEnd="url(#studio-arrow)" />}
            {pendingEndpoint && cursorWorld && (() => { const anchor = workflow.slots.find((slot) => slot.id === pendingEndpoint.slotId); if (!anchor) return null; const anchorX = (pendingEndpoint.side === "output" ? slotLeft(anchor) + SLOT_WIDTH : slotLeft(anchor)) + dimensions.offsetX; const anchorY = slotTop(anchor) + dimensions.offsetY + SLOT_HEIGHT / 2; const x1 = pendingEndpoint.side === "output" ? anchorX : cursorWorld.x; const y1 = pendingEndpoint.side === "output" ? anchorY : cursorWorld.y; const x2 = pendingEndpoint.side === "output" ? cursorWorld.x : anchorX; const y2 = pendingEndpoint.side === "output" ? cursorWorld.y : anchorY; const direction = x2 >= x1 ? 1 : -1; const reach = Math.max(2.5, Math.abs(x2 - x1) / 2); return <path className={"workflow-connect-preview" + (linkMode === "loop" ? " is-loop-preview" : "")} d={"M " + x1 + " " + y1 + " C " + (x1 + direction * reach) + " " + y1 + ", " + (x2 - direction * reach) + " " + y2 + ", " + x2 + " " + y2} />; })()}
          </svg>
          {workflow.loop.enabled && currentLoopSource && currentLoopTarget && <div className="workflow-loop-pill" data-testid="loop-pill" style={{ left: (slotLeft(currentLoopSource) + SLOT_WIDTH / 2 + slotLeft(currentLoopTarget) + SLOT_WIDTH / 2) / 2 + dimensions.offsetX + "rem", top: dimensions.laneY + dimensions.offsetY - 1 + "rem" }}>{currentTemplate?.id === "ralph-loop" || currentTemplate?.id === "review-loop" ? "↻ Until PASS · up to " + workflow.loop.maxRounds + " rounds" : "↻ Repeats up to " + workflow.loop.maxRounds + " rounds"}</div>}
          {workflow.slots.map((slot, index) => {
            const agent = customAgents.find((item) => item.id === slot.agentId && !INTERNAL_NAMES.has(item.name.trim().toLowerCase()));
            const connector = slot.connectorId ? connectors.find((item) => item.id === slot.connectorId) : undefined;
            const archivedAgent = agent?.status === "archived";
            const status = statuses[slot.id];
            return <article key={slot.id} data-testid="slot" data-col={slot.col} data-row={slot.row} className={"workflow-slot-card" + (agent || slot.connectorId ? " is-filled" : " is-empty") + (slot.connectorId ? " is-connector-action" : "") + (archivedAgent ? " is-archived-agent" : "") + (selectedSlotId === slot.id ? " is-selected" : "") + (pendingEndpoint?.slotId === slot.id ? " is-connect-source" : "") + (status ? " status-" + status : "")} style={{ left: slotLeft(slot) + dimensions.offsetX + "rem", top: slotTop(slot) + dimensions.offsetY + "rem" }} onPointerDown={(event) => startSlotDrag(event, slot)} onClick={(event) => { if (event.detail > 1 && (event.target as HTMLElement).closest(".workflow-slot-role")) { setPickerSlotId(null); return; } clickSlot(slot.id); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => onSlotDrop(event, slot.id)}>
              <button type="button" data-testid="slot-input" className={"workflow-slot-handle is-input" + (linkMode ? " is-linking" : "") + (pendingEndpoint?.slotId === slot.id && pendingEndpoint.side === "input" ? " is-pending" : "")} aria-label={"Use " + slot.role + " input end"} title="Input end" onClick={(event) => { event.stopPropagation(); chooseEndpoint(slot.id, "input"); }}><span /></button>
              <button type="button" data-testid="slot-output" className={"workflow-slot-handle is-output" + (linkMode ? " is-linking" : "") + (pendingEndpoint?.slotId === slot.id && pendingEndpoint.side === "output" ? " is-pending" : "")} aria-label={"Use " + slot.role + " output end"} title="Output end" onClick={(event) => { event.stopPropagation(); chooseEndpoint(slot.id, "output"); }}><span /></button>
              {slot.connectorId ? <><span className="workflow-slot-avatar workflow-connector-slot-avatar" aria-hidden="true"><ConnectorIcon connectorId={slot.connectorId} /></span><span className="workflow-slot-copy"><span className="workflow-slot-role">{slot.role}</span><span className="workflow-slot-agent">{slot.connectorPermission === "write" ? "Write action" : "Read action"} · {connector ? "Sample" : "Needs attention"}</span></span>{status && <><span className="workflow-slot-status" title={status} aria-label={status} /><span className="workflow-slot-state">{status === "would-run" ? "Would run" : status === "failed" ? "Reconnect" : status === "done" ? "Done" : status}</span></>}<button type="button" className="workflow-slot-remove" aria-label="Remove connector action" title="Remove connector action" onClick={(event) => { event.stopPropagation(); removeSlot(slot.id); }}>×</button></> : agent ? <><span className="workflow-slot-avatar" style={{ backgroundColor: agentTint(agent) }}>{agentGlyph(agent)}</span><span className="workflow-slot-copy"><span className="workflow-slot-role" onDoubleClick={(event) => { event.stopPropagation(); setEditingRoleId(slot.id); }}>{editingRoleId === slot.id ? <input autoFocus value={slot.role} aria-label="Slot role" onBlur={() => setEditingRoleId(null)} onClick={(event) => event.stopPropagation()} onChange={(event) => commit({ ...workflowRef.current, slots: workflowRef.current.slots.map((item) => item.id === slot.id ? { ...item, role: event.target.value } : item) }, false)} onKeyDown={(event) => { if (event.key === "Enter") setEditingRoleId(null); }} /> : slot.role}</span><span className="workflow-slot-agent">{archivedAgent ? "Archived agent" : handleFor(agent)}</span></span>{status && <><span className="workflow-slot-status" title={status} aria-label={status} /><span className="workflow-slot-state">{status}</span></>}{archivedAgent && <button type="button" className="workflow-slot-replace" onClick={(event) => { event.stopPropagation(); setPickerSlotId(slot.id); setPickerSearch(""); }}>Replace</button>}<button type="button" className="workflow-slot-remove" aria-label="Remove agent" title="Remove agent" onClick={(event) => { event.stopPropagation(); chooseAgent(slot.id, null); }}>×</button></> : <><span className="workflow-slot-plus">＋</span><span className="workflow-slot-copy"><span className="workflow-slot-role" onDoubleClick={(event) => { event.stopPropagation(); setEditingRoleId(slot.id); }}>{editingRoleId === slot.id ? <input autoFocus value={slot.role} aria-label="Slot role" onBlur={() => setEditingRoleId(null)} onClick={(event) => event.stopPropagation()} onChange={(event) => commit({ ...workflowRef.current, slots: workflowRef.current.slots.map((item) => item.id === slot.id ? { ...item, role: event.target.value } : item) }, false)} onKeyDown={(event) => { if (event.key === "Enter") setEditingRoleId(null); }} /> : slot.role}</span><span className="workflow-slot-pick">Pick an agent</span></span>{status && <span className="workflow-slot-status" title={status} aria-label={status} />}</>}
              {linkMode && <span className="visually-hidden">Link slot {index + 1}</span>}
            </article>;
          })}
          {workflow.loop.enabled && currentLoopSource && currentLoopTarget && <span className="visually-hidden" data-testid="loop-label">Loop runs up to {workflow.loop.maxRounds} rounds</span>}
        </div> : <p className="workflow-empty-canvas">Pick a template above, or add a slot</p>}

        {selectedConnectorSlot && <aside className="workflow-connector-inspector" role="complementary" aria-label="Connector action inspector" data-testid="connector-inspector">
          <header><div><span>CONNECTOR ACTION</span><h2>{selectedConnectorSlot.connectorName ?? selectedConnectorSlot.role}</h2></div><button type="button" aria-label="Close connector inspector" onClick={() => setSelectedSlotId(null)}>×</button></header>
          <div className="workflow-connector-inspector-body">
            <div className={`workflow-connector-inspector-state${selectedConnectorDefinition ? " is-ready" : " is-attention"}`}><i />{selectedConnectorDefinition ? "Connected · Sample verifier" : "Needs attention · reconnect in Connectors"}</div>
            <div className="workflow-connector-inspector-section"><span>Action permission</span><div className="workflow-permission-toggle" role="group" aria-label="Connector action permission"><button type="button" aria-pressed={selectedConnectorSlot.connectorPermission !== "write"} onClick={() => setConnectorPermission(selectedConnectorSlot.id, "read")}>Read</button><button type="button" aria-pressed={selectedConnectorSlot.connectorPermission === "write"} disabled={!selectedConnectorDefinition || selectedConnectorDefinition.permission !== "write"} title={selectedConnectorDefinition?.permission === "write" ? "Use a write permission" : "Reconnect with write access to enable this action"} onClick={() => setWriteConfirmSlotId(selectedConnectorSlot.id)}>Write</button></div></div>
            {writeConfirmSlotId === selectedConnectorSlot.id && <div className="workflow-write-confirm" role="alert"><strong>Allow a write action?</strong><p>This step may create or update content in {selectedConnectorSlot.connectorName ?? "the connected service"}. A preview will only show “would run”; no live action is available here.</p><div><button type="button" onClick={() => setWriteConfirmSlotId(null)}>Cancel</button><button type="button" onClick={() => setConnectorPermission(selectedConnectorSlot.id, "write")}>Allow write</button></div></div>}
            <div className="workflow-connector-inspector-section"><span>Exact scope</span>{selectedConnectorScopes.length ? <ul className="workflow-connector-scope-list">{selectedConnectorScopes.map((scope) => <li key={scope.name}><strong>{scope.name}</strong><small>{scope.meaning}</small><em className={scope.permission === "write" ? "is-write" : ""}>{scope.permission === "write" ? "Write" : "Read"}</em></li>)}</ul> : <p className="workflow-connector-no-scopes">Reconnect this connector to review its access.</p>}</div>
            <div className="workflow-connector-preview-note"><strong>Preview behavior</strong><span>{selectedConnectorSlot.connectorPermission === "write" ? "Would run · Write" : "Would run · Read"}. Preview mode makes no external call.</span></div>
            {!selectedConnectorDefinition && <a className="workflow-connector-reconnect" href="#connectors">Open Connectors</a>}
          </div>
        </aside>}

        {linkMode && <span className="workflow-connect-instruction">{linkMode === "loop" ? pendingEndpoint ? "Choose the other end for the loop · Esc to cancel" : "Choose an output end, then an input end for the loop · Esc to cancel" : pendingEndpoint ? "Choose the matching slot end · Esc to cancel" : "Choose an output end, then an input end · Esc to cancel"}</span>}
        <div className="workflow-zoom-tools" aria-label="Canvas zoom"><button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(.75, value - .1))}>−</button><button type="button" title="Fit canvas" aria-label="Fit canvas" onClick={() => fit()}>⌗</button><button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(1.5, value + .1))}>＋</button></div>

        {pickerSlotId && <div className="workflow-picker" role="dialog" aria-label="Choose an agent" onKeyDown={pickerKeyDown}>
          <label className="workflow-picker-search"><span>⌕</span><input autoFocus aria-label="Search agents" placeholder="Search agents" value={pickerSearch} onChange={(event) => setPickerSearch(event.target.value)} /></label>
          {workflow.slots.find((slot) => slot.id === pickerSlotId)?.agentId && <button type="button" className="workflow-picker-remove" onClick={() => chooseAgent(pickerSlotId, null)}>Remove agent</button>}
          <div className="workflow-picker-list">{pickerAgents.map((agent) => <button type="button" data-picker-option key={agent.id} onClick={() => chooseAgent(pickerSlotId, agent.id)}><span className="workflow-avatar" style={{ backgroundColor: "hsl(" + (agent.id.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360) + " 24% 38%)" }}>{avatarText(agent.name)}</span><span><strong>{handleFor(agent)}</strong><small>{agent.description || agent.name}</small></span></button>)}</div>
          {!pickerAgents.length && <span className="workflow-picker-none">No agents found</span>}
          <a href="#agents">Create agent</a>
        </div>}
        {showTip && <button type="button" className="workflow-first-tip" onClick={dismissTip}>Drag agents onto slots, drag slots to move, or connect their ends. <span aria-hidden="true">×</span></button>}
      </main>

      <footer className="workflow-task-dock" data-testid="task-dock">
        <label className="visually-hidden" htmlFor="workflow-task">Task</label><textarea id="workflow-task" rows={Math.min(4, Math.max(1, workflow.task.split("\n").length))} value={workflow.task} placeholder="Describe the task for this team…" onChange={(event) => commit({ ...workflowRef.current, task: event.target.value }, false)} />
        <label className="workflow-loop-switch"><input data-testid="loop-switch" type="checkbox" checked={workflow.loop.enabled} onChange={(event) => toggleLoop(event.target.checked)} /><span className="workflow-switch-track"><i /></span><span>Loop</span></label>
        {workflow.loop.enabled && <label className="workflow-rounds"><span>Rounds</span><input data-testid="rounds-input" aria-label="Rounds" type="number" min={1} max={10} value={workflow.loop.maxRounds} onChange={(event) => commit({ ...workflowRef.current, loop: { ...workflowRef.current.loop, maxRounds: Math.max(1, Math.min(10, Number(event.target.value) || 1)) } }, false)} /></label>}
        {blockedReason && <span className="workflow-blocked-reason">{blockedReason}</span>}
        <button type="button" className="studio-button studio-preview-button" disabled={!canRun} onClick={() => void runPreview()}>{runPhase === "running" ? "Previewing…" : "Preview run"}</button>
      </footer>

      {drawerOpen && <aside className="workflow-run-drawer" data-testid="run-drawer" aria-label="Run preview">
        <div className="workflow-drawer-head"><div><span>RUN</span><h2>{runPhase === "running" ? "Preview in progress" : runPhase === "done" ? "Preview complete" : "Preview run"}</h2></div><button type="button" aria-label="Close run drawer" onClick={() => setDrawerOpen(false)}>×</button></div>
        {runPhase === "idle" ? <><p>Pick a template, fill its slots with agents, give the team a task and press Run flow.</p><p className="workflow-preview-only">Preview only: connector actions will be marked “would run”.</p><button type="button" className="studio-button studio-preview-button" disabled={!canRun} onClick={() => void runPreview()}>Preview run</button></> : <><p className="workflow-preview-only">Preview only: agents are not called and connectors are not run.</p><ol className="workflow-run-order">{orderSlots(workflow).map((slot, index) => <li key={slot.id} className={"run-status-" + (statuses[slot.id] ?? "waiting")}><span className="workflow-run-dot" /><span><small>Step {index + 1}</small><strong>{slot.role}</strong><em>{slot.connectorId ? statuses[slot.id] === "failed" ? "Needs attention · reconnect" : `Would run · ${slot.connectorPermission === "write" ? "Write" : "Read"}` : handleFor(customAgents.find((agent) => agent.id === slot.agentId) ?? { id: "", name: "Unassigned", description: "", instructions: "" })}</em></span></li>)}</ol></>}
      </aside>}

      {toast && <div className="workflow-toast" role="status">{toast.text}{toast.undo && <button type="button" onClick={() => { undo(); setToast(null); }}>Undo</button>}</div>}
    </section>
  );
}

