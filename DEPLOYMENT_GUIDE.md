# Déploiement

> **Avertissement — ce guide ne permet pas, en l'état, de déployer le produit (constat du 30 décembre 2026).**
> Vérification faite sur `Dockerfile`, `docker-compose.yml` et `server/app.ts` ; aucune commande Docker n'a été exécutée. État complet : [`docs/audit/AUDIT_COMPLET_2026-12-30.md`](docs/audit/AUDIT_COMPLET_2026-12-30.md) (constats PRD-02, PRD-03, OPS-02).
>
> Ce qui manque :
>
> - **Interface absente de l'image.** Le `Dockerfile` exécute `npm run build` (application historique de `src/`, sortie `dist/`) mais pas `npm run agentic:build` : l'Intelligence Suite (`dist-agentic/`) n'est ni construite ni copiée. Le serveur Express n'expose aucun fichier statique ; l'image ne sert donc que l'API sur le port 3001.
> - **`docker-compose.yml` ne contient que `postgres` et `api`**, en HTTP simple : ni proxy TLS, ni serveur de fichiers statiques, ni service pour le worker (`npm run agentic:worker`), ni étape de migration (`npm run migrate`).
> - **Aucune connexion OIDC côté navigateur.** L'API sait vérifier un jeton OIDC (`AUTH_MODE=oidc`), mais les frontends ne savent obtenir qu'une session de développement (`POST /api/v1/auth/dev-session`, réservée à `AUTH_MODE=local-dev`).
> - **Aucun connecteur ERP.** `server/app.ts` injecte `UnconfiguredErpAdapter` ; avec `NODE_ENV=production`, `GET /api/v1/readyz` répond donc 503 en permanence et la condition « attendre un `readyz` HTTP 200 » ci-dessous ne peut pas être remplie.
> - **Ni sauvegarde, ni restauration testée, ni supervision** ne sont fournies ; les commandes `pg_dump` / `pg_restore` ci-dessous sont des indications, pas une procédure éprouvée.
>
> Ports réels en développement local : API `3001`, application historique `8443` (`npm run dev`), portail et Intelligence Suite `8444` (`npm run agentic:dev`, suite sous `/suite`). Les serveurs internes BI 360 (`8461`) et BI Standard V6 (`8462`) ne sont atteints qu'à travers le portail.

Cette tranche est adaptée au développement/local, pas encore à la production client.

1. Copier `.env.example` vers `.env` et fournir PostgreSQL, OIDC et ERP via un gestionnaire de secrets.
2. Installer avec `npm ci`.
3. Valider avec typecheck, tests, build et audit.
4. Exécuter `npm run migrate`, puis lancer l’API via `npm run start:api` derrière un reverse proxy TLS.
5. Servir `dist/` après `npm run build`.

Avant production : conteneur non-root, volume privé/chiffré ou stockage objet, antivirus, authentification OIDC, base durable/migrations, secrets managés, logs sans données sensibles, sauvegarde/restauration et supervision.

Compose est fourni pour reproductibilité. Un déploiement doit attendre un `readyz` HTTP 200. Sauvegarde minimale : `pg_dump --format=custom`; restauration : nouvelle base isolée avec `pg_restore`, validation des contraintes et smoke tests avant bascule. Le rollback applicatif réutilise l’image précédente; les migrations destructives sont interdites sans migration inverse testée.
