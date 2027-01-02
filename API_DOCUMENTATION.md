# API locale

> **Document partiel.** Il décrit 19 routes, avec leur corps de requête. L'inventaire complet extrait du code le 30 décembre 2026 (99 routes, gardes d'autorisation telles qu'écrites) se trouve dans [`docs/API_ROUTES.md`](docs/API_ROUTES.md).

- `GET /api/v1/livez` : liveness publique.
- `GET /api/v1/readyz` : readiness des dépendances.
- `POST /api/v1/auth/dev-session` : **uniquement en `AUTH_MODE=local-dev`**, depuis ce poste (bouclage, sans en-tête de proxy). Corps JSON `{ "identity": "admin" | "manager-sfax" | "commercial-tunis" }`. Retourne `{ token, expiresAt, principal }` (jeton HS256 d’une heure, `Cache-Control: no-store`). Absente en `AUTH_MODE=oidc`.
- `GET /api/v1/me` : identité, rôle, agences et `authMode`.
- `GET /api/v1/bi/overview?agency=&from=&to=` : CA, coût, marge, créances et stock calculés.
- `POST /api/v1/copilot/query` : `{ "question": "...", "filters": { ... }, "conversationId": "..." }`; réponse fondée sur les outils autorisés et références sources, persistée dans l’historique.
- `POST /api/v1/copilot/query/stream` : `{ "question": "...", "filters": { ... }, "conversationId": "..." }`; streaming Server-Sent Events (SSE) progressif avec événements `init`, `status`, `tool`, `delta`, `done`, `error`.
- `GET /api/v1/conversations` : liste paginée des conversations de l'utilisateur connecté (`limit`, `search`).
- `POST /api/v1/conversations` : `{ "title": "..." }`; crée une nouvelle conversation.
- `GET /api/v1/conversations/:id` : historique complet des tours de conversation avec questions, réponses, métadonnées, sources et tables.
- `PATCH /api/v1/conversations/:id` : `{ "title": "..." }`; renommage d'une conversation.
- `DELETE /api/v1/conversations/:id` : suppression sécurisée d'une conversation et de tous ses tours (RLS / contrôle propriétaire).
- `GET /api/v1/copilot/preferences` : récupère les préférences de l'utilisateur (langue préférée, mode de streaming, agence par défaut, etc.).
- `PUT /api/v1/copilot/preferences` : `{ "key": "...", "value": "..." }`; sauvegarde d'une préférence utilisateur.
- `DELETE /api/v1/copilot/preferences?key=` : suppression d'une clé ou réinitialisation complète des préférences.
- `POST /api/v1/documents` : permission `documents.upload`. Multipart `file`; PDF/PNG/JPEG, 15 Mo maximum. Retourne `needs_review` et des champs vides tant que l’OCR n’est pas configuré.
- `GET /api/v1/documents?agency=` : permission `documents.read`. Liste les documents importés du périmètre, du plus récent au plus ancien.
- `GET /api/v1/documents/:id` : permission `documents.read` et périmètre d’agence.
- `POST /api/v1/documents/:id/approve` : permission `invoice.approve`; refusé si l’extraction n’est pas complète.

Toutes les routes sauf `livez`, `readyz` et `auth/dev-session` exigent `Authorization: Bearer <token>`. En `local-dev`, toute requête non locale ou relayée reçoit `403 LOCAL_DEV_ONLY`. Les erreurs suivent `{ "error": { "code", "message", "details?" } }`.

## Changements de comportement — corrections du 30 décembre 2026

Chaque ligne a été relue dans le code cité le 30 décembre 2026 ; les tests d'API n'ont pas été relancés pour cette rédaction. Un client écrit avant cette date peut dépendre de l'ancien comportement.

| Sujet | Avant | Maintenant | Emplacement |
|---|---|---|---|
| Agence inconnue | 200 avec des zéros | **404 `AGENCY_NOT_FOUND`** lorsque le filtre `agency` nomme une agence absente de la source. Le contrôle de périmètre passe en premier : une agence hors périmètre répond toujours 403 `AGENCY_FORBIDDEN`, qu'elle existe ou non | `agencyFilter`, `server/app.ts` |
| Période inversée (`from` après `to`) ou date inexistante | Repli silencieux sur une autre période | **400 `INVALID_REQUEST`** sur `/analytics/overview`, `/bi/overview`, `/bi/360/*`, `/copilot/query*` et l'espace de travail Agentic ; 400 `INVALID_PERIOD` sur `/agentic/simulations/explain` | `periodSchema`, `server/app.ts` ; `server/agents/workspace-api.ts` |
| `period=custom` sur BI 360 | Année courante si une borne manquait | 400 `INVALID_REQUEST` si `from` ou `to` manque | `biFilterSchema` |
| Modules BI 360 | Les quatre rôles | Une permission par domaine ; un `commercial` reçoit 403 `FORBIDDEN` sur `profitability`, `purchases`, `finance` et sur l'export de ces modules. Matrice : [`docs/SECURITY_MODEL.md`](docs/SECURITY_MODEL.md) | `server/permissions.ts` |
| Export BI 360 | Module libre | `module` et `format` sont des énumérations (400 `INVALID_REQUEST` sinon) ; chaque export est tracé | `GET /api/v1/bi/360/export` |
| Approbation d'un document | Possible par son déposant | **403 `SELF_APPROVAL_FORBIDDEN`** : un autre utilisateur doit approuver | `POST /api/v1/documents/:id/approve` |
| Validation des règles financières | Possible par leur auteur | **403 `SECOND_APPROVER_REQUIRED`** (`details.reason` : `no_saved_rules`, `same_user`, `content_changed`) : les règles sont enregistrées par un utilisateur, puis validées sans modification par un autre | `PUT /api/v1/settings/financial-rules` |
| Écritures du bac à sable ERP | Répétables | En-tête facultatif **`Idempotency-Key`** (8 à 128 caractères parmi lettres, chiffres, `_ . : -`). Même clé, même utilisateur, même opération : 200 avec le premier résultat et l'en-tête `Idempotency-Replayed: true`, sans nouvelle écriture. Même clé, autre contenu : 422 `IDEMPOTENCY_KEY_REUSED`. Clé mal formée : 400 `INVALID_IDEMPOTENCY_KEY` | `erpWrite`, `server/app.ts` ; `server/erp-writes.ts` |
| Bac à sable ERP en production | Servi si le fichier existait | 403 `ERP_SANDBOX_DISABLED`, quelle que soit l'organisation | `erpGuard` |
| Limite de débit | Par adresse | Par identité authentifiée (par adresse avant authentification). Réponse **429** `{ "error": { "code": "RATE_LIMITED", "message": "Trop de requêtes : réessayez dans une minute" } }`, avec les en-têtes normalisés `RateLimit-*`. Budgets distincts : dépôt et relance de document, questions Copilot | `server/app.ts` ; clés `RATE_LIMIT_*` dans [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) |
| Quota du chat Agentic dépassé | — | Depuis le 01/01/2027 : 200 avec une réponse factuelle (`mode: "deterministic_fallback"`, `llm.cause: "quota_exceeded"`). 429 `MODEL_BUDGET_EXCEEDED` (distinct de `RATE_LIMITED`) seulement si les moteurs ne peuvent pas être lus | `server/agents/workspace-api.ts` |

### Échecs du modèle de langage (`POST /api/v1/agentic/workspace/chat/:agent`)

**Depuis le 01/01/2027, un échec du fournisseur autre qu'un refus ne laisse plus la question sans réponse** : la route répond 200 avec `{ "message", "mode": "deterministic_fallback", "modelCalls": 0, "erpWrites": 0, "llm": { "answered": false, "cause", "retryable", "quotaCharged": false, "message" }, "budget" }`. Le message, enregistré sous le modèle `facts-fallback-v1`, est composé par les moteurs déterministes (`server/agents/factual-answer.ts`) et commence par « Réponse factuelle calculée sans IA générative ». `llm.cause` reprend la cause du tableau ci-dessous, ou `unconfigured` (aucun fournisseur réel) ou `quota_exceeded` (plafond quotidien atteint). Champ facultatif de la requête : `retryModel: true` force une tentative sur le modèle pendant la pause décrite dans [`docs/agentic/ADVANCED_WORKFLOWS.md`](docs/agentic/ADVANCED_WORKFLOWS.md). `GET /api/v1/agentic/workspace/status` expose `llmUnavailable` (`null` ou `{ cause, until }`) et `chatWithoutModel: "factual_answer_zero_token"`.

La réponse d'erreur ci-dessous reste celle d'un refus du modèle (`refusal`) et celle de toute cause lorsque les moteurs ne peuvent pas être lus. Un échec du fournisseur renvoie alors `{ "error": { "code": "AGENT_LLM_UNAVAILABLE", "cause", "message", "retryable", "quotaCharged": false, "budget": { "callsToday", "dailyLimit", "failedCallsToday" } } }`. Le message ne recopie jamais le texte du fournisseur. **L'unité de quota réservée est rendue** : seul un appel auquel le fournisseur a répondu reste décompté.

| `cause` | Statut HTTP | `retryable` |
|---|---|---|
| `timeout` | 504 | oui |
| `rate_limited` | 503 | oui |
| `insufficient_credit` | 503 | non |
| `authentication` | 503 | non |
| `refusal` | 422 | non |
| `unreachable` | 502 | oui |
| `provider_error` | 502 | oui |
| `empty_response` | 502 | oui |
| `other` | 502 | non |

Source : `server/llm/errors.ts`. Autres réponses de la même route : 503 `AGENT_LLM_UNCONFIGURED` sans fournisseur réel (le fournisseur `mock` n'est pas accepté) et uniquement si les moteurs ne peuvent pas être lus — sinon la réponse factuelle ci-dessus ; 500 `AGENT_CHAT_NOT_SAVED` lorsque le fournisseur a répondu mais que la réponse n'a pas pu être enregistrée — dans ce cas l'appel **reste décompté**.

