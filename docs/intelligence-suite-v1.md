# AI-NÉGOCE Intelligence Suite — V1

Un seul cockpit React, organisé comme un logiciel de gestion classique : menu horizontal pour les trois modules, menu latéral contextuel, onglets métier et zone de travail commune.

## Démarrage

À la racine du dépôt, avec Node 22+ (Node 24 recommandé), suivre les prérequis backend et configuration du README principal.

```bash
npm ci
npm --prefix dashboards/bi-standard-v6 ci
npm run suite:dev
```

Ouvrir http://localhost:8444/suite. Le portail historique reste disponible à la racine http://localhost:8444/. La maquette isolée est disponible à /platform/suite-preview/ ; ses données sont fictives. Aucune clé, donnée de production ou session n'est ajoutée au dépôt.

## Architecture

- `dashboards/agentic-ai/src/App.tsx` : portail et session existants, route /suite.
- `dashboards/agentic-ai/src/suite/navigation.ts` : configuration des menus et identifiants.
- `dashboards/agentic-ai/src/suite/SuiteNavigation.tsx` : menus horizontaux, latéraux et onglets.
- `dashboards/agentic-ai/src/suite/analytics/model.ts` : indicateurs, règles de comparaison et ventilations, sans dépendance React.
- `dashboards/agentic-ai/src/suite/analytics/ComparisonWorkspace.tsx` : filtre A/B, graphiques, tableaux, exports CSV/JSON, détail des formules.
- `dashboards/agentic-ai/src/suite/suite.css` : thème classique, isolé du portail historique.
- `dashboards/data-science/index.html` : 16 vues historiques, intégrées au même menu par un pont iframe de même origine utilisant la session existante.
- `dashboards/unified-suite/prototype/` : maquette de conception indépendante, HTML/CSS/JS ; pas de connexion ERP.

## Organisation fonctionnelle

| Module | Groupes |
| --- | --- |
| Data Analytics | Activité & finances : synthèse, rentabilité, créances, encaissements, qualité ; ventes & clients : ventes, clients, articles, devis/commandes ; achats & stocks : stock, achats, fournisseurs, réceptions/mouvements. |
| Data Science | 16 vues existantes : direction/clients, prévisions/risques, opérations/simulations, contrôle/modèles. |
| Agentic AI | Centre de commandement, missions, agents, directeur, approbations, notifications et audit existants. |

BI 360 et V6 détaillées sont conservées sous « Analyses détaillées BI ». Les fonctions Smart OCR et Copilot de l'ERP d'origine restent dans leur application existante : elles ne font pas partie de cette intégration V1.

## Comparaison et gouvernance

Deux périmètres indépendants (A et B) : période inclusive et agence autorisée. Chaque périmètre est demandé au même endpoint analytique via la session existante. Les révisions incompatibles sont refusées. Écart = A − B ; variation = (A − B)/abs(B) ; pourcentage non calculable si B = 0. Les taux comparent également des points de pourcentage. Aucun KPI manquant n'est traité comme zéro. Les classements non exhaustifs affichent N/D pour les entités absentes. Les montants TND détaillés utilisent trois décimales. Les exports incluent les deux périmètres et leur provenance. Les barres représentent l'amplitude des valeurs, avec les montants signés affichés.

Le stock et le portefeuille de créances sont des positions à l'arrêté, pas des cumuls historiques. Les marges partielles affichent leur couverture; les réceptions physiques, le TTC et les catégories non exposées restent N/D. Les prévisions et agents conservent les limitations existantes. Aucun write-back ERP ajouté.

## Vérifications

```bash
npm run suite:test
npm run agentic:typecheck
npm run agentic:build
node --check dashboards/unified-suite/prototype/app.js
```

Tests de validation : couverture de la navigation, formules, dates, révisions, absences de données, alignement des mois. Pour recette interactive : lancer le backend et le portail ; connecter une identité sandbox ; comparer deux agences/périodes ; vérifier exports et N/D ; ouvrir les 16 vues DS ; revenir aux agents et tester le flux d'approbation sans écriture ERP. Confirmer séparément les permissions, les résultats et les sources avec les données réelles avant livraison client.
