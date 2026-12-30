# Inventaire des routes de l'API

> **Fichier généré, ne pas le modifier à la main.** Commande : `node scripts/gen-api-routes.mjs`.
>
> **Extrait du code le 2026-12-30** par lecture de l'arbre de travail de la branche `fix/audit-2026-12-30`, à partir de trois fichiers : `server/app.ts`, `server/agents/workspace-api.ts` et `server/reporting/api.ts` (les deux derniers sont montés par `registerAgenticWorkspaceRoutes` et `registerReportingRoutes` dans `server/app.ts`). Aucun autre fichier de `server/` n'enregistre de route.
>
> **Les colonnes d'autorisation doivent être régénérées après toute modification de ces fichiers.** L'extraction lit l'arbre de travail, modifications non validées comprises ; les numéros de ligne sont ceux du jour de l'extraction. Ce document recopie les gardes telles qu'elles sont écrites à l'enregistrement de la route ; il ne prouve pas leur comportement et ne remplace pas les tests d'autorisation.
>
> Ce document complète `API_DOCUMENTATION.md`, qui ne décrit qu'une partie des routes, avec leur corps de requête, et [SECURITY_MODEL.md](SECURITY_MODEL.md), qui explique la matrice des permissions. Constat d'origine : DOC-01 dans [audit/AUDIT_COMPLET_2026-12-30.md](audit/AUDIT_COMPLET_2026-12-30.md).

Total : **99 routes** (GET 54, POST 35, PATCH 1, DELETE 4, PUT 5).

## Règles communes (lues dans `server/app.ts`)

- Toutes les routes sont sous `/api/` et passent par le limiteur de débit (`RATE_LIMIT_PER_MINUTE`).
- `GET /api/v1/livez`, `GET /api/v1/readyz` et `POST /api/v1/auth/dev-session` sont enregistrées **avant** `app.use("/api/v1", auth.middleware)` : elles ne demandent pas de jeton. Toutes les autres routes sont enregistrées après et exigent `Authorization: Bearer <jeton>`.
- `POST /api/v1/auth/dev-session` et le filtre `localOnly()` ne sont enregistrés que lorsque le mode d'authentification est `local-dev`.
- Une route sans garde dans la colonne « Gardes à l'enregistrement » n'a donc que l'authentification commune ; cela ne signifie pas qu'elle soit publique.
- Toute adresse `/api/*` non enregistrée répond 404 `NOT_FOUND`.

## Lexique des gardes

| Nom dans le code | Définition lue | Fichier |
|---|---|---|
| `requireRoles(...)` | Liste de rôles admis | `server/auth.ts` |
| `requirePermission("...")` | Permission nommée, résolue par la matrice rôle → permissions | `server/permissions.ts` |
| `requireErpData` | Garde de source de données. Refus lus dans son corps : 403 `ERP_SOURCE_UNAVAILABLE` hors de l'organisation bac à sable (`sandboxTenant`) ; 503 `ERP_UNAVAILABLE` ; 403 `ANALYTICS_DEMO_ONLY` ; 503 `ANALYTICS_NOT_SEEDED` | `server/app.ts` |
| `erpGuard` | Garde du bac à sable ERP SQLite. Refus lus dans son corps : 403 `ERP_SOURCE_UNAVAILABLE` hors de l'organisation bac à sable (`sandboxTenant`) ; 403 `ERP_SANDBOX_DISABLED` ; 503 `DATABASE_UNAVAILABLE` | `server/app.ts` |
| `allAgents` | `requireRoles("admin","manager","commercial","accountant")` | `server/agents/workspace-api.ts` |
| `bi` | `requirePermission("analytics.bi.read")` | `server/reporting/api.ts` |
| `adminOnly` | `isGlobalAdmin(...)`, sinon 403 « Administrateur toutes agences requis » | `server/reporting/api.ts` |
| `sandboxOnly` | Jeu synthétique, hors production, organisation bac à sable ; sinon 403 `SANDBOX_ONLY` | `server/reporting/api.ts` |
| `upload.single("file")` | Réception du fichier (multer), pas une autorisation | `server/app.ts` |
| `BI_MODULE_PERMISSION.<module>` | Table module → permission, lue le jour de l'extraction : cockpit → `analytics.bi.read` ; sales → `bi.sales.read` ; profitability → `bi.profitability.read` ; purchases → `bi.purchasing.read` ; inventory → `bi.inventory.read` ; finance → `bi.finance.read` | `server/permissions.ts` |

La colonne « Contrôles dans le gestionnaire » liste les appels `scopedAgencies`, `agencyFilter`, `hasPermission`, `canSection`, `isGlobalAdmin` et `sandboxTenant` trouvés dans le corps du gestionnaire. Elle est produite par recherche de texte : un tiret signifie que la recherche n'a rien trouvé dans le corps du gestionnaire, non que le contrôle est absent. `server/agents/workspace-api.ts` calcule par exemple le périmètre d'agence dans une fonction auxiliaire (`scope`), invisible ici.

## Santé, session et contexte

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/livez` | — | — | `server/app.ts:257` |
| GET | `/api/v1/readyz` | — | — | `server/app.ts:258` |
| POST | `/api/v1/auth/dev-session` | — | — | `server/app.ts:289` |
| GET | `/api/v1/me` | — | `permissionsForRole` | `server/app.ts:436` |
| GET | `/api/v1/platform/context` | — | `sandboxTenant` | `server/app.ts:542` |

## Analytique gouvernée (contrat partagé BI / Data Science / Agentic)

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/demo/database/quality` | `requireRoles("admin")`, `requireErpData` | — | `server/app.ts:527` |
| GET | `/api/v1/analytics/overview` | `requirePermission("analytics.bi.read")`, `requireErpData` | `agencyFilter` | `server/app.ts:553` |
| GET | `/api/v1/bi/overview` | `requirePermission("analytics.bi.read")`, `requireErpData` | `agencyFilter` | `server/app.ts:587` |

## BI 360 de l'application historique (`server/bi/`)

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/bi/360` | `requirePermission("analytics.bi.read")`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:757` |
| GET | `/api/v1/bi/360/cockpit` | `requirePermission(BI_MODULE_PERMISSION.cockpit)`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/sales` | `requirePermission(BI_MODULE_PERMISSION.sales)`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/profitability` | `requirePermission(BI_MODULE_PERMISSION.profitability)`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/purchases` | `requirePermission(BI_MODULE_PERMISSION.purchases)`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/inventory` | `requirePermission(BI_MODULE_PERMISSION.inventory)`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/finance` | `requirePermission(BI_MODULE_PERMISSION.finance)`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/diagnostics` | `requirePermission("analytics.bi.read")`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/forecasting` | `requirePermission("analytics.bi.read")`, `requireErpData`, `erpGuard` | `agencyFilter` | `server/app.ts:800` |
| GET | `/api/v1/bi/360/alerts` | `requirePermission("analytics.bi.read")`, `requireErpData`, `erpGuard` | `scopedAgencies`, `hasPermission` | `server/app.ts:822` |
| POST | `/api/v1/bi/360/alerts/:id/acknowledge` | `requirePermission("analytics.bi.read")`, `requireErpData`, `erpGuard` | `scopedAgencies`, `hasPermission` | `server/app.ts:845` |
| GET | `/api/v1/bi/360/export` | `requirePermission("analytics.bi.read")`, `requireErpData`, `erpGuard` | `hasPermission`, `agencyFilter` | `server/app.ts:874` |

## Application historique : tableau de bord et ERP bac à sable

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/dashboard` | `requireRoles("admin", "manager", "accountant", "commercial")`, `requireErpData` | `agencyFilter` | `server/app.ts:614` |
| GET | `/api/v1/erp/pages/:module` | `requireRoles("admin", "manager", "accountant", "commercial")`, `erpGuard` | `agencyFilter` | `server/app.ts:712` |
| GET | `/api/v1/erp/lookups` | `requireRoles("admin", "manager", "accountant", "commercial")`, `erpGuard` | `scopedAgencies` | `server/app.ts:726` |
| POST | `/api/v1/erp/sales-invoices` | `requireRoles("admin", "manager", "commercial")`, `erpGuard` | — | `server/app.ts:920` |
| POST | `/api/v1/erp/purchase-orders` | `requireRoles("admin", "manager")`, `erpGuard` | — | `server/app.ts:926` |
| POST | `/api/v1/erp/purchase-orders/:id/receive` | `requireRoles("admin", "manager")`, `erpGuard` | — | `server/app.ts:932` |
| POST | `/api/v1/erp/stock-movements` | `requireRoles("admin", "manager")`, `erpGuard` | — | `server/app.ts:942` |
| POST | `/api/v1/erp/payments` | `requireRoles("admin", "manager", "accountant")`, `erpGuard` | — | `server/app.ts:948` |

## Copilot et conversations

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/conversations` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:954` |
| POST | `/api/v1/conversations` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:966` |
| GET | `/api/v1/conversations/:id` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:990` |
| PATCH | `/api/v1/conversations/:id` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:1003` |
| DELETE | `/api/v1/conversations/:id` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:1030` |
| GET | `/api/v1/copilot/preferences` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:1051` |
| PUT | `/api/v1/copilot/preferences` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:1059` |
| DELETE | `/api/v1/copilot/preferences` | `requireRoles("admin", "manager", "accountant", "commercial")` | — | `server/app.ts:1078` |
| POST | `/api/v1/copilot/query` | `requireRoles("admin", "manager", "accountant", "commercial")`, `copilotLimiter`, `requireErpData` | `agencyFilter` | `server/app.ts:1244` |
| POST | `/api/v1/copilot/query/stream` | `requireRoles("admin", "manager", "accountant", "commercial")`, `copilotLimiter`, `requireErpData` | `agencyFilter` | `server/app.ts:1328` |

## Agents spécialisés (lecture seule)

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| POST | `/api/v1/agentic/simulations/explain` | `requirePermission("agentic.read")`, `requireErpData` | `scopedAgencies` | `server/app.ts:496` |
| GET | `/api/v1/agentic/financial-strategy/analysis` | `requireRoles("admin", "manager", "accountant")`, `requireErpData` | `agencyFilter` | `server/app.ts:1119` |
| GET | `/api/v1/agentic/supply-chain/recommendations` | `requireRoles("admin", "manager")`, `requireErpData` | `agencyFilter` | `server/app.ts:1119` |
| GET | `/api/v1/agentic/business-strategy/scenarios` | `requireRoles("admin", "manager")`, `requireErpData` | `agencyFilter` | `server/app.ts:1119` |
| POST | `/api/v1/agentic/ai-director/investigate` | `requireRoles("admin", "manager")`, `requireErpData` | `agencyFilter` | `server/app.ts:1145` |
| GET | `/api/v1/agentic/revenue-growth/opportunities` | `requirePermission("agentic.read")`, `requireErpData` | `agencyFilter` | `server/app.ts:1187` |

## Espace de travail Agentic (missions, approbations, signaux, chat)

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/agentic/workspace/usage` | `allAgents` | — | `server/agents/workspace-api.ts:177` |
| GET | `/api/v1/agentic/workspace/status` | `allAgents` | — | `server/agents/workspace-api.ts:185` |
| GET | `/api/v1/agentic/workspace/missions` | `allAgents` | — | `server/agents/workspace-api.ts:200` |
| POST | `/api/v1/agentic/workspace/missions` | `allAgents` | — | `server/agents/workspace-api.ts:204` |
| POST | `/api/v1/agentic/workspace/missions/from-data-science` | `allAgents`, `requirePermission("analytics.ds.read")`, `requirePermission("agentic.read")`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:224` |
| POST | `/api/v1/agentic/workspace/missions/:id/cancel` | `allAgents` | — | `server/agents/workspace-api.ts:256` |
| GET | `/api/v1/agentic/workspace/missions/:id/plan` | `allAgents`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:272` |
| POST | `/api/v1/agentic/workspace/missions/:id/run` | `allAgents`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:286` |
| GET | `/api/v1/agentic/workspace/approvals` | `requireRoles("admin","manager")` | — | `server/agents/workspace-api.ts:380` |
| POST | `/api/v1/agentic/workspace/approvals/:id/review` | `requireRoles("admin","manager")`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:384` |
| GET | `/api/v1/agentic/workspace/predictions` | `allAgents`, `requirePermission("analytics.ds.read")`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:424` |
| GET | `/api/v1/agentic/workspace/signals/policy` | `requireRoles("admin","manager")` | — | `server/agents/workspace-api.ts:438` |
| PUT | `/api/v1/agentic/workspace/signals/policy` | `requireRoles("admin")` | — | `server/agents/workspace-api.ts:442` |
| GET | `/api/v1/agentic/workspace/signals` | `requireRoles("admin","manager")` | — | `server/agents/workspace-api.ts:457` |
| POST | `/api/v1/agentic/workspace/signals/scan` | `requireRoles("admin")`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:463` |
| POST | `/api/v1/agentic/workspace/signals/:id/mission` | `requireRoles("admin","manager")`, `requirePermission("agentic.read")`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:470` |
| POST | `/api/v1/agentic/workspace/signals/:id/acknowledge` | `requireRoles("admin","manager")` | — | `server/agents/workspace-api.ts:480` |
| GET | `/api/v1/agentic/workspace/actions` | `allAgents` | — | `server/agents/workspace-api.ts:489` |
| GET | `/api/v1/agentic/workspace/actions/:id/export` | `allAgents`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:493` |
| GET | `/api/v1/agentic/workspace/notifications` | `allAgents` | — | `server/agents/workspace-api.ts:518` |
| POST | `/api/v1/agentic/workspace/notifications/:id/read` | `allAgents` | — | `server/agents/workspace-api.ts:523` |
| GET | `/api/v1/agentic/workspace/brief/:agent` | `allAgents`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:533` |
| GET | `/api/v1/agentic/workspace/chat/:agent` | `allAgents` | — | `server/agents/workspace-api.ts:549` |
| POST | `/api/v1/agentic/workspace/chat/:agent` | `allAgents`, `deps.requireErpData` | — | `server/agents/workspace-api.ts:561` |

## Documents (Smart OCR) et règles financières

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| POST | `/api/v1/documents` | `requirePermission("documents.upload")`, `uploadLimiter`, `upload.single("file")` | `scopedAgencies`, `sandboxTenant` | `server/app.ts:1431` |
| GET | `/api/v1/documents` | `requirePermission("documents.read")` | `scopedAgencies`, `sandboxTenant` | `server/app.ts:1560` |
| GET | `/api/v1/documents/:id` | `requirePermission("documents.read")` | `scopedAgencies`, `sandboxTenant` | `server/app.ts:1588` |
| POST | `/api/v1/documents/:id/retry` | `requirePermission("documents.upload")`, `uploadLimiter` | `scopedAgencies` | `server/app.ts:1627` |
| GET | `/api/v1/documents/:id/validation` | `requirePermission("documents.read")` | `scopedAgencies` | `server/app.ts:1654` |
| GET | `/api/v1/documents/:id/history` | `requirePermission("documents.read")` | `scopedAgencies` | `server/app.ts:1669` |
| POST | `/api/v1/documents/:id/reject` | `requirePermission("invoice.approve")` | `scopedAgencies` | `server/app.ts:1680` |
| POST | `/api/v1/documents/:id/reopen` | `requirePermission("invoice.correct")` | `scopedAgencies` | `server/app.ts:1697` |
| POST | `/api/v1/documents/:id/corrections` | `requirePermission("invoice.correct")` | `scopedAgencies`, `sandboxTenant` | `server/app.ts:1714` |
| GET | `/api/v1/documents/:id/file` | `requirePermission("documents.read")` | `scopedAgencies` | `server/app.ts:1755` |
| POST | `/api/v1/documents/:id/approve` | `requirePermission("invoice.approve")` | `scopedAgencies` | `server/app.ts:1789` |
| POST | `/api/v1/documents/:id/purchases` | `requirePermission("erp.integrate")`, `erpGuard` | `scopedAgencies` | `server/app.ts:1880` |
| GET | `/api/v1/settings/financial-rules` | `requirePermission("documents.read")` | — | `server/app.ts:1924` |
| PUT | `/api/v1/settings/financial-rules` | `requirePermission("settings.manage")` | — | `server/app.ts:1934` |

## Reporting

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/reporting/context` | `bi` | `canSection`, `isGlobalAdmin` | `server/reporting/api.ts:48` |
| GET | `/api/v1/reporting/reports` | `bi` | `isGlobalAdmin` | `server/reporting/api.ts:54` |
| POST | `/api/v1/reporting/reports` | `bi`, `deps.requireErpData` | `scopedAgencies`, `canSection` | `server/reporting/api.ts:58` |
| GET | `/api/v1/reporting/reports/:id/:format` | `bi` | — | `server/reporting/api.ts:68` |
| DELETE | `/api/v1/reporting/reports/:id` | `bi` | — | `server/reporting/api.ts:77` |
| POST | `/api/v1/reporting/reports/:id/email` | `adminOnly`, `sandboxOnly` | — | `server/reporting/api.ts:81` |
| GET | `/api/v1/reporting/schedules` | `adminOnly` | — | `server/reporting/api.ts:88` |
| POST | `/api/v1/reporting/schedules` | `adminOnly`, `sandboxOnly`, `deps.requireErpData` | — | `server/reporting/api.ts:100` |
| PUT | `/api/v1/reporting/schedules/:id` | `adminOnly`, `sandboxOnly`, `deps.requireErpData` | — | `server/reporting/api.ts:101` |
| POST | `/api/v1/reporting/schedules/:id/pause` | `adminOnly` | — | `server/reporting/api.ts:102` |
| DELETE | `/api/v1/reporting/schedules/:id` | `adminOnly` | — | `server/reporting/api.ts:106` |

## Administration

| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |
|---|---|---|---|---|
| GET | `/api/v1/administration` | `adminOnly` | `permissionsForRole` | `server/reporting/api.ts:110` |
| PUT | `/api/v1/administration/llm-policy` | `adminOnly` | — | `server/reporting/api.ts:118` |
| GET | `/api/v1/administration/source` | `adminOnly`, `deps.requireErpData` | — | `server/reporting/api.ts:123` |
| GET | `/api/v1/administration/configuration` | `adminOnly` | — | `server/reporting/api.ts:129` |
| POST | `/api/v1/administration/configuration/preview` | `adminOnly` | — | `server/reporting/api.ts:134` |
| POST | `/api/v1/administration/configuration/restore` | `adminOnly` | — | `server/reporting/api.ts:140` |

## Méthode de régénération

Commande, depuis la racine du dépôt : `node scripts/gen-api-routes.mjs`. Le script (`scripts/gen-api-routes.mjs`) ne lit que du texte, n'exécute aucun code du serveur et n'a besoin d'aucune base de données.

L'inventaire est produit par lecture de texte : recherche de chaque appel `app.get|post|put|patch|delete(` dans les trois fichiers, premier argument pris comme chemin, arguments intermédiaires pris comme gardes, dernier argument pris comme gestionnaire. Les routes enregistrées dans une boucle (`agentHandlers` et `biModuleRoutes` dans `server/app.ts`) sont développées à partir de leur table ; pour elles, la ligne citée est celle de la boucle. Le script s'arrête avec une erreur s'il ne retrouve plus une constante de préfixe, une table de boucle ou le corps d'une garde. Aucun contrôle en intégration continue ne compare encore ce fichier au code : le constat DOC-01 de l'audit le recommande.
