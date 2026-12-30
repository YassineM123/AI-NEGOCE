# Architecture

> **Document historique, non daté, versionné le 20 octobre 2026 — ne pas communiquer à un client.** Le schéma décrit une cible : au 30 décembre 2026, l'API vérifie un jeton OIDC mais aucun frontend ne sait en obtenir un, aucun adaptateur ERP réel n'existe, et le dépôt contient d'autres surfaces (Intelligence Suite, agents) absentes de ce schéma. État actuel : voir [docs/audit/AUDIT_COMPLET_2026-12-30.md](docs/audit/AUDIT_COMPLET_2026-12-30.md).

```text
React/Vite SPA -> OIDC JWT -> Express modular API
                              |-- document upload (private local storage)
                              |-- PostgreSQL + audit/migrations
                              |-- governed BI/Copilot tools
                              `-- typed OCR and ERP adapters
```

La version actuelle est un monolithe modulaire volontairement simple. Les fixtures sont limitées au développement/tests; en production, BI et Copilot échouent avec `503` sans adaptateur ERP réel. `server/store.ts` fournit PostgreSQL et un magasin mémoire de test. `server/auth.ts` vérifie OIDC et impose rôles/agences.

Pour la production : OIDC existant de l’ERP, RBAC et périmètre agence serveur, PostgreSQL avec migrations, stockage objet privé et antivirus, worker durable pour OCR/LLM, observabilité et gestionnaire de secrets.
