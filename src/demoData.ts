export const seededIncident = {
  id: "payments-latency",
  title: "Payments API latency increased after deployment.",
  service: "payments-api",
  severity: "Elevated latency",
  status: "Sample investigation",
  opened: "Today · 09:42 UTC",
  summary:
    "The p95 response time rose after release 2024.11.18.2. This sample investigation correlates the deployment with a connection pool change; no live systems were queried.",
  finding:
    "The latency increase is consistent with a smaller database connection pool introduced in the sample deployment. The relationship is plausible, but needs verification against live telemetry before any change is made.",
  confidence: "Medium · 0.78",
};


export const timeline = [
  { time: "09:42", title: "Investigation opened", detail: "Seeded from the payments latency demo scenario.", kind: "complete" },
  { time: "09:43", title: "Deployment context found", detail: "Release 2024.11.18.2 · sample deployment record.", kind: "complete" },
  { time: "09:44", title: "Connection pool change noted", detail: "Pool size changed from 40 to 20 · sample change summary.", kind: "complete" },
  { time: "09:45", title: "Human verification needed", detail: "Compare live p95 latency and pool saturation before changing configuration.", kind: "pending" },
] as const;

export const evidence = [
  { id: "deploy", label: "Deployment record", source: "Sample data · release 2024.11.18.2", detail: "Payments API deployment completed at 09:31 UTC. The release includes a database connection pool setting change." },
  { id: "logs", label: "Log excerpt", source: "Sample data · payments-api.log", detail: "Repeated connection acquisition waits appear in the seeded excerpt. Values are illustrative and are not live telemetry." },
  { id: "runbook", label: "Runbook reference", source: "Sample data · Payments API latency runbook", detail: "The sample runbook recommends checking p95 latency, pool saturation and database wait time after deployment." },
] as const;

export const rippleNodes = [
  { id: "payments-api", name: "Payments API", kind: "Changed service", impact: "Direct", detail: "The service named in the sample incident and deployment record." },
  { id: "checkout", name: "Checkout service", kind: "Upstream caller", impact: "Direct", detail: "Checkout requests pass through Payments API in this sample dependency map." },
  { id: "ledger", name: "Ledger writer", kind: "Downstream dependency", impact: "Direct", detail: "Payment authorization events flow to the sample ledger writer." },
  { id: "receipt", name: "Receipt worker", kind: "Downstream dependency", impact: "Indirect", detail: "Receipt generation follows successful ledger writes in the sample map." },
  { id: "analytics", name: "Revenue analytics", kind: "Downstream dependency", impact: "Indirect", detail: "The analytics pipeline consumes ledger events later in the sample flow." },
] as const;
