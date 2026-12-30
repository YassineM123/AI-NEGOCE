# AI-NÉGOCE — Repository Instructions

## Canonical working branch

**`feature/unified-ai-analytics-platform`** is the agreed integration branch for subsequent project work. Never push features directly to `main` unless explicitly requested. Preserve the existing Data Analyse and Data Science dashboards; do not replace their files with another branch's root tree.

## The three independent platforms

1. `dashboards/bi-360/`: BI 360 Enterprise, React + TypeScript, served by the portal under `/platform/bi/` (internal dev server on port 8461, `BI360_PORT`); it reads the governed analytics overview through the portal session bridge, not the CSV exports under `Database/extractions/`. `dashboards/bi-standard-v6/` (React, `/platform/bi-v6/`, internal port 8462) is proxied by the dev server only and is not part of `npm run agentic:build`. The former `dashboards/data-analysis/` HTML/CSV prototype no longer exists in the repository.
2. `dashboards/data-science/`: existing standalone HTML-based 16-page Data Science prototype; do not claim it has verified ML model serving.
3. `dashboards/agentic-ai/`: React + TypeScript + Vite Agentic Command Center, located at `dashboards/agentic-ai/`. Start via `npm run agentic:dev` (port 8444).

The Intelligence Suite at `/suite` (same Vite app, port 8444) is the unified cockpit over the three modules. Its Data Science tab is native React under `dashboards/agentic-ai/src/suite/datascience/` and reads only `dataScience.analysis` from the analytics overview; `dashboards/data-science/` is no longer embedded there. In a connected session, pages must show server state (`dashboards/agentic-ai/src/WorkspaceLive.tsx`), never the illustrative demo arrays of `data.ts`. See `docs/intelligence-suite-v1.md` and `docs/PLAN_FINALISATION.md`. An unverified mapping of the IAINEG ERP database to the analytics dataset is in `docs/erp/`; its SQL draft has never been executed.

All three live in one branch. A shared-origin portal on port 8444 and an allow-listed session broker expose the same scoped BI overview to the three frontends; **BI's detailed CSV charts, Data Science models and historical period filtering of specialist reports remain unfinished**. No unverified ERP data or model outputs may be presented as genuine.

## Backend & first agent

`server/agents/revenue-growth.ts`: read-only deterministic Revenue Growth MVP; additional specialists `server/agents/financial-strategy.ts`, `server/agents/supply-chain.ts`, `server/agents/business-strategy.ts` and `server/agents/ai-director.ts` are available in this branch. route `GET /api/v1/agentic/revenue-growth/opportunities` in `server/app.ts`. Existing backend handles authorization, tenant scope, audit and source availability. Do not bypass those guards.

`src/` hosts the existing React ERP/BI/Copilot app on port 8443; `dashboards/agentic-ai/` is a separate React frontend.

## Checks after changes

```bash
npm ci
npm run typecheck
npm run agentic:typecheck
npm run agentic:build
npx vitest run server/analytics-platform.test.ts server/agents/revenue-growth.test.ts server/agents/revenue-growth.api.test.ts server/agents/agentic-suite.test.ts server/agents/agentic-suite.api.test.ts
npx playwright test --config dashboards/agentic-ai/playwright.config.ts
```

Keep all generated files, browser profiles, tokens and company records out of Git. Do not merge automatically when CI fails. Keep write-back functionality disabled until permissions, human approval and real ERP integration are verified.

## Portal integration rules

See [docs/PLATFORM_INTEGRATION.md](docs/PLATFORM_INTEGRATION.md). Keep BI/DS and Agentic behind one origin when testing shared sessions. Never copy bearer tokens into URLs or postMessages, and do not replace the scoped analytics contract with unaudited CSV totals. Use both server API tests and browser filter-change reconciliation tests when editing agency/period behavior.

## Advanced Agentic workflows

- The new durable workflow lives in `server/agents/workspace.ts` and `server/agents/workspace-api.ts`, mounted in `server/app.ts`. Database migration: `008_agentic_workspace.sql` (PostgreSQL RLS).
- Run `npm run agentic:worker` with `DATABASE_URL` to schedule persisted in-app due reminders; never claim email/push delivery.
- Connected UI: `dashboards/agentic-ai/src/AdvancedWorkspace.tsx`. Older disconnected screens remain demos only.
- Real conversations require an explicitly configured LLM provider. Never treat the built-in mock as a real conversation, persist credentials in the browser, or allow the LLM to invoke arbitrary ERP actions.
- Reviews enforce maker/checker separation and expected-version compare-and-set. An approved recommendation remains a reviewed dossier only; ERP write-back is disabled.
- Validate with `npx vitest run server/agents/workspace.api.test.ts` and `npx playwright test --config dashboards/agentic-ai/playwright.config.ts`. With `TEST_DATABASE_URL` pointing to a disposable PostgreSQL database, also run `npx vitest run server/agents/workspace.pg.test.ts`.
- See `docs/agentic/ADVANCED_WORKFLOWS.md` for operational setup, caveats and test accounts.

## Container stack and database roles

- `Dockerfile` (targets `runtime` and `proxy`), `docker-compose.yml`, `deploy/` and `.github/workflows/container-smoke.yml` were written on 2026-12-30 on a workstation without Docker. Until the `container-smoke` job has passed on a commit, describe them as "not executed"; never claim the stack was started locally. See `DEPLOYMENT_GUIDE.md`.
- `.dockerignore` is an allow-list. A new top-level directory needed by a build must be added to it; `evidence/`, `data/`, `reports/`, `.env` and `Database/extractions/` (except `demonstration/`) must stay out of every image.
- The API and the worker connect with an unprivileged login role that is a member of `ai_negoce_app` (`scripts/provision-app-role.ts`); only migrations and backups use the owner role. In production `server/db-role-check.ts` refuses a `SUPERUSER` or `BYPASSRLS` connection role. Do not weaken that check, and keep every tenant query inside the store's tenant transaction. Validate with `npx vitest run server/db-role-check.test.ts`. See `docs/SECURITY_MODEL.md`.
- Regenerate `docs/API_ROUTES.md` with `node scripts/gen-api-routes.mjs` after any change to route registration or guards.
- Forecast admission thresholds live in `server/ds-policy.ts` and are unvalidated policy parameters; describe them as such (`docs/DATA_SCIENCE_FORECAST_POLICY.md`).
- Decisions only the owner can take are listed in `docs/audit/DECISIONS_EN_ATTENTE.md`; do not settle them in code or documentation.
