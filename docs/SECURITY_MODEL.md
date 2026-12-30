# Modèle de sécurité — autorisations et rôles PostgreSQL

> **Matrice implémentée le 2026-12-30, à valider par le propriétaire.**
> Ce document décrit ce que le code fait à cette date, lu dans `server/permissions.ts`, `server/app.ts`, `server/auth.ts`, `server/store.ts` et `migrations/`. Il ne décrit pas une politique approuvée : `server/permissions.ts` indique lui-même que l'attribution des permissions n'est « pas encore validée par le métier ». La validation est le point (d) de [`audit/DECISIONS_EN_ATTENTE.md`](audit/DECISIONS_EN_ATTENTE.md).
> Constats d'origine : SEC-01, SEC-02, SEC-03 dans [`audit/AUDIT_COMPLET_2026-12-30.md`](audit/AUDIT_COMPLET_2026-12-30.md). Inventaire complet des routes et de leurs gardes : [`API_ROUTES.md`](API_ROUTES.md).

## 1. Deux mécanismes d'autorisation coexistent

| Mécanisme | Définition | Routes concernées au 2026-12-30 |
|---|---|---|
| Permission nommée, sans liste de rôles | `requirePermission("...")`, résolue par la table rôle → permissions de `server/permissions.ts` (y compris l'alias `bi` de `server/reporting/api.ts`) | 35 routes |
| Liste de rôles | `requireRoles(...)` de `server/auth.ts`, écrite route par route (y compris l'alias `allAgents`) | 47 routes, dont 3 vérifient aussi une permission |
| Administrateur toutes agences | `adminOnly` de `server/reporting/api.ts` (`isGlobalAdmin`) | 12 routes |
| Authentification seule ou route publique | `livez`, `readyz`, `auth/dev-session`, `me`, `platform/context` | 5 routes |

Total : 99 routes, comptées dans [`API_ROUTES.md`](API_ROUTES.md). La commande `node scripts/gen-api-routes.mjs` régénère cet inventaire et affiche ces quatre décomptes. L'audit (SEC-02) demandait un modèle unique par permissions : **seules les routes `/api/v1/bi/360/*` ont été converties** ; les 47 routes de la deuxième ligne restent sur des listes de rôles (section 4).

Les quatre rôles sont `admin`, `manager`, `accountant` et `commercial` (`Role` dans `server/auth.ts`). Le rôle et la liste d'agences viennent du jeton vérifié (`OIDC_ROLE_CLAIM`, `OIDC_AGENCIES_CLAIM`), jamais de la requête.

## 2. Matrice rôle × permission

Source : `ROLE_PERMISSIONS` dans `server/permissions.ts`. « oui » = permission accordée.

| Permission | admin | manager | accountant | commercial | Utilisation |
|---|---|---|---|---|---|
| `analytics.bi.read` | oui | oui | oui | oui | Vue d'ensemble analytique, cockpit, diagnostics, prévisions, alertes, export, reporting |
| `analytics.ds.read` | oui | oui | oui | — | Volet Data Science de la vue d'ensemble, prévisions de l'espace Agentic, mission créée depuis Data Science, section « prévision » des rapports |
| `agentic.read` | oui | oui | — | oui | Agent Revenue Growth, simulation de décision, mission depuis un signal |
| `bi.sales.read` | oui | oui | oui | oui | Module Ventes de BI 360 |
| `bi.inventory.read` | oui | oui | oui | oui | Module Stocks de BI 360 |
| `bi.profitability.read` | oui | oui | oui | — | Module Rentabilité de BI 360 |
| `bi.purchasing.read` | oui | oui | oui | — | Module Achats de BI 360 |
| `bi.finance.read` | oui | oui | oui | — | Module Finances de BI 360 |
| `documents.read` | oui | oui | oui | — | Lecture des documents Smart OCR |
| `documents.upload` | oui | oui | oui | — | Dépôt d'un document |
| `invoice.correct` | oui | oui | oui | — | Correction manuelle d'une extraction (`/documents/:id/corrections` ; la personne qui corrige ne peut pas approuver) et réouverture d'un document (`/documents/:id/reopen`) ; indicateurs `canCorrect` et `canReopen` |
| `invoice.approve` | oui | — | oui | — | Approbation d'un document |
| `mapping.approve` | oui | — | — | — | Aucune route ne l'utilise |
| `erp.integrate` | oui | — | — | — | Intégration d'un document dans le bac à sable ERP |
| `settings.manage` | oui | — | — | — | Règles financières de l'organisation |

Le commentaire de `server/permissions.ts` selon lequel `invoice.correct` et `erp.integrate` ne sont utilisées par aucune route n'est plus exact : `server/app.ts` les utilise. Seule `mapping.approve` reste sans route.

Conséquence du changement du 2026-12-30 : un `commercial` ne lit plus la rentabilité, les achats ni les finances de BI 360. Avant, les routes `/api/v1/bi/360/*` admettaient les quatre rôles.

## 3. Matrice des routes `/api/v1/bi/360/*`

Source : table `biModuleRoutes`, `BI_MODULE_PERMISSION` et routes voisines dans `server/app.ts`. Toutes ces routes passent ensuite, dans cet ordre, par `requireErpData` (source de données), `erpGuard` (bac à sable ERP : organisation désignée, jamais en production) et, pour celles qui acceptent un filtre d'agence, `agencyFilter` (403 `AGENCY_FORBIDDEN` hors périmètre, 404 `AGENCY_NOT_FOUND` pour une agence inconnue).

| Route | Permission exigée | admin | manager | accountant | commercial |
|---|---|---|---|---|---|
| `GET /api/v1/bi/360` | `analytics.bi.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/cockpit` | `analytics.bi.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/sales` | `bi.sales.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/inventory` | `bi.inventory.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/profitability` | `bi.profitability.read` | oui | oui | oui | **403** |
| `GET /api/v1/bi/360/purchases` | `bi.purchasing.read` | oui | oui | oui | **403** |
| `GET /api/v1/bi/360/finance` | `bi.finance.read` | oui | oui | oui | **403** |
| `GET /api/v1/bi/360/diagnostics` | `analytics.bi.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/forecasting` | `analytics.bi.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/alerts` | `analytics.bi.read`, puis filtre par catégorie | oui | oui | oui | partiel |
| `POST /api/v1/bi/360/alerts/:id/acknowledge` | `analytics.bi.read` | oui | oui | oui | oui |
| `GET /api/v1/bi/360/export` | `analytics.bi.read`, puis permission de chaque module exporté | oui | oui | oui | partiel |

Précisions lues dans le code :

- **Alertes.** Chaque alerte porte une catégorie, reliée à une permission par `ALERT_PERMISSION` : `margin` → `bi.profitability.read`, `receivables` → `bi.finance.read`, `stock` → `bi.inventory.read`, `purchases` → `bi.purchasing.read`, `customer` → `bi.sales.read`. Une alerte d'une catégorie non autorisée, ou d'une catégorie absente de cette table, n'est pas renvoyée ; `totalCount` et `criticalCount` sont recalculés sur la liste filtrée. Un `commercial` voit donc les alertes `stock` et `customer`.
- **Export.** `module=all` exige la permission des six modules de `BI_MODULE_PERMISSION` (cockpit, sales, profitability, purchases, inventory, finance) : un `commercial` reçoit 403 `FORBIDDEN` avec la liste des modules refusés dans `details.modules`. Il peut exporter `cockpit`, `sales` et `inventory` un par un. Chaque export est tracé (`bi.export.generated`).
- **Acquittement d'alerte.** La route ne vérifie pas que l'alerte acquittée appartient à une catégorie lisible par l'appelant : la seule garde est `analytics.bi.read`. Point à trancher lors de la validation de la matrice.
- **`diagnostics` et `forecasting`** agrègent plusieurs domaines et restent ouverts aux quatre rôles : choix écrit dans le commentaire de `server/permissions.ts`, non validé.

Ce qui a été vérifié : la matrice ci-dessus est une lecture du code. Les tests d'autorisation de ces routes appartiennent aux fichiers de test de l'API (`server/security-hardening.api.test.ts`, `server/app.test.ts`) ; ils n'ont pas été relancés pour la rédaction de ce document.

## 4. Routes encore gardées par des listes de rôles

| Groupe | Routes | Rôles admis |
|---|---|---|
| `GET /api/v1/demo/database/quality` | 1 | admin |
| Tableau de bord et lecture du bac à sable ERP (`/dashboard`, `/erp/pages/:module`, `/erp/lookups`) | 3 | les quatre rôles |
| Écritures du bac à sable ERP | 5 | `sales-invoices` : admin, manager, commercial ; `purchase-orders`, `purchase-orders/:id/receive`, `stock-movements` : admin, manager ; `payments` : admin, manager, accountant |
| Copilot et conversations | 10 | les quatre rôles |
| Agents spécialisés | 4 | `financial-strategy` : admin, manager, accountant ; `supply-chain`, `business-strategy`, `ai-director` : admin, manager |
| Espace de travail Agentic | 24 | `allAgents` (les quatre rôles) pour l'état, les missions, les prévisions, les actions, les notifications, le brief et le chat — deux de ces routes exigent en plus `analytics.ds.read` ; admin et manager pour approbations et signaux ; admin seul pour `signals/policy` (écriture) et `signals/scan` |

Dans l'espace de travail Agentic, l'accès à un agent donné est en plus filtré dans le gestionnaire (`agentAllowed` dans `server/agents/workspace-api.ts`). Le détail route par route est dans [`API_ROUTES.md`](API_ROUTES.md).

## 5. Séparation des tâches

| Règle | Réponse en cas de refus | Emplacement |
|---|---|---|
| Le déposant d'un document ne peut pas l'approuver | 403 `SELF_APPROVAL_FORBIDDEN` | `POST /api/v1/documents/:id/approve`, `server/app.ts` |
| Les règles financières sont enregistrées par un utilisateur puis validées, sans modification, par un autre | 403 `SECOND_APPROVER_REQUIRED`, `details.reason` = `no_saved_rules`, `same_user` ou `content_changed` | `PUT /api/v1/settings/financial-rules`, `server/app.ts` |
| Une recommandation Agentic est relue par un autre acteur que son créateur, avec `expectedVersion` | 403 ou 409 `VERSION_CONFLICT` | `server/agents/workspace.ts`, `workspace-api.ts` |

Les deux premières règles n'ont de sens qu'avec au moins deux comptes habilités : une organisation qui n'a qu'un administrateur ne peut pas marquer ses règles financières comme vérifiées.

## 6. Isolation des organisations dans PostgreSQL

### Rôles

| Rôle | Origine | Usage | Attributs |
|---|---|---|---|
| Propriétaire (`ai_negoce` dans la pile de conteneurs) | `POSTGRES_USER` de l'image, ou `initdb -U` du lanceur local | Migrations (`scripts/migrate.ts`), administration (`scripts/org.ts`), sauvegardes | Superutilisateur : ignore la RLS |
| `ai_negoce_app` | Migration `002_tenancy.sql` | Cible de `SET LOCAL ROLE` dans chaque transaction d'organisation ; aucune connexion directe | `NOLOGIN` ; droits de table accordés par les migrations 002 à 009 ; `SELECT` seul sur `organizations` ; `SELECT, INSERT` sur `audit_logs` |
| Rôle de connexion (`ai_negoce_login` dans la pile) | `scripts/provision-app-role.ts`, lancé par le service `migrate` | Connexion de l'API et du worker | `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`, membre de `ai_negoce_app` |

### Mécanisme

- Les tables d'organisation ont `ENABLE` et `FORCE ROW LEVEL SECURITY` avec la politique `organization_id = current_setting('app.organization_id', true)`.
- `PostgresStore.tenantTx` (`server/store.ts`) ouvre une transaction, exécute `SET LOCAL ROLE ai_negoce_app`, fixe `app.organization_id`, puis exécute les requêtes.
- Deux requêtes de `server/store.ts` s'exécutent hors de cette transaction, avec le rôle de connexion : `getOrganization` (lecture du registre `organizations`) et `ensureOrganization` (insertion, appelée seulement en `AUTH_MODE=local-dev`). Avec le rôle de connexion sans privilège, la première fonctionne par héritage des droits de `ai_negoce_app` ; la seconde serait refusée, ce qui est le comportement voulu hors développement.

### Contrôle au démarrage (SEC-01)

`server/db-role-check.ts`, appelé par `server/index.ts` lorsque `DATABASE_URL` est définie, lit `current_user`, `rolsuper`, `rolbypassrls` et l'appartenance à `ai_negoce_app`.

| Situation | `NODE_ENV=production` | Autres environnements |
|---|---|---|
| Rôle `SUPERUSER` ou `BYPASSRLS` | Refus de démarrer, message `[database]` nommant le rôle | Une ligne d'avertissement, démarrage normal |
| Rôle non membre de `ai_negoce_app` | Refus de démarrer | Une ligne d'avertissement |
| `ai_negoce_app` absent (migrations non appliquées) | Avertissement | Avertissement |
| Rôle illisible (base injoignable, TLS refusé) | Refus de démarrer | Une ligne d'avertissement |
| Rôle restreint, membre de `ai_negoce_app` | Démarrage, aucun message | Démarrage, aucun message |

Hors production, le contrôle ne retarde pas l'ouverture du port et ne bloque rien : le lanceur local (`scripts/launch.mjs`) crée son PostgreSQL avec un rôle superutilisateur et continue de fonctionner, avec une ligne d'avertissement.

### Ce qui a été vérifié, et comment

Exécuté le 2026-12-30 sur un PostgreSQL 17.12 temporaire (binaires portables du lanceur, grappe créée puis arrêtée pour l'essai, distincte de la base locale) :

- les dix migrations appliquées avec le rôle propriétaire, puis `scripts/provision-app-role.ts` deux fois de suite ;
- avec le rôle de connexion : une organisation ne lit pas les lignes d'audit d'une autre ; une requête émise **hors** transaction d'organisation ne voit aucune ligne de `audit_logs` (le superutilisateur en voit deux) ; `INSERT` dans `organizations`, `DELETE` dans `audit_logs`, lecture de `schema_migrations` et `CREATE TABLE` sont refusés (`42501`) ;
- l'API lancée avec `NODE_ENV=production` refuse de démarrer avec le rôle propriétaire (code de sortie 1) et démarre avec le rôle de connexion (`livez` 200, `me` 401 sans jeton) ;
- le worker : `listActiveOrganizationIds` et `isActiveSyntheticOrganization` (`server/agents/workspace-worker-core.ts`) répondent correctement avec le rôle de connexion. Un rôle sans privilège membre de `ai_negoce_app` lui suffit ;
- les cinq fichiers `*.pg.test.ts` (33 tests) réussissent sur cette base, **avec le rôle propriétaire** : ils créent leur propre schéma, ce que le rôle de connexion ne peut pas faire.

Non vérifié : la même séquence dans les conteneurs (Docker absent du poste) ; les tests PostgreSQL exécutés avec le rôle de connexion ; le worker complet (`workspace-worker.ts`) en fonctionnement continu avec ce rôle.

### Limites

- Le worker n'appelle pas le contrôle au démarrage : seul `server/index.ts` le fait. `server/agents/workspace-worker.ts` peut appeler `verifyConnectionRole` de la même façon.
- Le rôle propriétaire reste superutilisateur (choix de l'image PostgreSQL). L'audit recommandait trois rôles distincts ; le rôle de migration n'est pas restreint.
- `scripts/migrate.ts` et `scripts/org.ts` se connectent sans TLS explicite ; `server/store.ts` exige un certificat vérifié en production, contourné dans la pile par `sslmode=disable` (voir [`../DEPLOYMENT_GUIDE.md`](../DEPLOYMENT_GUIDE.md)).

## 7. Autres durcissements du 2026-12-30

Détail des variables dans [`CONFIGURATION.md`](CONFIGURATION.md) ; détail des réponses dans [`../API_DOCUMENTATION.md`](../API_DOCUMENTATION.md).

- Limitation de débit par identité authentifiée, par adresse avant authentification ; budgets distincts pour le dépôt de documents et pour Copilot ; adresse du client prise sur la connexion sauf si `TRUST_PROXY` déclare des proxys.
- OIDC : liste d'algorithmes asymétriques (`OIDC_ALGORITHMS`), `exp` obligatoire, noms de revendications configurables.
- Bac à sable ERP inaccessible en production (`ERP_SANDBOX_DISABLED`) ; écritures idempotentes sur demande (`Idempotency-Key`).
- Noms de tiers remplacés par des alias avant tout appel à un fournisseur de modèle de langage (`server/agents/pseudonymize.ts`).
