import type { ReactNode } from "react";

/** Shared connector marks used wherever a manifest is shown. Unknown connectors get a short monogram. */
export function ConnectorIcon({ connectorId }: { connectorId: string }) {
  const id = connectorId.toLocaleLowerCase();
  const initials = connectorId
    .split(/[^a-z0-9]+/i)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase())
    .join("") || "·";

  const marks: Record<string, ReactNode> = {
    github: <path fill="currentColor" d="M12 .9a11.1 11.1 0 0 0-3.51 21.63c.55.1.76-.24.76-.53v-2.08c-3.1.68-3.76-1.32-3.76-1.32-.5-1.3-1.24-1.65-1.24-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.72 1.16 1.72 1.16 1 1.72 2.63 1.23 3.27.94.1-.73.4-1.23.71-1.51-2.48-.28-5.08-1.24-5.08-5.52 0-1.22.44-2.22 1.16-3-.12-.28-.5-1.42.11-2.96 0 0 .95-.3 3.05 1.15a10.6 10.6 0 0 1 5.55 0c2.11-1.44 3.05-1.15 3.05-1.15.61 1.54.23 2.68.12 2.96.72.78 1.15 1.78 1.15 3.01 0 4.3-2.6 5.23-5.09 5.5.4.35.76 1.02.76 2.06V22c0 .29.2.63.77.52A11.1 11.1 0 0 0 12 .9Z" />,
    gitlab: <g fill="#FC6D26"><path d="m12 21.8 4.4-13.6h-8.8L12 21.8Z"/><path d="m12 21.8-4.4-13.6H1.5L12 21.8Z" opacity=".78"/><path d="m1.5 8.2-1.3 4c-.12.37.01.77.33 1l11.47 8.6L1.5 8.2Z" opacity=".58"/><path d="M1.5 8.2h6.1L5 1.1c-.13-.4-.7-.4-.83 0L1.5 8.2Z"/><path d="M12 21.8 16.4 8.2h6.1L12 21.8Z" opacity=".78"/><path d="m22.5 8.2 1.3 4c.12.37-.01.77-.33 1L12 21.8 22.5 8.2Z" opacity=".58"/><path d="M22.5 8.2h-6.1L19 1.1c.13-.4.7-.4.83 0l2.67 7.1Z"/></g>,
    grafana: <g fill="#F05A28"><path d="M12 1.2c-4.45 3.7-6.9 7.8-6.9 12.2a6.9 6.9 0 1 0 13.8 0c0-4.4-2.45-8.5-6.9-12.2Zm0 18.15a3.7 3.7 0 0 1-3.7-3.7c0-2.65 1.4-5.25 3.7-7.75 2.3 2.5 3.7 5.1 3.7 7.75a3.7 3.7 0 0 1-3.7 3.7Z"/><path d="M12 11.1a4.55 4.55 0 1 0 0 9.1 4.55 4.55 0 0 0 0-9.1Zm0 6.1a1.55 1.55 0 1 1 0-3.1 1.55 1.55 0 0 1 0 3.1Z"/></g>,
    sentry: <g fill="#F04A5B"><path d="M11.98 1.25a4.15 4.15 0 0 0-3.6 2.08L2.2 13.4a1.4 1.4 0 0 0 1.22 2.08h3.55l1.73-3H7.4l4.58-7.93a.16.16 0 0 1 .28 0l8.7 15.08h-3.7l-1.72-3h-3.47l3.45 5.98h10.1L15.58 3.33a4.15 4.15 0 0 0-3.6-2.08Z"/><path d="M2.08 18.47h8.4l-1.73-3H3.8l-1.72 3Z"/></g>,
    buildkite: <g><path fill="#14CC80" d="M3 4.3 12 1l9 3.3v15.4L12 23l-9-3.3V4.3Z"/><path fill="#fff" d="M8 6h3.4l5.1 6-5.1 6H8l5.2-6L8 6Z"/><path fill="#FFE34D" d="M16.1 6H19v12h-2.9V6Z"/></g>,
    notion: <g fill="currentColor"><path d="M5 2.5h12.2l4.3 3.6v15.4H5a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2Zm0 2v15h14.5V7l-2.4-2.5H5Z"/><path d="M7.2 8.2h2.4l5.2 6.6V8.2h2v9.6h-2.1l-5.5-7v7h-2V8.2Z"/></g>,
    slack: <g><path fill="#36C5F0" d="M8.3 1.5a2 2 0 0 1 2 2v5.1h-2a2 2 0 1 1 0-4h2v-1a2 2 0 0 1-2-2Z"/><path fill="#2EB67D" d="M22.5 8.3a2 2 0 0 1-2 2h-5.1v-2a2 2 0 1 1 4 0v2h1a2 2 0 0 1 2-2Z"/><path fill="#E01E5A" d="M15.7 22.5a2 2 0 0 1-2-2v-5.1h2a2 2 0 1 1 0 4h-2v1a2 2 0 0 1 2 2Z"/><path fill="#ECB22E" d="M1.5 15.7a2 2 0 0 1 2-2h5.1v2a2 2 0 1 1-4 0v-2h-1a2 2 0 0 1-2 2Z"/><path fill="#36C5F0" d="M13.7 3.5a2 2 0 1 1 4 0v4.8h-4V3.5Z"/><path fill="#2EB67D" d="M20.5 13.7a2 2 0 1 1 0 4h-4v-4h4Z"/><path fill="#E01E5A" d="M6.3 20.5a2 2 0 1 1-4 0v-4.8h4v4.8Z"/><path fill="#ECB22E" d="M3.5 6.3a2 2 0 1 1 0-4h4v4h-4Z"/></g>,
    runbooks: <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M3.5 5.5c3.1-.8 5.9-.2 8.5 1.8 2.6-2 5.4-2.6 8.5-1.8v13c-3.1-.8-5.9-.2-8.5 1.8-2.6-2-5.4-2.6-8.5-1.8v-13Z"/><path d="M12 7.3v13M6.5 9.2c1.2-.1 2.4.1 3.5.7M17.5 9.2c-1.2-.1-2.4.1-3.5.7M6.5 12.5c1.2-.1 2.4.1 3.5.7M17.5 12.5c-1.2-.1-2.4.1-3.5.7"/></g>,
    "agent-browser": <g fill="none" stroke="#4EA1FF" strokeWidth="1.7"><circle cx="12" cy="12" r="9.3"/><path d="M2.9 12h18.2M12 2.7c2.2 2.5 3.2 5.6 3.2 9.3s-1 6.8-3.2 9.3C9.8 18.8 8.8 15.7 8.8 12s1-6.8 3.2-9.3Z"/><path d="M4.2 7h15.6M4.2 17h15.6" opacity=".6"/></g>,
    jenkins: <g><circle cx="12" cy="12" r="10" fill="#D33833"/><path fill="#fff" d="M8 8.2c.7-1.7 1.8-2.4 4-2.4s3.3.7 4 2.4l-.8 1.2.7 4.1c.2 1.5-.8 2.5-2.1 2.5h-3.6c-1.3 0-2.3-1-2.1-2.5l.7-4.1L8 8.2Zm2 2.1v1.5h1.2v-1.5H10Zm3 0v1.5h1.2v-1.5H13Zm-2.1 4.4h2.2"/></g>,
    ansible: <g fill="#EE0000"><path d="M12 1.5 22.2 7v10L12 22.5 1.8 17V7L12 1.5Zm0 3.2L4.8 8.6v6.8l7.2 3.9 7.2-3.9V8.6L12 4.7Z"/><path d="m8.2 14.7 2.2-2.1 2.2 2.1h2L10.8 8H9.2L5.4 16h1.9l.9-1.3Zm1-1.5 1.2-2.8 1.3 2.8H9.2Z"/></g>,
    sonar: <g fill="none" stroke="#4E9BCD" strokeWidth="2.2" strokeLinecap="round"><path d="M5 18.7c3.4-3.4 10.6-3.4 14 0M7.7 15.9c2.1-2.1 6.5-2.1 8.6 0M10 13.6c1-1 3-1 4 0M12 10.5v-.1M4 5.5c4.4-1.8 11.6-1.8 16 0"/></g>,
    jira: <g fill="#1868DB"><path d="M12.3 1.5 4.4 9.4a1.6 1.6 0 0 0 0 2.3l7.9 7.9 7.9-7.9a1.6 1.6 0 0 0 0-2.3l-7.9-7.9Zm0 5.1 4.5 4.5-4.5 4.5-4.5-4.5 4.5-4.5Z"/><path d="m6.4 13.2 6.1 6.1-3.1 3.1-6.1-6.1 3.1-3.1Z"/></g>,
    confluence: <g fill="#1868DB"><path d="M3 15.4c2.5-3.2 5.1-4.5 8.2-4.2l-2.1 3c-1.5 0-2.6.8-3.8 2.5l-.6.8-2.9-2.1 1.2 0Z"/><path d="M21 8.6c-2.5 3.2-5.1 4.5-8.2 4.2l2.1-3c1.5 0 2.6-.8 3.8-2.5l.6-.8 2.9 2.1-1.2 0Z"/><path d="m5.1 18.4 2-2.8 4.8 3.5-2 2.8-4.8-3.5Zm13.8-12.8-2 2.8-4.8-3.5 2-2.8 4.8 3.5Z"/></g>,
  };

  return (
    <svg className="connector-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {marks[id] ?? <>
        <rect x="2.5" y="2.5" width="19" height="19" rx="6" fill="currentColor" opacity=".12" />
        <text x="12" y="12.5" fill="currentColor" fontFamily="system-ui, sans-serif" fontSize="8" fontWeight="700" textAnchor="middle" dominantBaseline="middle">{initials}</text>
      </>}
    </svg>
  );
}
