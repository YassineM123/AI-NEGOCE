# Configuration — variables d'environnement

> Rédigé le 2026-12-30 à partir de `server/config.ts`, `server/app.ts`, `server/agents/workspace-api.ts`, `server/agents/workspace-worker.ts`, `scripts/provision-app-role.ts`, `docker-compose.yml` et `deploy/*.sh`. Ce document ne contient que des noms de clés, leur signification et leur valeur par défaut **dans le code** ; aucune valeur réelle. Le modèle à copier est [`.env.example`](../.env.example).
> Une variable absente de `server/config.ts` n'est pas validée au démarrage : une valeur invalide est alors remplacée par la valeur par défaut, sans erreur.

## 1. Clés ajoutées ou modifiées par les corrections du 2026-12-30

| Clé | Signification | Défaut | Contraintes |
|---|---|---|---|
| `TRUST_PROXY` | Nombre de proxys inverses dont l'en-tête `X-Forwarded-For` est cru pour déterminer l'adresse du client | `0` (aucun : adresse de la connexion) | Entier de 0 à 10. **Interdit avec `AUTH_MODE=local-dev`** (refus au démarrage). Vaut `1` dans `docker-compose.yml`, où un seul proxy précède l'API |
| `RATE_LIMIT_PER_MINUTE` | Requêtes par minute et par appelant : identité authentifiée s'il y en a une, adresse sinon | `120` | Entier positif |
| `RATE_LIMIT_UPLOAD_PER_MINUTE` | Budget propre au dépôt de documents et à l'OCR, par identité | `20` | Entier positif |
| `RATE_LIMIT_COPILOT_PER_MINUTE` | Budget propre aux questions Copilot, par identité | `30` | Entier positif |
| `OIDC_ALGORITHMS` | Algorithmes de signature acceptés du fournisseur d'identité, séparés par des virgules | `RS256,PS256,ES256,EdDSA` | Asymétriques uniquement, parmi RS256/384/512, PS256/384/512, ES256/384/512, EdDSA. `HS*` et `none` sont refusés au démarrage |
| `OIDC_ROLE_CLAIM` | Revendication du jeton qui porte le rôle applicatif | `role` | — |
| `OIDC_AGENCIES_CLAIM` | Revendication du jeton qui porte la liste des agences autorisées | `agencies` | — |
| `OIDC_ORGANIZATION_CLAIM` | Revendication du jeton qui porte l'identifiant d'organisation | `org_id` | Existait déjà ; rappelée ici car les trois revendications se configurent ensemble |
| `AGENTIC_DAILY_LLM_CALL_LIMIT` | Appels au modèle de langage par utilisateur et par jour | `40` | Entier de 1 à 100 ; hors bornes : 40. Un appel échoué n'est pas décompté |
| `AGENTIC_TENANT_DAILY_LLM_CALL_LIMIT` | Appels au modèle de langage par organisation et par jour | `250` | Entier de 1 à 10 000 ; hors bornes : 250 |
| `AGENTIC_LLM_PAUSE_SECONDS` | Durée pendant laquelle le chat des agents n'appelle plus un fournisseur qui vient de répondre « crédit insuffisant » ou « clé refusée » ; les agents donnent alors leur réponse factuelle sans délai | `600` | Entier de 0 à 3 600 ; hors bornes : 600. `0` désactive la pause. En mémoire du processus, non partagée entre instances |

Un jeton OIDC doit porter `sub` et `exp` (`server/auth.ts`) : un jeton sans date d'expiration est refusé, quelle que soit la configuration.

## 2. Clés validées au démarrage (`server/config.ts`)

| Clé | Signification | Défaut |
|---|---|---|
| `NODE_ENV` | `development`, `test` ou `production` | `development` |
| `AUTH_MODE` | `oidc` ou `local-dev` | Aucun : obligatoire |
| `HOST` | Adresse d'écoute de l'API | `127.0.0.1` |
| `API_PORT` | Port de l'API | `3001` |
| `FRONTEND_ORIGIN` | Origine autorisée par CORS | `http://localhost:8443` |
| `UPLOAD_DIR` | Répertoire des fichiers déposés | `var/uploads` |
| `DATABASE_URL` | Connexion PostgreSQL de l'API ; absente : stockage en mémoire, perdu au redémarrage | Aucun |
| `AUTH_DEV_SIGNING_KEY` | Clé HS256 des sessions de développement (32 caractères ou plus) | Clé aléatoire par processus |
| `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL` | Fournisseur d'identité | Aucun ; les trois ensemble ou aucune |
| `ERP_SANDBOX_ORGANIZATION` | Organisation autorisée à lire le bac à sable ERP synthétique | `demo-fictive` |
| `DEMO_DATA_SOURCE` | `synthetic` ou `extractions` | `synthetic` |
| `UNIFIED_ANALYTICS_SOURCE` | `legacy` ou `postgres` | `legacy` |
| `ERP_BASE_URL`, `ERP_API_TOKEN` | Connecteur ERP (aucun connecteur n'existe ; voir plus bas) | Aucun |
| `OCR_PROVIDER`, `OCR_ENDPOINT`, `OCR_API_KEY` | `disabled`, `http` ou `local` ; les deux autres clés sont exigées avec `http` | `disabled` |
| `LLM_PROVIDER`, `AI_PROVIDER`, `LLM_MODEL`, `LLM_PROVIDER_API_KEY` | Fournisseur de modèle de langage : `gemini`, `anthropic`, `claude` ou `mock` | Aucun |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Fournisseur Gemini | Aucun |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_EFFORT` | Fournisseur Claude ; effort parmi `low`, `medium`, `high`, `xhigh`, `max` | Aucun |

Règles croisées appliquées au démarrage (refus avec un message `[config]`) :

- `NODE_ENV=production` exige `AUTH_MODE`, `DATABASE_URL`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL`, `ERP_BASE_URL` et `ERP_API_TOKEN`. Les deux dernières sont exigées alors qu'aucun connecteur ERP ne les utilise.
- `AUTH_MODE=local-dev` est refusé en production, exige une adresse de bouclage dans `HOST` et interdit `TRUST_PROXY`.
- `DEMO_DATA_SOURCE=extractions` est refusé en production.
- `UNIFIED_ANALYTICS_SOURCE=postgres` exige `AUTH_MODE=local-dev`, `DATABASE_URL` et un environnement autre que la production.

Depuis le 2026-12-30, un contrôle supplémentaire suit la configuration lorsque `DATABASE_URL` est définie : le rôle PostgreSQL de connexion (voir [`SECURITY_MODEL.md`](SECURITY_MODEL.md), section 6). En production, un rôle superutilisateur ou `BYPASSRLS` empêche le démarrage avec un message `[database]`.

## 3. Clés lues hors de `server/config.ts`

| Clé | Lue par | Signification | Défaut |
|---|---|---|---|
| `LOG_LEVEL` | `server/app.ts` | Niveau du journal de l'API (pino) | `info` |
| `AGENTIC_CHAT_RETENTION_DAYS` | `server/agents/workspace-worker.ts` | Durée de conservation des échanges du chat avant purge par le worker | `90` (7 à 365 ; hors bornes : 90) |
| `AGENTIC_PROACTIVE_DEMO` | worker | `1` : analyse proactive sur l'organisation de démonstration ; ignorée en production | désactivée |
| `AGENTIC_REPORTING_DEMO` | worker, reporting | `1` : rapports planifiés sur l'organisation de démonstration ; ignorée en production | désactivée |
| `AGENTIC_ALERT_*`, `AGENTIC_REPORT_EMAIL_*` | `server/agents/alert-delivery.ts`, `server/reporting/email.ts` | Relais externes de bac à sable | désactivés |
| `ERP_DB_FILE` | `server/erp-db.ts`, `scripts/db-seed.ts` | Fichier SQLite du bac à sable ERP | `var/ai-negoce.db` |
| `TEST_DATABASE_URL` | fichiers `*.pg.test.ts` | Base PostgreSQL jetable des tests d'intégration | Aucun : tests ignorés |

## 4. Clés de la pile de conteneurs

Lues par `docker-compose.yml`, `scripts/provision-app-role.ts` et `deploy/*.sh` ; ni l'API lancée par `npm run`, ni le lanceur local ne les lisent. Usage : [`../DEPLOYMENT_GUIDE.md`](../DEPLOYMENT_GUIDE.md) et [`BACKUP_RESTORE.md`](BACKUP_RESTORE.md).

| Clé | Signification | Défaut |
|---|---|---|
| `POSTGRES_PASSWORD` | Mot de passe du rôle propriétaire `ai_negoce` (migrations, sauvegardes) | Obligatoire |
| `APP_DB_PASSWORD` | Mot de passe du rôle de connexion `ai_negoce_login` de l'API et du worker ; 16 caractères ou plus, sans caractère réservé dans une URL | Obligatoire |
| `APP_DB_USER` | Nom du rôle de connexion, fixé à `ai_negoce_login` dans `docker-compose.yml` | — |
| `SITE_ADDRESS` | Mode TLS du proxy : `localhost`, `:80` ou un nom public | `localhost` |
| `HTTP_PORT`, `HTTPS_PORT` | Ports publiés par le proxy sur l'hôte | `80`, `443` |
| `IMAGE_TAG` | Étiquette des deux images construites | `local` |
| `BACKUP_ENCRYPTION` | `recipient`, `passphrase` ou `none` | Aucun : obligatoire pour `backup.sh` |
| `BACKUP_HOST_DIR`, `BACKUP_KEYS_DIR` | Répertoires de l'hôte montés dans `dbtools` (`/backups`, `/keys` en lecture seule) | `./var/backups`, `./var/backup-keys` |
| `BACKUP_GPG_RECIPIENT_FILE` | Clé publique OpenPGP (mode `recipient`), chemin dans le conteneur | Aucun |
| `BACKUP_PASSPHRASE_FILE` | Fichier de phrase secrète (mode `passphrase`), chemin dans le conteneur | Aucun |
| `BACKUP_GPG_PRIVATE_KEY_FILE`, `BACKUP_GPG_KEY_PASSPHRASE_FILE` | Clé privée et sa phrase secrète, pour une restauration en mode `recipient` | Aucun |
| `RESTORE_DATABASE` | Base cible d'une restauration ; jamais la base en service par défaut | Aucun : obligatoire pour `restore.sh` |
