# AI-NÉGOCE Intelligence Suite — Plateformes BI, Data Science & Agentic AI

AI extension for an ERP, developed at ZEN Groupe. It brings an AI copilot, business intelligence and smart OCR into one interface connected to a secured API.

**Status:** in progress. External integrations stay disabled until they are configured and verified.

| Part | Technologies |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| API | Node.js, Express |
| Database | PostgreSQL |
| Security | OIDC/JWT, server-side permissions, audit log |

## Documentation (français)

Cette branche regroupe **trois espaces reliés** dans un seul dépôt Git : BI 360 Enterprise (React), Data Science (HTML/JavaScript) et Agentic AI (React), ainsi que le backend ERP/Copilot existant. Les trois plateformes partagent une session sandbox, un snapshot analytique gouverné et les filtres agence/période. Les domaines non couverts affichent N/D ; aucune connexion à l'ERP LAI réel n'est déclarée.

Interface React conservée et reliée à une API Express sécurisée. La fondation V1 inclut OIDC/JWT, permissions serveur, périmètres agence, PostgreSQL, audit, conversations persistantes et adaptateurs OCR/ERP. Les intégrations externes restent désactivées tant qu’elles ne sont pas configurées et vérifiées.

## Base de données commune pour trois dashboards

Le mode `UNIFIED_ANALYTICS_SOURCE=postgres` utilise un snapshot PostgreSQL versionné et les mêmes filtres dans BI, DS et Agentic, sans ERP LAI connecté. Consulter [le guide PostgreSQL](docs/UNIFIED_POSTGRES_DEMO.md) pour initialiser les données et tester les cinq agents.

## Démonstration client Phase 2 — sources IAINEG pseudonymisées

Mode optionnel : `DEMO_DATA_SOURCE=extractions` (uniquement local-dev ou test). Le backend utilise alors le journal de `Database/extractions/` pour les KPI partagés BI / Data Science / Agentic, **exclusivement en TND**. Le journal contient aussi EUR et USD, **jamais additionnés** au TND. Les coûts par facture, échéances individuelles et PMP sont absents : aucune marge ou valorisation fictive n'est inventée dans la source gouvernée.

Les compléments *100 % synthétiques* « livraisons fournisseurs » et « trésorerie » restent des maquettes isolées sous `Database/extractions/demonstration`. Ils ne servent ni à calculer les KPI du snapshot ni à entraîner un modèle.

Avant la réunion, lancer `npm run demo:database:audit` et consulter le **[guide Phase 2 — démonstration client](docs/PHASE2_DATABASE_DEMO.md)** (commandes PowerShell, limites, preuves, tests).

## Contenu du dépôt

- [`dashboards/bi-360/`](dashboards/bi-360/) — **BI 360 Enterprise React**, huit modules analytiques et KPI interactifs connectés au snapshot partagé.
- [`dashboards/data-science/`](dashboards/data-science/) — analyses serveur gouvernées, suivi commercial, prévisions pilotes et qualité des données.
- [`dashboards/agentic-ai/`](dashboards/agentic-ai/) — **Agentic Command Center React**, missions, quatre spécialistes, AI Director, décisions, alertes, audit et connexions.

- [`server/agents/revenue-growth.ts`](server/agents/revenue-growth.ts) — premier moteur Revenue Growth ; autres moteurs métier et AI Director dans `server/agents/`, avec APIs gouvernées dans `server/app.ts`.
- [`server/`](server/) et [`migrations/`](migrations/) — backend Express, règles d'authentification, stockage et routes API.
- [`docs/`](docs/) — audit, rapport, plans fonctionnels et plan de l’application.
- [`data/`](data/) — dictionnaires, catalogues, mappings et extractions.
- [`evidence/`](evidence/) — preuves d’audit, captures d’exploration et revues
  visuelles.
- [`tools/`](tools/) — scripts PowerShell utilisés pour les captures et la
  maintenance du prototype.

## Lancer les trois applications avec une session et des filtres partagés

**Point d'entrée recommandé : http://127.0.0.1:8444**. Le portail React sert BI 360 Enterprise sur /platform/bi/ (serveur React interne) et Data Science sur /platform/ds/, sous la même origine. Le frontend utilise le proxy /api vers Express localhost:3001.

Depuis la racine du dépôt (sandbox local seulement) :

~~~bash
npm ci
# Configurer AUTH_MODE=local-dev et HOST=127.0.0.1 dans l'environnement local
npm run dev:api
~~~

Dans un autre terminal :

~~~bash
npm run agentic:dev
~~~

Ouvrir le Command Center, cliquer **Plateformes BI / DS**, puis **Connecter la session sandbox**. Le sélecteur agence/période est unique. BI 360, Data Science et Agentic affichent le même snapshotId et les mêmes KPI communs ; le jeton reste uniquement en mémoire dans le parent React. Les détails non couverts restent N/D.

**Maquettes isolées** : les scénarios 100 % fictifs sous `/platform/bi-demo/` restent séparés du BI 360 connecté et ne sont pas utilisés comme source de KPI.

Tests :

~~~bash
npm run typecheck
npm run agentic:typecheck
npm run agentic:build
npx vitest run server/analytics-platform.test.ts
npx playwright test --config dashboards/agentic-ai/playwright.config.ts
~~~

La session locale n'est pas un SSO production ; Data Science n'a aucun modèle serveur validé ; les rapports des 4 Agents sont encore indépendants du filtre historique de période, et l'ERP LAI réel reste à intégrer. Les décisions et notifications de démonstration n'écrivent aucune donnée ERP.

Voir [le guide d'intégration technique](docs/PLATFORM_INTEGRATION.md) et [les Agents read-only](docs/agentic/ai-director-specialists-mvp.md).

## Agentic avancé — missions, notifications, approbations et vrai chat

**En session connectée**, les pages Agentic utilisent le backend au lieu des données de maquette. Les missions, messages et approbations sont durables **avec PostgreSQL uniquement** ; sans DATABASE_URL, l'état est provisoire et la plateforme le signale.

Pour activer cette partie en local, appliquer la nouvelle migration 008 avec `npm run migrate`, lancer `npm run dev:api`, `npm run agentic:dev`, et démarrer **`npm run agentic:worker`** pour les rappels d'échéance en application. Le chat conversationnel nécessite une **clé GEMINI_API_KEY réelle côté serveur** et un modèle disponible. Sans clé, le service répond explicitement 503, sans inventer une réponse. Les approbations ne déclenchent **aucune** écriture ERP.

Documentation de déploiement et de sécurité : [Agentic avancé — workflows et conversations](docs/agentic/ADVANCED_WORKFLOWS.md).

## Règles de développement — branche canonique

- Branche de travail actuelle : `feature/ai-negoce-complete-demo` ; ne pas pousser sur `main` sans demande explicite.
- Conserver les trois plateformes séparées et les relier par contrats API, jamais par duplication silencieuse de données.
- Respecter les permissions agence et organisation et la traçabilité des résultats.
- Ne pas committer d'exports réels, secrets, bases locales ou dossiers temporaires navigateur.

## Documents de référence

Pour comprendre le périmètre et les limites des données, commencer par :

1. [`docs/RAPPORT_AUDIT_BI_NEGOCE.md`](docs/RAPPORT_AUDIT_BI_NEGOCE.md)
2. [`docs/AUDIT_NEGOCE.md`](docs/AUDIT_NEGOCE.md)
3. [`docs/PLAN_WEB_APP_BI.md`](docs/PLAN_WEB_APP_BI.md)
4. [`docs/PLAN_DASHBOARDS_NEGOCE.md`](docs/PLAN_DASHBOARDS_NEGOCE.md)
5. [`data/DICTIONNAIRE_DONNEES_BI.csv`](data/DICTIONNAIRE_DONNEES_BI.csv)
6. [`Database/extractions/README.md`](Database/extractions/README.md)

## Données et statut des calculs

Les fichiers du dossier [`Database/extractions/`](Database/extractions/) sont des
extractions de démonstration anonymisées. Les indicateurs et simulations du
prototype ne doivent pas être interprétés comme des résultats certifiés tant
qu’ils n’ont pas été rapprochés avec les sources ERP et validés par LAI.

Les identifiants pseudonymisés servent uniquement aux jointures et à la
démonstration. Les opérations automatiques et les écritures dans l’ERP ne
sont pas activées dans ce dépôt.

## Confidentialité

Ne jamais ajouter au dépôt :

- des secrets, mots de passe, jetons ou fichiers d’environnement ;
- des exports bruts contenant des données nominatives ;
- des identifiants réels de clients, articles, documents ou bases de données.

Avant tout partage, vérifier les fichiers ajoutés et conserver les données de
démonstration anonymisées.
