# AI-NÉGOCE — Agentic avancé (MVP contrôlé)

## Ce qui fonctionne

Le Centre de commandement React utilise désormais les endpoints du serveur **lorsqu'une session est connectée** : missions, demandes d'approbation, notifications et conversation spécialisée avec chacun des 4 Agents + AI Director. Sans session, les anciennes vues de démonstration restent explicitement identifiées comme maquettes.

La persistance repose sur la migration `migrations/008_agentic_workspace.sql`, stockée dans PostgreSQL avec contrôle d'accès par organisation (RLS et transaction avec verrou de ligne). Chaque transition conserve sa version pour empêcher les approbations concurrentes. Si `DATABASE_URL` manque, le serveur utilise **la mémoire temporaire** et perd ces données au redémarrage ; le dashboard affiche cet état.

## Installation locale

Dans `.env` uniquement (ne jamais committer les secrets) :

```dotenv
NODE_ENV=development
AUTH_MODE=local-dev
HOST=127.0.0.1
# DATABASE_URL à configurer selon docker-compose.dev.yml
# GEMINI_API_KEY=clé privée facultative pour utiliser le chat LLM réellement
# GEMINI_MODEL=modèle compatible disponible sur votre compte, facultatif
# Alternative : Claude (Anthropic)
# LLM_PROVIDER=anthropic
# ANTHROPIC_API_KEY=clé privée du compte Claude Console (crédit API requis)
# ANTHROPIC_MODEL=claude-opus-5-6 par défaut, facultatif
```

Depuis la racine :

```bash
npm ci
npm run db:dev:up
npm run migrate
npm run dev:api
```

Deux autres terminaux :

```bash
npm run agentic:worker
npm run agentic:dev
```

Ouvrir `http://127.0.0.1:8444`, se connecter au sandbox depuis **Plateformes BI / DS**, puis utiliser **Centre de missions**, **Décisions et approbations**, **Notifications** ou le **chat dans chaque Agent**.

Le worker crée des rappels d'échéance **dans l'application** (idempotents par mission/jour, toutes les 60 secondes). Les écrans de notifications se mettent à jour toutes les 15 à 20 secondes. Il n'y a pas encore d'envoi WhatsApp, email ni push, ni programmation automatique d'actions ERP.

**Rôle PostgreSQL du worker (correction du 30/12/2026, SEC-01).** Le worker n'exécute plus aucune requête avec les privilèges de son rôle de connexion. Sa seule lecture transversale — la liste des identifiants d'organisations actives — s'exécute après `SET LOCAL ROLE ai_negoce_app`, dans une transaction en lecture seule (`server/agents/workspace-worker-core.ts`) ; tout le reste passe par la transaction d'organisation du magasin, donc sous RLS. Les organisations sans espace de travail sont écartées avant toute écriture. Un rôle de connexion sans privilège, membre de `ai_negoce_app`, lui suffit : c'est celui que la pile de conteneurs lui donne. Vérifié le 30/12/2026 sur un PostgreSQL 17.12 temporaire pour les deux lectures du registre ; le worker complet n'a pas été lancé en continu avec ce rôle. Détail : [`../SECURITY_MODEL.md`](../SECURITY_MODEL.md), section 6.

## API

| Opération | Méthode | Endpoint |
|---|---|---|
| Mode PostgreSQL / mémoire et configuration LLM | GET | `/api/v1/agentic/workspace/status` |
| Missions enregistrées / créer | GET / POST | `/api/v1/agentic/workspace/missions` |
| Analyser une mission (lecture seule) | POST | `/api/v1/agentic/workspace/missions/:id/run` |
| Liste des approbations | GET | `/api/v1/agentic/workspace/approvals` |
| Approuver / refuser | POST | `/api/v1/agentic/workspace/approvals/:id/review` |
| Notifications | GET | `/api/v1/agentic/workspace/notifications` |
| Marquer une notification lue | POST | `/api/v1/agentic/workspace/notifications/:id/read` |
| Historique du chat par utilisateur, Agent et agence | GET | `/api/v1/agentic/workspace/chat/:agent?agency=Sfax` |
| Envoyer un message à un Agent (calculateur, puis LLM configuré, sinon réponse factuelle) | POST | `/api/v1/agentic/workspace/chat/:agent` |

Agents possibles : `revenue_growth`, `financial_strategy`, `supply_chain_intelligence`, `business_strategy` et `director`.

Une mission est créée en `draft`. L'exécution appelle uniquement les **moteurs déterministes déjà présents** et enregistre les références des constats. Une recommandation crée un dossier d'approbation `pending`. Un autre acteur autorisé (admin ou manager, jamais le créateur) peut approuver ou refuser avec `expectedVersion` pour empêcher les doubles validations. **Une approbation ne lance aucune transaction ERP.**

## Conversation réelle, pas une simulation

Le backend utilise le fournisseur LLM configuré dans `server/llm/` ; les requêtes contiennent les constats autorisés par tenant, agence et rôle, ainsi que l'historique de cette conversation. Un résultat comporte le texte, le nom du modèle et les références des pièces. Les messages sont sauvegardés si le fournisseur répond.

En absence de fournisseur réel, l'Agent ne simule pas une conversation : il renvoie une **réponse factuelle** calculée par ses moteurs (voir ci-dessous), étiquetée comme telle. Le provider de démonstration `mock` n'est **pas accepté** pour les conversations Agentic avancées : il reçoit la même réponse factuelle et n'est jamais appelé. Les modèles et clés de production ne sont pas inclus dans le dépôt et aucune disponibilité du service externe n'a été vérifiée automatiquement.

### Réponse factuelle quand le modèle ne répond pas (01/01/2027)

Constat du 01/01/2027 : sur ce poste, 11 questions sur 17 posées aux cinq Agents restaient sans réponse (`503 AGENT_LLM_UNAVAILABLE`, cause `insufficient_credit`), parce que seul le modèle pouvait y répondre et que le compte du fournisseur n'a pas de crédit.

Depuis cette date, `POST /chat/:agent` répond dans tous les cas où les moteurs peuvent être lus. L'ordre est le suivant :

1. le routeur de règles (`server/agents/agent-router.ts`) répond aux questions chiffrées simples, `mode: "deterministic"` ;
2. sinon le modèle configuré est appelé, `mode: "llm_grounded"` ;
3. si le modèle ne peut pas répondre, `server/agents/factual-answer.ts` compose une réponse à partir des mêmes moteurs que les rapports, `mode: "deterministic_fallback"`, HTTP 200.

Ce que contient la réponse factuelle :

- sa première ligne dit qu'elle est « calculée sans IA générative » et pourquoi le modèle n'a pas répondu ;
- le périmètre, la période, la date d'arrêté et la source ; les chiffres du domaine de l'Agent ; jusqu'à cinq constats (six pour le Director, deux par domaine) avec leurs pièces ;
- les limites déclarées par le moteur, et le rappel que rien n'est écrit dans l'ERP.

Ce qu'elle ne fait pas : elle n'explique aucune cause, ne rédige aucune recommandation et ne reprend jamais le texte de la question. Lorsqu'une question demande un avis (« pourquoi », « faut-il »…), elle le dit et restitue les constats mesurés. Une agence nommée dans la question restreint les chiffres à cette agence si elle fait partie du périmètre autorisé ; elle ne l'élargit jamais. La sélection des constats repose sur des mots de la question (état du client, nom d'un client ou d'un article) : c'est une recherche par mots, pas une compréhension de la question.

Contrat de la réponse :

```json
{ "message": { "model": "facts-fallback-v1", "content": "…", "sources": ["…"] },
  "mode": "deterministic_fallback", "modelCalls": 0, "erpWrites": 0,
  "llm": { "answered": false, "cause": "insufficient_credit", "retryable": false, "quotaCharged": false, "message": "…" },
  "budget": { "callsToday": 0, "dailyLimit": 40, "failedCallsToday": 1 } }
```

- `llm.cause` vaut `unconfigured` (aucun fournisseur réel), `quota_exceeded` (plafond quotidien atteint, y compris celui des appels échoués) ou l'une des causes d'échec du fournisseur, sauf `refusal`. `budget` n'est présent que si le fournisseur a été appelé pour ce tour.
- Le tour est enregistré dans l'historique sous le modèle `facts-fallback-v1`, compté dans `deterministicReplies` de `GET /usage` (jamais dans `successfulReplies`), et tracé dans l'audit (`agent.chat.factual_fallback` : agent, agence, cause, règle, `providerCalled`).
- **Refus du modèle** (`cause: "refusal"`) : inchangé, `422 AGENT_LLM_UNAVAILABLE`, aucun tour enregistré. Une demande déclinée n'est pas remplacée par une autre réponse.
- **Pause du fournisseur.** Après un échec qu'une nouvelle tentative ne peut pas corriger (`insufficient_credit`, `authentication`), le serveur n'appelle plus le fournisseur pendant `AGENTIC_LLM_PAUSE_SECONDS` (600 par défaut, 0 pour désactiver) : les questions suivantes reçoivent la réponse factuelle sans délai et sans alimenter le compteur des appels échoués. `GET /status` expose l'état (`llmUnavailable: { cause, until }`). La pause est en mémoire du processus : elle repart de zéro au redémarrage et n'est pas partagée entre plusieurs instances de l'API.
- **Redemander au modèle.** `retryModel: true` dans le corps de la requête force une tentative malgré la pause ; le quota s'applique normalement. Une réponse du modèle met fin à la pause.
- Si les moteurs eux-mêmes ne peuvent pas être lus, la réponse d'erreur antérieure est conservée (`503 AGENT_LLM_UNCONFIGURED`, `429 MODEL_BUDGET_EXCEEDED`, ou le statut de la cause).

Dans l'interface (`AdvancedWorkspace.tsx`), un bandeau indique que la réponse est factuelle et pourquoi ; le bouton « Redemander au modèle » n'est proposé que si cela peut aboutir (ni `unconfigured` ni `quota_exceeded`). Le moteur est affiché « Réponse factuelle · sans IA générative », jamais comme un nom de modèle.

### Ce qui part chez le fournisseur (correction du 30/12/2026, AG-01)

- **Noms de tiers remplacés par des alias.** Avant l'appel, chaque nom de client, de fournisseur et de représentant présent dans le jeu de données est remplacé, dans les constats, l'historique et la question, par un alias (`CLIENT_1`, `FOURNISSEUR_1`, `COLLABORATEUR_1`). La correspondance ne vit que le temps de la requête ; elle sert à rétablir les noms dans la réponse affichée à l'utilisateur autorisé. Le nombre de tiers masqués est renvoyé (`context.pseudonymizedThirdParties`) et tracé dans l'audit.
- **Limite déclarée dans `server/agents/pseudonymize.ts`** : la détection porte sur le nom exact (casse, accents et espaces ignorés), à partir de trois caractères. Un nom partiel ou un surnom saisi par l'utilisateur n'est pas détecté. Les montants, références de pièces et noms d'agences ne sont pas masqués.
- **Données et instructions séparées.** Les instructions voyagent dans le message système ; le texte issu de l'ERP voyage dans un bloc délimité (`<donnees_erp>`) placé avant la question, pour qu'un libellé ne soit pas lu comme une consigne.

### Échecs du fournisseur et quota (correction du 30/12/2026, AG-04)

- Un quota journalier s'applique par utilisateur (`AGENTIC_DAILY_LLM_CALL_LIMIT`, 40 par défaut) et par organisation (`AGENTIC_TENANT_DAILY_LLM_CALL_LIMIT`, 250 par défaut). Dépassement : réponse factuelle avec `llm.cause: "quota_exceeded"` (le fournisseur n'est pas appelé) ; `429 MODEL_BUDGET_EXCEEDED` seulement si les moteurs ne peuvent pas être lus.
- L'unité est réservée avant l'appel. **Si le fournisseur échoue, elle est rendue** : l'appel n'est pas décompté (`quotaCharged: false`) et il est compté à part (`failedCallsToday`). Seul un appel auquel le fournisseur a répondu reste décompté, y compris lorsque la réponse n'a pas pu être enregistrée (`500 AGENT_CHAT_NOT_SAVED`).
- L'échec porte une cause lisible par programme, sans le texte du fournisseur : `timeout` (504), `rate_limited`, `insufficient_credit`, `authentication` (503), `refusal` (422), `unreachable`, `provider_error`, `empty_response`, `other` (502). Depuis le 01/01/2027, ces statuts ne sont renvoyés que pour `refusal` ou lorsque les moteurs ne peuvent pas être lus : dans les autres cas la cause figure dans `llm.cause` d'une réponse factuelle (HTTP 200). Le code d'erreur reste `AGENT_LLM_UNAVAILABLE` ; le champ `retryable` indique si la même demande peut aboutir plus tard. Tableau complet : [`../../API_DOCUMENTATION.md`](../../API_DOCUMENTATION.md).

### Fournisseur Claude (Anthropic)

`server/llm/anthropic-provider.ts` appelle l'API Messages avec le SDK officiel `@anthropic-ai/sdk`, côté serveur uniquement. Particularités à connaître :

- Modèle par défaut `claude-opus-5-6` (remplaçable par `ANTHROPIC_MODEL`). Ce modèle exige une rétention de données de 30 jours sur le compte ; un compte en « zero data retention » doit choisir un autre modèle.
- Le raisonnement du modèle est toujours actif et facturé comme des tokens de sortie. Le plafond de réponse demandé par l'agent (320 ou 440 tokens) est donc augmenté d'une marge de raisonnement ; la consommation enregistrée est celle renvoyée par l'API, raisonnement compris.
- `ANTHROPIC_EFFORT` vaut `low` par défaut, adapté à des réponses courtes fondées sur des faits fournis et au délai de 15 secondes de l'endpoint.
- `temperature` n'est pas transmis : les modèles Claude actuels rejettent les paramètres d'échantillonnage.
- Repli sur refus activé (`fallbacks: "default"`) : si le modèle décline une demande pour une raison de politique, l'API la rejoue sur un modèle de repli ; le nom du modèle réellement utilisé est enregistré avec le message. Un refus de toute la chaîne produit `422 AGENT_LLM_UNAVAILABLE` avec `cause: "refusal"` (ce document annonçait 502 avant la correction du 30/12/2026), jamais une réponse inventée.
- Les erreurs du fournisseur sont converties en codes stables (`ANTHROPIC_AUTH_FAILED`, `ANTHROPIC_RATE_LIMITED`, `ANTHROPIC_BAD_REQUEST`, `ANTHROPIC_INSUFFICIENT_CREDIT`…) sans recopier le message du fournisseur ni la clé ; chacune porte une cause (`server/llm/errors.ts`) qui détermine le statut HTTP renvoyé au navigateur. Un crédit insuffisant produit donc une réponse factuelle avec `llm.cause: "insufficient_credit"` (et `503` si les moteurs ne peuvent pas être lus).

État de vérification au 27/12/2026 : les tests unitaires passent avec un client simulé. Un appel réel a authentifié la clé mais l'API a répondu `400 – credit balance is too low` : **aucune conversation réelle n'a donc pu être vérifiée** tant que le compte n'a pas de crédit API.

État de vérification au 01/01/2027 : même résultat (`insufficient_credit`, HTTP 400) par un appel direct au fournisseur configuré. La réponse factuelle a été vérifiée sur les cinq Agents et quatre profils (55 questions, 55 réponses, un seul appel au fournisseur) ; **le mode `llm_grounded` reste vérifié uniquement avec un fournisseur simulé.**

## Gouvernance et limitations

- Tous les endpoints utilisent les principaux JWT vérifiés par le backend ; les accès par organisation et agence sont contrôlés côté serveur.
- Les actions sont en lecture seule ; les recommandations et approbations ne peuvent pas écrire dans l'ERP.
- Les agents restent déterministes dans leurs calculs. LLM = interface conversationnelle **groundée**, pas orchestration autonome de transactions.
- L'audit serveur enregistre créations, investigations, approbations et appels au chat, avec les références et décisions, mais pas de secrets.
- La migration 008 centralise le workflow tenant dans un JSONB verrouillé : correct pour un **MVP borné**, à normaliser en tables métier à plus grande échelle.
- Pas encore de garanties d'un worker actif sans supervision, de file de messages externe, de canaux email/push ni de gestion HA.
- Connexion ERP LAI réelle, SSO production, modes d'approbation multi-niveaux, permissions métier finalisées et tests de charge restent requis avant production.

## Tests

```bash
npm run typecheck
npm run agentic:typecheck
npm run agentic:build
npx vitest run server/agents/workspace.api.test.ts
npx playwright test --config dashboards/agentic-ai/playwright.config.ts
```

Les tests API couvrent les organisations, les agences, la concurrence des versions, le double contrôle humain, la lecture des notifications et le refus de fausse IA. Le test chat injecte un modèle **stub** (ne démontre pas qu'un appel Gemini réel fonctionne). Les tests navigateur simulent explicitement la réponse API pour vérifier que les pages React utilisent le backend et non l'état de démonstration.

La CI générale OCR / Copilot doit toujours être réparée indépendamment.


## Agentic v2 — intégration contrôlée

Les vues Agentic v2 réutilisent la même source de données et le périmètre agence que les API
BI/Data Science. Endpoints ajoutés :

- GET /api/v1/agentic/workspace/predictions?agency=Sfax : prévision pilote du CA mensuel
  (correction du 30/12/2026, DS-01). Le modèle s'appelle désormais
  linear-trend-naive-gated-v2.0.0 : une tendance linéaire par moindres carrés ordinaires.
  Il était publié sous le nom « ridge_trend » sans avoir jamais été une régression ridge.
  Il n'est admis que s'il devance la meilleure référence naïve (dernière valeur, moyenne de
  l'historique, même mois de l'année précédente à partir de 24 mois) d'au moins 10 % de
  WAPE, sur une fenêtre de sélection puis sur une fenêtre de test distincte, avec au moins
  8 origines glissantes, et sous les plafonds WAPE <= 35 % et |biais| <= 30 %. Sinon
  `predictions` est vide et `referenceForecast` porte la référence naïve, étiquetée comme
  telle ; si même la référence dépasse les plafonds, rien n'est affiché. Tous ces seuils
  sont des paramètres non validés par le métier (server/ds-policy.ts). Règle complète :
  docs/DATA_SCIENCE_FORECAST_POLICY.md. Le résultat porte sa version, la version de la
  politique, la date de clôture et son statut. NON CERTIFIÉ POUR PRODUCTION.
- GET /api/v1/agentic/workspace/signals : alertes métier pour les reviewers, avec agence,
  source, date d'arrêté et acquittement. POST /signals/scan est réservé à l'admin et
  n'utilise que les sources locales autorisées. POST /signals/:id/acknowledge trace l'accusé.
- GET /api/v1/agentic/workspace/actions : paquets d'actions issus d'une recommandation
  réellement approuvée par un autre acteur autorisé. GET /actions/:id/export fournit un
  dossier JSON de transmission manuelle et trace l'export. Aucun ERP write-back.
- Missions quatre étapes persistantes : cadrage, analyse, validation humaine, préparation
  du paquet approuvé, avec statut par étape. Les anciennes missions JSONB restent lisibles.

Pour activer le scanner automatique uniquement sur l'organisation de démonstration hors
production, définir AGENTIC_PROACTIVE_DEMO=1 sur le processus agentic:worker.
La source peut être DEMO_DATA_SOURCE=extractions; les fichiers historiques restent non
rapprochés ERP. En production, il faut encore un connecteur ERP LAI validé par tenant,
un scheduler surveillé, de l'observabilité, et l'homologation des modèles et des droits.

Exécution QA :
  npm run typecheck
  npm run agentic:typecheck
  npm run agentic:build
  npx vitest run server/agents/predictive.test.ts server/agents/agentic-v2.api.test.ts server/agents/workspace.api.test.ts

Les prédictions expérimentales ne sont jamais des autorisations d'action et ne créent
pas de demandes d'approbation. Les alertes et dossiers restent read-only, aucun email,
WhatsApp, règlement, mouvement de stock ou commande ne sont envoyés automatiquement.
