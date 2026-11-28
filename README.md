# Nexorbit — Hackathon Demo

This repository contains the **public demo surface** for the hackathon. Internal implementation details, backend services, workflow execution engine, and proprietary connectors are omitted on a need-to-know basis.

## What's Included

- **Frontend shell** (`src/`) — React + TypeScript product UI: chat, connectors dashboard, custom agents workspace, investigations, Ripples dependency graph, and Workflow Studio (visual editor, templates, local persistence)
- **Static assets** (`public/`) — favicon, branding SVG
- **Build configuration** — `package.json`, `tsconfig*.json`, `vite.config.ts`

## What's Not Included (Hidden)

- Backend API (FastAPI, Python)
- Workflow execution engine
- Connector implementations & fixtures
- Internal tooling, scripts, test fixtures
- Demo media assets (videos, screenshots)
- Internal documentation

## Quick Start

```bash
npm install
npm run dev
```

Opens at `http://127.0.0.1:5173` with Vite proxying `/api` to the local backend (not included — configure `NEXORBIT_MODEL_BASE_URL` in `.env` for chat).

## Build & Checks

```bash
npm run typecheck
npm run build
```

---

*Full implementation available privately. Contact for access.*
