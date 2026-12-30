# AI-NÉGOCE Intelligence Suite

Dépôt de la suite AI-NÉGOCE : un cockpit web (`/suite`) qui réunit Data Analytics, Data Science et Agentic AI au-dessus d'une API Express, et les prototypes antérieurs conservés dans le même dépôt.

## État du projet (30 décembre 2026)

**Démonstration sur données synthétiques ; le produit n'est pas livrable à un client en l'état.** Référence : [audit complet du 30 décembre 2026](docs/audit/AUDIT_COMPLET_2026-12-30.md). Les constats cités entre parenthèses renvoient à ce document.

| Sujet | État |
|---|---|
| Données | Jeu synthétique. Aucun chiffre affiché ne provient d'un ERP connecté. |
| Connecteur ERP | Aucun. `server/app.ts` injecte `UnconfiguredErpAdapter` ; avec `NODE_ENV=production`, les routes analytiques répondent 503 (PRD-01). |
| Connexion des utilisateurs | L'API sait vérifier un jeton OIDC, mais aucun frontend ne propose de connexion OIDC. Seule la session de développement (`AUTH_MODE=local-dev`, poste local) fonctionne (PRD-02). |
| Déploiement | Image Docker incomplète : elle ne construit ni ne sert la suite ; `docker-compose.yml` ne contient que `postgres` et `api`, sans proxy TLS, worker ni étape de migration (PRD-03). Voir l'avertissement de [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md). |
| Prévisions et modèles | Non validés. Aucun modèle n'est homologué (`modelServingVerified: false`, `verifiedProduction: false`) ; l'audit ne leur reconnaît pas de compétence démontrée (DS-01 à DS-03). |
| Indicateurs | Trois moteurs de calcul coexistent, avec des définitions divergentes pour un même indicateur (PRD-04, BI-13 à BI-18). |
| Écriture dans l'ERP | Désactivée. Une recommandation approuvée reste un dossier relu. |
| Résultats de tests | Aucun chiffre n'est publié dans ce fichier. Les rapports datés portent un bandeau « Document historique ». |

## Contenu du dépôt

| Surface | Adresse locale | Emplacement | Statut |
|---|---|---|---|
| Intelligence Suite | `http://127.0.0.1:8444/suite` | `dashboards/agentic-ai/` (React, Vite) ; onglet Data Science sous `src/suite/datascience/` | Produit cible |
| Portail Agentic hérité | `http://127.0.0.1:8444/` | même application | Redondant |
| BI 360 Enterprise | `/platform/bi/` (cadre intégré) | `dashboards/bi-360/` (React), 15 onglets | Redondant |
| BI Standard V6 | `/platform/bi-v6/` | `dashboards/bi-standard-v6/` (React) | Serveur de développement seulement, absent du build |
| Prototype Data Science hérité | `/platform/ds/` | `dashboards/data-science/` (HTML) | Démonstration |
| Maquette statique | `/platform/suite-preview/` | `dashboards/unified-suite/prototype/` | Valeurs fictives étiquetées |
| Application de bureau | — | `desktop/` (Tauri) | Affiche la maquette statique |
| Application historique | `http://127.0.0.1:8443` | `src/` (React) ; ERP bac à sable SQLite, Copilot, Smart OCR | Partielle, redondante |

Autres dossiers : [`server/`](server/) et [`migrations/`](migrations/) (API Express, authentification, stockage, agents sous `server/agents/`), [`docs/`](docs/), [`data/`](data/) (dictionnaires et catalogues), [`tools/`](tools/) et [`scripts/`](scripts/).

Inventaire des routes de l'API : [`docs/API_ROUTES.md`](docs/API_ROUTES.md).

## Lancer en local

Poste local uniquement, données de démonstration.

~~~bash
npm ci
# AUTH_MODE=local-dev et HOST=127.0.0.1 dans .env (modèle : .env.example)
npm run agentic:dev   # portail et suite sur 8444 ; démarre l'API sur 3001 si elle est absente
~~~

Ouvrir `http://127.0.0.1:8444/suite?connect=sandbox`. Sous Windows, `START-AI-NEGOCE.cmd` (ou `npm run launch`) effectue l'installation, prépare un PostgreSQL local sous `var/` et ouvre cette adresse. L'application historique se lance séparément avec `npm run dev` (port 8443).

Compléments : [intégration des plateformes](docs/PLATFORM_INTEGRATION.md), [PostgreSQL commun](docs/UNIFIED_POSTGRES_DEMO.md), [workflows Agentic](docs/agentic/ADVANCED_WORKFLOWS.md), [suite v1](docs/intelligence-suite-v1.md).

Le chat des agents demande un fournisseur de modèle de langage configuré côté serveur (`LLM_PROVIDER`, clé Gemini ou Anthropic). Sans fournisseur, le service répond 503 et n'invente pas de réponse. Les missions et approbations ne sont durables qu'avec PostgreSQL (`DATABASE_URL`) ; les rappels d'échéance demandent `npm run agentic:worker`.

## Vérifications

~~~bash
npm run typecheck
npm run agentic:typecheck
npm run agentic:build
npx vitest run
npx playwright test --config dashboards/agentic-ai/playwright.config.ts
~~~

## Données et confidentialité

- Le jeu par défaut est synthétique (`DEMO_DATA_SOURCE=synthetic`).
- [`Database/extractions/`](Database/extractions/) contient des extraits de la base IAINEG du 19 novembre 2026, **pseudonymisés et non anonymisés** (identifiants remplacés par des préfixes SHA-256), ainsi que des scénarios fictifs sous `demonstration/`. Le mode `DEMO_DATA_SOURCE=extractions` les utilise, hors production uniquement. Leur maintien dans le dépôt attend une décision du propriétaire des données (DAT-03).
- [`evidence/`](evidence/) contient des captures d'écran du client ERP réel ; plusieurs montrent l'identifiant de licence et des noms de clients avec des montants. Leur retrait attend la même décision (OPS-01).
- Ne pas ajouter au dépôt de secrets, de fichiers d'environnement, d'exports bruts, d'identifiants réels ni de profils de navigateur.

## Règles de développement — branche canonique

- Branche de travail actuelle : `feature/ai-negoce-complete-demo` ; ne pas pousser sur `main` sans demande explicite.
- La désignation de la branche de référence est une décision en attente : d'autres documents citent d'autres branches (point D3 de [`docs/PLAN_FINALISATION.md`](docs/PLAN_FINALISATION.md)).
- Relier les modules par contrats d'API, sans duplication silencieuse de données ; respecter les permissions par organisation et par agence.
- Ne présenter aucune donnée ERP non vérifiée ni aucune sortie de modèle comme authentique.
