# AI-NÉGOCE — Intégration des trois plateformes

## Architecture mise en place (sandbox)

Trois interfaces reliées dans la même branche :
- **BI 360 Enterprise** : dashboards/bi-360/ (React + TypeScript, cartes KPI interactives, 15 onglets déclarés dans `dashboards/bi-360/src/App.tsx`).
- **Data Science** : dashboards/data-science/ (HTML/JS ; calculs serveur gouvernés, prévisions pilotes backtestées et limites explicites).
- **Agentic AI** : dashboards/agentic-ai/ (React + Vite, 4 spécialistes déterministes et AI Director dans server/agents/).

**Point d'entrée unique** : http://127.0.0.1:8444. Le Command Center sert BI 360 sur /platform/bi/ via son serveur React interne, Data Science sur /platform/ds/ et utilise le proxy /api vers Express localhost:3001. L'ancien dashboard Data Analyse HTML/CSV est retiré du chemin applicatif et du dépôt. Le portail ne publie pas les extractions CSV : BI 360 et Data Science lisent le snapshot API autorisé, ou affichent N/D lorsqu'un domaine n'est pas disponible.

Pour lancer le backend et les trois dashboards avec une seule commande :

    npm run dev:all

Le portail démarre sur `http://127.0.0.1:8444`, lance automatiquement l'API locale sur le port `3001` et le serveur BI 360 React interne sur le port loopback `8461` (variable `BI360_PORT`). BI 360 est exposé sous `/platform/bi/`, Data Science sous `/platform/ds/`.

## Mise à jour du 30 décembre 2026

Ce document décrit le poste de développement. Trois points ont changé avec les corrections de l'audit du 30 décembre 2026 :

- **Autorisations.** Les modules détaillés de BI 360 (`/api/v1/bi/360/*`) exigent une permission par domaine : un rôle `commercial` ne lit plus la rentabilité, les achats ni les finances. Matrice implémentée le 2026-12-30, à valider par le propriétaire : [SECURITY_MODEL.md](SECURITY_MODEL.md).
- **Filtres.** Une agence inconnue de la source répond 404 `AGENCY_NOT_FOUND` (et non plus 200 avec des zéros) ; une période inversée répond 400. Détail : [../API_DOCUMENTATION.md](../API_DOCUMENTATION.md).
- **Origine unique hors développement.** La pile de conteneurs reproduit cette origine avec un proxy (`deploy/proxy/Caddyfile`) : `/`, `/suite`, `/platform/bi/`, `/platform/bi-demo/` et `/api/*`. Le prototype Data Science hérité (`/platform/ds/`) et la maquette (`/platform/suite-preview/`) n'y sont pas servis, et BI Standard V6 (`/platform/bi-v6/`) n'a pas de build. La pile n'a jamais été exécutée sur ce poste : [../DEPLOYMENT_GUIDE.md](../DEPLOYMENT_GUIDE.md).

## Session commune

En développement, un seul clic « Connecter la session sandbox » crée la session locale. Le jeton reste **en mémoire dans l'application React parente** : il n'est ni stocké dans un navigateur ni transmis aux iframes.

BI 360 et Data Science interrogent le parent par des messages strictement limités aux opérations context et overview. Le parent vérifie l'origine, la fenêtre émettrice et les permissions analytics.bi.read / analytics.ds.read avant d'appeler l'API avec son token. Les iframes ne reçoivent jamais le jeton. BI 360 peut demander une navigation vers AI Director ou un spécialiste ; le parent n'accepte que les destinations autorisées. La déconnexion parent révoque l'accès au niveau de l'interface.

**Ce flux de développement n'est pas du SSO production.** L'OIDC réel, les politiques CSP et une revue de sécurité des iframes restent obligatoires.

## Données, filtres et cohérence

Le sélecteur central agence + période pilote les trois applications. Périodes disponibles : T3 2026 (2026-07-01 → 2026-09-30), T4 2026 (2026-10-01 → 2026-12-31) et 2026 (2026-01-01 → 2026-12-31).

Le backend fournit un snapshot versionné depuis /api/v1/analytics/overview, avec tenant, agence, dates, source et date d'arrêté. Les trois vues affichent le même snapshotId, CA HT et créances en TND à trois décimales dans leur bandeau « Snapshot partagé ». Le nouveau BI 360 React récupère directement ce contrat partagé ; il ne consomme pas les anciens endpoints BI locaux sur SQLite.

**Mode connecté (BI + Data Science)** : le même appel gouverné /api/v1/analytics/overview renvoie maintenant insights, un agrégat descriptif fondé sur les ventes postées TND, filtrées sur les mêmes agences et dates. Il inclut évolution mensuelle, documents uniques, clients distincts, top clients, récence, concentration, indicateur de variation entre mois clos, couverture des coûts et disponibilité des sources. Les 15 onglets BI 360 (Cockpit, Ventes, Clients, Articles, Rentabilité, Commandes et devis, Finances, Encaissements, Achats, Fournisseurs, Stocks, Prévisions, Qualité, Couverture et Catalogue des KPI) affichent ces agrégats et modules descriptifs du même snapshot ; les domaines non calculables affichent N/D avec justification. Chaque carte KPI fournit une analyse au survol et un détail au clic. Aucune source CSV locale ni base SQLite parallèle n'est substituée en silence en mode connecté.

**Limites restantes** : les simulations locales Data Science restent accessibles seulement en mode non connecté. La version connectée Data Science reçoit les calculs serveur du même dataset et des mêmes filtres (portefeuille, récence, tendances, pilote CA seulement s'il devance la meilleure référence naïve — sinon la référence naïve, étiquetée comme telle —, stocks, créances et scénarios ; règle et seuils non validés : [DATA_SCIENCE_FORECAST_POLICY.md](DATA_SCIENCE_FORECAST_POLICY.md)). modelServingVerified=false : aucun modèle n'est homologué en production. Les modules sans données complètes affichent N/D. Les rapports des quatre spécialistes Agentic et d'AI Director utilisent désormais les mêmes agences et les mêmes dates from/to que BI/DS. La date d'arrêté du dataset reste distincte de la période sélectionnée ; aucune série historique de stock n'est reconstruite. Les coûts par facture, échéances et PMP demeurent indisponibles sur l'extrait IAINEG. L'API repose sur les datasets injectés/sandbox, sans connecteur officiel ERP LAI.

## PostgreSQL commun (local-dev)

L'option `UNIFIED_ANALYTICS_SOURCE=postgres` relie BI, Data Science et les cinq agents à un snapshot versionné dans le même PostgreSQL qui stocke les missions. Voir [guide de démarrage](UNIFIED_POSTGRES_DEMO.md).

## Démarrage

Depuis la racine du dépôt :

    npm ci
    # Configurer le sandbox local avec AUTH_MODE=local-dev et HOST=127.0.0.1
    npm run dev:all

Ouvrir http://127.0.0.1:8444, choisir « Plateformes BI / DS » puis « Connecter la session sandbox ». Sélectionner ensuite « BI 360 · Intelligence » ou « Data Science · Studio ».

## Validation

    npm run typecheck
    npm run agentic:typecheck
    npm run agentic:build
    npx vitest run server/analytics-platform.test.ts server/data-science-platform.test.ts server/agents/period-sync.api.test.ts
    npx playwright test --config dashboards/agentic-ai/playwright.config.ts

Le test serveur valide les permissions, l'isolation des agences/organisations, les filtres agence/période BI, Data Science et Agentic, les missions datées et les conversations sans fuite entre périodes. Le test navigateur multi-plateformes utilise explicitement des réponses HTTP mockées pour vérifier la **vraie navigation, la session unique, les mêmes KPI et le même snapshot après changement agence/période**. Aucun test ne prouve encore une connexion à l'ERP LAI réel.

## Reste avant production

1. API ERP LAI réelle, source de vérité et contrôles de rapprochement des KPI.
2. Étendre les analyses Data Science connectées aux champs absents (co-achats, fournisseurs, production, impact), homologuer les comparaisons métier et vérifier les périodes sur données ERP LAI.
3. Homologuer les modèles prédictifs sur données réelles avec jeux de validation chronologiques, calibration et monitoring MLOps (la tendance linéaire actuelle, publiée auparavant sous le nom « ridge » à tort, reste expérimentale ; les seuils de `server/ds-policy.ts` sont des paramètres non validés).
4. Authentification OIDC/SSO production, CSP et durcissement du portail.
5. Exploiter PostgreSQL durablement et homologuer les workflows Agentic existants : missions datées, conversations datées, approbations séparées, notifications in-app et audit serveur. Les missions créées avant l'ajout des périodes sont des dossiers legacy « toutes dates » et n'apparaissent pas dans les trois sélections datées du portail.
6. Correction de la pipeline qualité générale (OCR, Copilot).

La synchronisation des **KPI partagés** et de la session de développement est opérationnelle ; le système complet n'est pas encore un produit ERP connecté en production.


## Convention de filtrage Agentic — démonstration

- **Ventes, clients et CA** : uniquement les lignes postées appartenant à la période sélectionnée, à la source autorisée et à l'agence autorisée. Les scénarios Business Strategy partent de cette même base.
- **Revenue Growth** : fenêtres d'observation bornées par la date de fin sélectionnée et l'arrêté. Lorsqu'un historique antérieur complet de 90 jours est inaccessible, aucune classification « nouveau / croissance / décroissance » ne peut être affirmée.
- **Financial Strategy** : factures *émises* durant la période et solde encore ouvert à la date d'arrêté de la source. Ce montant n'est pas une photographie historique des encaissements à la fin de T3.
- **Supply Chain** : les stocks n'ont qu'une position à la date du snapshot. T3 n'affiche donc pas un faux stock historique si l'arrêté est en T4, et renvoie **N/D**.
- **AI Director** : communique les filtres aux spécialistes. Le plan, la trace d'exécution, les constats, les sources et la prédiction pilote utilisent les mêmes filtres.
- **Mission persistée** : chaque nouveau dossier mémorise l'agence, les bornes from/to et leur empreinte ; le changement de filtre du portail ne réécrit jamais une mission déjà enregistrée.
- **Conversation / brief** : le résumé sans tokens, les questions factuelles et l'historique sont liés à l'agence ET à la période. Un turnId réutilisé avec une autre période est refusé.
- **Revue humaine** : les approbations et paquets d'action héritent de la période de leur mission.
- **Alertes proactives** : distinctes des rapports analytiques ; basées sur l'arrêté de la source, non rétro-calculables pour une période antérieure.

Pour la démo : connecter le sandbox, choisir **Sfax / T3 2026**, ouvrir BI puis Data Science puis un agent. Vérifier que les ventes et créances utilisent T3 et que le stock affiche N/D si l'arrêté est plus récent. Basculer sur **Sfax / T4 2026** et constater les nouveaux rapports, puis sur Tunis Centre pour contrôler l'isolation d'agence. Ne pas assimiler « aucun résultat » à un chiffre zéro sans preuve.
