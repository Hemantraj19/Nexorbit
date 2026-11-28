export const AGENT_COLORS = {
  sage: "#8fb89b",
  blue: "#77aee0",
  amber: "#d9ac63",
  rose: "#de8994",
  teal: "#5bb9a8",
  violet: "#b49ae4",
  slate: "#aab9c6",
  coral: "#e18d6d",
} as const;

export const AGENT_ICONS = ["✦", "⌕", "▤", "⌘", "↗", "◇", "◉", "⚙", "≋", "△", "⊙", "✳"] as const;

export type AgentColor = keyof typeof AGENT_COLORS;
export type AgentStatus = "ready" | "draft" | "disabled" | "archived" | "needs-attention";
export type AgentConnector = { id: string; name: string; permission: "read" | "write" };

export type AgentProfile = {
  id: string;
  name: string;
  purpose: string;
  /** Kept as the Studio contract's legacy purpose field. */
  description: string;
  instructions: string;
  color: AgentColor;
  icon: string;
  status: AgentStatus;
  inputType: "text" | "file" | "structured";
  outputType: "text" | "checklist" | "json";
  inputExample: string;
  outputExample: string;
  connectors: AgentConnector[];
  maxSteps: number;
  timeoutSeconds: number;
};

export type AgentDraft = Omit<AgentProfile, "id">;

export const DEFAULT_AGENT_DRAFT: AgentDraft = {
  name: "",
  purpose: "",
  description: "",
  instructions: "",
  color: "sage",
  icon: "✦",
  status: "draft",
  inputType: "text",
  outputType: "text",
  inputExample: "",
  outputExample: "",
  connectors: [],
  maxSteps: 12,
  timeoutSeconds: 60,
};

const statuses = new Set<AgentStatus>(["ready", "draft", "disabled", "archived", "needs-attention"]);
const colors = new Set<AgentColor>(Object.keys(AGENT_COLORS) as AgentColor[]);

export function normalizeAgent(value: unknown): AgentProfile | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || typeof item.name !== "string") return null;
  const purpose = typeof item.purpose === "string" ? item.purpose : typeof item.description === "string" ? item.description : "";
  const instructions = typeof item.instructions === "string" ? item.instructions : "";
  const oldProfile = !("status" in item);
  const status = statuses.has(item.status as AgentStatus) ? item.status as AgentStatus : oldProfile && item.name.trim() && instructions.trim() ? "ready" : "draft";
  const inputType = item.inputType === "file" || item.inputType === "structured" ? item.inputType : "text";
  const outputType = item.outputType === "checklist" || item.outputType === "json" ? item.outputType : "text";
  const connectors = Array.isArray(item.connectors) ? item.connectors.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const connector = entry as Record<string, unknown>;
    if (typeof connector.id !== "string" || typeof connector.name !== "string") return [];
    return [{ id: connector.id, name: connector.name, permission: connector.permission === "write" ? "write" as const : "read" as const }];
  }) : [];
  return {
    id: item.id,
    name: item.name,
    purpose,
    description: purpose,
    instructions,
    color: colors.has(item.color as AgentColor) ? item.color as AgentColor : "slate",
    icon: typeof item.icon === "string" && AGENT_ICONS.includes(item.icon as typeof AGENT_ICONS[number]) ? item.icon : "✦",
    status,
    inputType,
    outputType,
    inputExample: typeof item.inputExample === "string" ? item.inputExample : "",
    outputExample: typeof item.outputExample === "string" ? item.outputExample : "",
    connectors,
    maxSteps: typeof item.maxSteps === "number" && Number.isFinite(item.maxSteps) ? Math.min(30, Math.max(1, item.maxSteps)) : 12,
    timeoutSeconds: typeof item.timeoutSeconds === "number" && Number.isFinite(item.timeoutSeconds) ? Math.min(300, Math.max(5, item.timeoutSeconds)) : 60,
  };
}
