# Centre d’actions & alertes intelligentes — P1

Dans /suite, connecter le sandbox puis **Agentic AI → Centre d’actions**.
Ce centre réunit les alertes proactives et les missions issues de Data Science.
Le filtre d’agence s’applique ; les alertes à l’arrêté et les dossiers existants ne
sont pas masqués par un changement de période BI.

## Règles (administrateur de l’organisation)

| Règle | Valeurs par défaut et calcul | Agent |
|---|---|---|
| Stock | Positions admissibles strictement sous seuil; pas de prévision de rupture | Supply Chain |
| Créances | Encours échus ≥ 1 000 TND, facture documentée à l’arrêté | Financial Strategy |
| CA | Baisse ≥ 20 % entre deux mois complets consécutifs | Revenue Growth |
| Client important | CA net ≥ 1 000 TND sur 12 mois glissants, aucune vente positive depuis ≥ 90 jours, identifiant stable | Revenue Growth |
| Marge | Marge brute ≤ 10 % par article, CA positif et coûts complets sur 12 mois glissants | Business Strategy |

Les données absentes ne deviennent pas zéro. Les sources âgées de >90 jours,
futures ou invalides sont refusées. Les alertes non reconfirmées ne sont pas
présentées comme résolues. Une source modifiée invalide les preuves du dossier.
Un scan manuel est disponible pour l'administrateur. Le worker lit le même snapshot
PostgreSQL que les tableaux de bord si UNIFIED_ANALYTICS_SOURCE=postgres, sans
fallback silencieux sur le jeu legacy. L'espacement des nouvelles notifications
est de 7 jours par agence et règle par défaut ; les états à examiner restent visibles.

## Suivi métier

Détection → preuve → création explicite d'un brouillon unique → analyse
déterministe du constat (pas une nouvelle action autonome) → revue par un autre
acteur habilité → export JSON du dossier approuvé. Aucun ordre, transfert, paiement,
ajustement, relance client ni écriture ERP. Une alerte acquittée peut encore être
transformée en dossier, mais n'est pas une approbation.

## Notifications

Application : notifications persistantes lorsque PostgreSQL est connecté. Le worker
séparé est lancé avec DATABASE_URL et AGENTIC_PROACTIVE_DEMO=1, exclusivement
pour l'organisation synthétique active autorisée. La source analytique doit être
récente et la règle activée.

Email et WhatsApp : **désactivés par défaut**. Le code fournit une file durable et
un adaptateur de relais HTTPS par canal; aucun compte, destinataire ou fournisseur
réel n’est livré/configuré. Un opérateur configure côté serveur les routes par
organisation/agence (un destinataire autorisé par canal) et une URL HTTPS fixe
pour son propre relais email/WABA. Le relais doit authentifier le Bearer,
respecter Idempotency-Key, vérifier l'autorisation du destinataire et effectuer
l'envoi via le fournisseur approuvé (template/consentement WhatsApp si nécessaire).
Ne jamais placer ces secrets dans VITE_ ou GitHub.

- AGENTIC_ALERT_EXTERNAL_SANDBOX=1 (opt-in, environnement non-production uniquement)
- AGENTIC_ALERT_EMAIL_WEBHOOK et AGENTIC_ALERT_EMAIL_TOKEN
- AGENTIC_ALERT_WHATSAPP_WEBHOOK et AGENTIC_ALERT_WHATSAPP_TOKEN
- AGENTIC_ALERT_ROUTES_JSON, ex. structure fictive :
  {"demo-fictive":{"Sfax":{"email":"operator@example.invalid","whatsapp":"+21600000000"}}}

L'administrateur active ensuite chaque canal dans le Centre d’actions. Seuls les
nouvelles notifications éligibles sont placées en file. Le relais ne reçoit
aucun identifiant client, montant, référence métier ou contenu de recommandation :
seulement canal, destinataire, identifiant idempotent et message générique
d'invitation à se connecter. Un 2xx = **accepté par le relais**, jamais preuve de
réception. Pas de relance automatique après résultat ambigu (timeout, erreur serveur,
lease expirée) afin d'éviter les doublons. Les notifications en attente devenues
obsolètes/traitées sont annulées. Les événements finaux sont conservés 90 jours.

## Recette

npm run typecheck
npm run agentic:typecheck
npx vitest run server/agents/action-center.api.test.ts
npx playwright test --config dashboards/agentic-ai/playwright.config.ts action-center.spec.ts

Les tests de transport utilisent un relais simulé; aucune notification réelle
n'est envoyée. Avant usage client : valider les seuils sur historique réel, la
qualité des données, les droits, le relais et ses politiques d'envoi.
