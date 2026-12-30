# Déploiement

> **État au 30 décembre 2026 — la pile de conteneurs est écrite, elle n'a jamais été exécutée.**
> Docker n'est pas installé sur le poste où ces fichiers ont été rédigés : `Dockerfile`, `docker-compose.yml`, `deploy/proxy/Caddyfile` et `.github/workflows/container-smoke.yml` sont **non exécutés sur ce poste**. Leur première exécution est celle du job CI `container-smoke` ; tant que ce job n'a pas réussi sur le commit déployé, rien dans ce guide n'est prouvé.
> Même lorsque la pile démarre, **le produit n'est pas utilisable par un client** : voir « Ce qui manque encore ».
> Constats d'origine : PRD-02, PRD-03, SEC-01, OPS-02 dans [`docs/audit/AUDIT_COMPLET_2026-12-30.md`](docs/audit/AUDIT_COMPLET_2026-12-30.md).

## Ce qui existe

| Élément | Fichier | Rôle | Vérification faite |
|---|---|---|---|
| Image `runtime` | `Dockerfile` (cible par défaut) | API, worker et migrations ; sources TypeScript exécutées par `tsx`, comme `npm run start:api` ; dépendances de production seulement ; utilisateur non privilégié `app` ; sonde sur `/api/v1/livez` | Non exécuté sur ce poste |
| Image `proxy` | `Dockerfile` (cible `proxy`) | Caddy : sert `dist-agentic/` (portail, `/suite`, BI 360 sous `/platform/bi/`) et relaie `/api/*` | Non exécuté sur ce poste |
| Pile | `docker-compose.yml` | `postgres`, `migrate`, `api`, `worker`, `proxy`, et `dbtools` à la demande | Non exécuté sur ce poste ; structure relue à la main (aucun analyseur YAML disponible) |
| Rôle de connexion sans privilège | `scripts/provision-app-role.ts` | Crée `ai_negoce_login`, membre de `ai_negoce_app` | **Exécuté** sur un PostgreSQL 17.12 temporaire, deux fois de suite |
| Contrôle du rôle au démarrage | `server/db-role-check.ts`, appelé par `server/index.ts` | Refuse de démarrer en production avec un rôle `SUPERUSER` ou `BYPASSRLS` | **Exécuté** : tests unitaires, puis API lancée en mode production contre le même PostgreSQL temporaire avec chacun des deux rôles |
| Sauvegarde et restauration | `deploy/backup.sh`, `deploy/restore.sh` | `pg_dump` au format personnalisé, chiffrement GnuPG, restauration non destructive | Non exécuté contre PostgreSQL ; voir [`docs/BACKUP_RESTORE.md`](docs/BACKUP_RESTORE.md) |
| Test de fumée | `.github/workflows/container-smoke.yml` | Construit, démarre, interroge `/healthz` et `/suite` en HTTPS, vérifie le rôle, redémarre, sauvegarde et restaure | Jamais exécuté |

Détail du modèle de rôles : [`docs/SECURITY_MODEL.md`](docs/SECURITY_MODEL.md). Variables d'environnement : [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md).

## Ce qui manque encore

- **Aucune connexion OIDC côté navigateur.** L'API vérifie un jeton OIDC (`AUTH_MODE=oidc`, seul mode accepté par l'image), mais les frontends ne savent obtenir qu'une session de développement (`POST /api/v1/auth/dev-session`, réservée à `AUTH_MODE=local-dev` et au poste local). Dans la pile, la page `/suite` s'affiche et aucun utilisateur ne peut s'y connecter (PRD-02).
- **Aucun connecteur ERP.** `server/app.ts` injecte `UnconfiguredErpAdapter`. Avec `NODE_ENV=production`, `GET /api/v1/readyz` (relayé sous `/readyz`) répond donc **503 en permanence** et les routes analytiques répondent 503. `ERP_BASE_URL` et `ERP_API_TOKEN` sont néanmoins exigées au démarrage par `server/config.ts` : il faut leur donner une valeur, qui n'est pas utilisée (PRD-01).
- **Le bac à sable de démonstration est fermé en production** (`ERP_SANDBOX_DISABLED`) : la pile ne montre aucune donnée, même synthétique.
- **BI Standard V6** (`/platform/bi-v6/`) n'a pas de build de production : absent de l'image.
- **L'application historique** (`src/`, port 8443 en développement) est construite dans l'étape `build` pour détecter une régression de compilation, mais **n'est servie par aucune image**. Sa conservation est une décision en attente ([`docs/audit/DECISIONS_EN_ATTENTE.md`](docs/audit/DECISIONS_EN_ATTENTE.md), point c).
- **Ni supervision, ni alerte, ni métriques, ni déploiement continu** (OPS-02, partie non traitée).
- **Aucune restauration n'a été chronométrée.** Les scripts existent ; l'exercice reste à faire.
- **PostgreSQL sans TLS à l'intérieur de la pile** : voir « Limites connues ».
- **Fichiers déposés** : volume Docker local `uploads`, sans chiffrement, sans antivirus, sans sauvegarde (les scripts ne sauvegardent que la base).

## Démarrer la pile

Sur un hôte disposant de Docker et de Docker Compose v2. **Non exécuté sur ce poste.**

1. Créer un fichier `.env` à côté de `docker-compose.yml`. Noms des clés : section « Container stack only » de [`.env.example`](.env.example). Clés obligatoires : `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `FRONTEND_ORIGIN`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL`, `ERP_BASE_URL`, `ERP_API_TOKEN`. Les deux mots de passe sont placés dans des URL de connexion : caractères sans signification dans une URL uniquement (par exemple `openssl rand -hex 24`), et deux valeurs différentes.
2. Choisir le mode TLS avec `SITE_ADDRESS` (tableau ci-dessous) et donner à `FRONTEND_ORIGIN` l'origine publique correspondante, schéma compris.
3. Construire et démarrer :

   ```bash
   docker compose up -d --build
   ```

   Ordre imposé par `depends_on` : `postgres` sain → `migrate` terminé avec succès → `api` et `worker` → `proxy` une fois l'API saine.
4. Vérifier :

   ```bash
   curl -k https://localhost/healthz      # {"status":"ok"} : API vivante
   curl -k https://localhost/readyz       # 503 attendu tant qu'aucun connecteur ERP n'existe
   curl -k -I https://localhost/suite     # 200, page de l'Intelligence Suite
   docker compose logs api | grep "\[database\]"   # aucune ligne attendue
   ```

5. Créer une organisation (jamais créée implicitement par une connexion) avec le rôle propriétaire :

   ```bash
   docker compose run --rm migrate ./node_modules/.bin/tsx scripts/org.ts create <id> "<nom>"
   ```

   L'identifiant doit être égal à la revendication d'organisation du fournisseur d'identité (`OIDC_ORGANIZATION_CLAIM`, `org_id` par défaut).

### Modes TLS (`SITE_ADDRESS`)

| Valeur | Comportement | Usage |
|---|---|---|
| `localhost` (défaut) | HTTPS sur 443 avec l'autorité locale de Caddy ; HTTP redirigé vers HTTPS. Le navigateur affiche un avertissement tant que le certificat racine n'est pas approuvé. | Essai sur un poste ; c'est le mode du test de fumée |
| `:80` | HTTP simple sur 80, sans certificat | Essai local, ou pile placée derrière un autre point de terminaison TLS (dans ce cas, revoir `TRUST_PROXY`) |
| un nom public, par exemple `suite.exemple.tn` | Certificat obtenu et renouvelé automatiquement par Caddy | Serveur joignable d'Internet sur 80 et 443 ; conserver le volume `caddy_data` |

`HTTP_PORT` et `HTTPS_PORT` changent les ports publiés sur l'hôte. Aucun en-tête `Strict-Transport-Security` n'est émis : sur `localhost`, il imposerait aussi HTTPS aux serveurs de développement en HTTP simple (8443, 8444). À ajouter dans `deploy/proxy/Caddyfile` pour un nom public.

### Ce que le proxy sert et refuse

Même origine qu'en développement (`dashboards/agentic-ai/vite.config.ts`).

| Chemin | Réponse |
|---|---|
| `/`, `/suite` et toute autre route d'interface | `dist-agentic/index.html` (application monopage) |
| `/assets/*`, `/platform/bi/assets/*` | Fichiers au nom haché, cache long ; 404 si absents (jamais la page) |
| `/platform/bi/` | Build de BI 360 |
| `/platform/bi-demo/*` | Scénarios CSV entièrement fictifs (`Database/extractions/demonstration/`), seuls fichiers d'extraction présents dans l'image |
| `/api/*` | API Express (`api:3001`) |
| `/healthz`, `/readyz` | `/api/v1/livez`, `/api/v1/readyz` |
| `/Database/extractions/*`, `/data/extractions/*` | 404, quel que soit le contenu de l'image |
| `/platform/ds/*`, `/platform/suite-preview/*` | 404 : prototype Data Science hérité et maquette, réservés au serveur de développement (PRD-06) |

Le contexte de construction est une liste d'autorisation (`.dockerignore`) : `evidence/`, `data/`, `reports/`, `docs/`, `.env` et les extraits pseudonymisés de `Database/extractions/` n'entrent dans aucune image.

## Rôles PostgreSQL de la pile

| Rôle | Créé par | Utilisé par | Privilèges |
|---|---|---|---|
| `ai_negoce` | l'image PostgreSQL (`POSTGRES_USER`) | `migrate`, `dbtools`, administration | Propriétaire et superutilisateur |
| `ai_negoce_app` | migration 002 | personne ne s'y connecte (`NOLOGIN`) ; cible de `SET LOCAL ROLE` | Droits de table accordés par les migrations 002 à 009 ; soumis à la RLS |
| `ai_negoce_login` | service `migrate` (`scripts/provision-app-role.ts`), à chaque démarrage | `api`, `worker` | `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, membre de `ai_negoce_app` |

Changer le mot de passe de `ai_negoce_login` : modifier `APP_DB_PASSWORD`, puis `docker compose up -d` (le service `migrate` le réapplique avant le redémarrage de l'API et du worker).

## Limites connues

- **TLS vers PostgreSQL.** En production, `server/store.ts` exige un certificat vérifié. Le PostgreSQL de la pile n'en sert aucun et n'est joignable que sur le réseau privé de Compose (aucun port publié) : les URL de `api` et `worker` portent `sslmode=disable`, ce qui désactive TLS pour cette connexion (comportement vérifié sur le pilote `pg` installé). Avec une base hors de la pile, remplacer l'URL et retirer ce paramètre.
- **Rôle propriétaire superutilisateur.** L'image PostgreSQL crée `POSTGRES_USER` comme superutilisateur ; un propriétaire sans ce privilège demanderait une étape d'initialisation supplémentaire, non écrite.
- **Volume `uploads` antérieur.** Un volume créé par l'ancien `docker-compose.yml` appartient à `root` ; l'utilisateur `app` ne peut pas y écrire. Corriger son propriétaire (uid 10001) ou repartir d'un volume neuf.
- **Worker.** Le contrôle de rôle au démarrage n'est appelé que par l'API ; le worker utilise le même rôle sans le vérifier lui-même.
- **Système de fichiers en lecture seule** pour `api`, `worker` et `migrate` (`/tmp` en mémoire). L'OCR local (`OCR_PROVIDER=local`) n'a pas été essayé dans cette configuration.

## Mise à jour et retour arrière

- Mise à jour : `docker compose up -d --build`. Les migrations en attente sont appliquées par `migrate` sous verrou consultatif (`scripts/migrate.ts`) avant le redémarrage de l'API.
- Retour arrière applicatif : redéployer l'image précédente (`IMAGE_TAG`). `scripts/migrate.ts` refuse `--down` avec `NODE_ENV=production` : une migration appliquée ne se défait que par restauration d'une sauvegarde.
- Sauvegarder avant toute mise à jour qui contient une migration : [`docs/BACKUP_RESTORE.md`](docs/BACKUP_RESTORE.md).

## Développement local (inchangé)

Ports : API `3001`, application historique `8443` (`npm run dev`), portail et Intelligence Suite `8444` (`npm run agentic:dev`, suite sous `/suite`). Les serveurs internes BI 360 (`8461`) et BI Standard V6 (`8462`) ne sont atteints qu'à travers le portail. `START-AI-NEGOCE.cmd` et `npm run launch` n'utilisent ni Docker ni les fichiers décrits ici. `docker-compose.dev.yml` ne fournit qu'un PostgreSQL de développement lié à `127.0.0.1`.

Hors production, l'API démarre avec n'importe quel rôle PostgreSQL et écrit une ligne `[database]` d'avertissement lorsque ce rôle est superutilisateur, ce qui est le cas du PostgreSQL local créé par le lanceur.
