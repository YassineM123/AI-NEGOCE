# P2 — Reporting Center & Administration

## Mode et accès
Les rapports reposent sur le snapshot BI/DS autorisé. Un rapport est immuable après génération et conserve son ID de snapshot, son périmètre, sa période demandée, la fin réellement observée, la source et les limites. Le mode ERP demeure exclusivement en lecture seule.
Le propriétaire ou un administrateur toutes agences peut lire/exporter/supprimer un rapport à condition de disposer toujours des permissions de chaque section et du périmètre. Les commerciaux sont limités aux ventes, les prévisions exigent DS, et l'activité Agentic est réservée aux managers/administrateurs. Aucun détail nominatif client n'est exporté.

## Exports et planification
- PDF A4 paginé, Excel OOXML avec cellules numériques, 3 décimales TND, onglet de provenance et cellules texte non exécutables.
- 100 rapports par organisation (suppression explicite possible), 25 plannings maximum.
- Plannings administrateur : quotidien, hebdomadaire, mensuel ; période calendaire précédente complète ; exécution à partir de 08:00 Africa/Tunis. Pas de rattrapage automatique de créneaux antérieurs. Un seul rapport par planning/créneau, sous verrou PostgreSQL. Si la source n'est pas suffisamment récente, statut explicite et nouvelle tentative dans le créneau en cours.
- Mode mémoire : historique non durable, aucune planification en arrière-plan. PostgreSQL requis pour le worker.
- Avec PostgreSQL et une organisation explicitement synthétique, activer AGENTIC_REPORTING_DEMO=1 hors production et lancer npm run agentic:worker. Source identique à BI, selon UNIFIED_ANALYTICS_SOURCE. Les emails sont désactivés par défaut ; opt-in séparé AGENTIC_REPORT_EMAIL_SANDBOX=1, URL HTTPS, jeton et destinataire fixe dans AGENTIC_ALERT_ROUTES_JSON. L'administrateur active explicitement l'envoi par planning mono-agence ou confirme un rapport manuel. Relais accepte un JSON contenant subject, recipient, attachment {filename,mimeType,base64}, message, channel, notificationId, avec clé d'idempotence. Réception HTTP 2xx = accepté par le relais, pas distribué. Aucun nouvel essai après résultat incertain. Aucun envoi réel validé dans ce lot.
- Période / qualité : N/D si historique, coûts, stock, créances ou prévision inadmissibles. Stock uniquement si la période comprend l'arrêté réel. Encours arrêté sur factures émises dans la période, non solde historique bancaire. Forecast pilote non certifié, sans action autonome.

## Administration
Administrateur toutes agences uniquement. Registre des 200 dernières identités authentifiées et des 200 événements audit récents, sans métadonnées sensibles. Les identités, rôles et révocations demeurent au fournisseur OIDC; ce registre ne crée pas de comptes ni ne modifie les claims. Le centre d'actions permet d'éditer les seuils; la supervision présente les données observées, états de missions, validations, durées, consommation de tokens effectivement déclarés (historique soumis à rétention), et snapshot. Pas de coût ou ROI inventé. La configuration worker ou LLM ne prouve pas la disponibilité réseau.

L'export/restauration JSON version 1 porte uniquement sur plannings et seuils, sans secrets ni données métier. Prévisualisation serveur, confirmation explicite, remplacement des plannings, désactivation des plannings et des canaux externes, annulation des envois en attente; historique conservé. Un envoi déjà revendiqué par le worker peut être en cours de transmission. Les sauvegardes effectives PostgreSQL doivent être administrées par l'exploitant (sauvegarde chiffrée, restauration testée dans une instance isolée, RLS et rôle vérifiés), et ne font pas partie de la restauration de configuration.

## Validation
npm run typecheck, npm run agentic:typecheck, npm run agentic:build et npx vitest run server/reporting/reporting.api.test.ts. Le workflow Intelligence Suite V1 lance également les tests existants P0/P1.
