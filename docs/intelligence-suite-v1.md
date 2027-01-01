# AI-NÉGOCE Intelligence Suite — V1

Un seul cockpit React, organisé comme un logiciel de gestion classique : menu horizontal pour les trois modules, menu latéral contextuel, onglets métier et zone de travail commune.

## Démarrage

À la racine du dépôt, avec Node 22+ (Node 24 recommandé), suivre les prérequis backend et configuration du README principal.

```bash
npm ci
npm --prefix dashboards/bi-standard-v6 ci
npm run suite:dev
```

Ouvrir http://localhost:8444/suite. Le lanceur local (`START-AI-NEGOCE.cmd`, `npm run launch`) ouvre `/suite?connect=sandbox` : la suite se connecte seule au sandbox local, puis retire le paramètre de l'adresse ; le jeton reste en mémoire. Le portail historique reste disponible à la racine http://localhost:8444/. La maquette isolée est disponible à /platform/suite-preview/ ; ses données sont fictives. Aucune clé, donnée de production ou session n'est ajoutée au dépôt.

## Architecture

- `dashboards/agentic-ai/src/App.tsx` : portail et session existants, route /suite.
- `dashboards/agentic-ai/src/suite/navigation.ts` : configuration des menus et identifiants.
- `dashboards/agentic-ai/src/suite/SuiteNavigation.tsx` : menus horizontaux, latéraux et onglets.
- `dashboards/agentic-ai/src/suite/analytics/model.ts` : indicateurs, règles de comparaison et ventilations, sans dépendance React.
- `dashboards/agentic-ai/src/suite/analytics/ComparisonWorkspace.tsx` : filtre A/B, graphiques, tableaux, exports CSV/JSON, détail des formules.
- `dashboards/agentic-ai/src/suite/suite.css` : thème classique, isolé du portail historique.
- `dashboards/agentic-ai/src/suite/theme.css` : même thème appliqué aux pages Agentic et aux outils communs, sous `.suite-shell` seulement ; le portail historique garde son apparence.
- `dashboards/agentic-ai/src/suite/datascience/` : module Data Science natif (16 vues React). `model.ts` dérive les vues du contrat analytique sans React ni réseau, `ui.tsx` fournit tableaux, tuiles et graphiques, `DataScienceWorkspace.tsx` assemble les vues.
- `dashboards/data-science/index.html` : ancien tableau de bord à 16 pages ; il n'est plus intégré à `/suite` et reste accessible depuis le portail historique (« Plateformes BI / DS »).
- `dashboards/unified-suite/prototype/` : maquette de conception indépendante, HTML/CSS/JS ; pas de connexion ERP.

## Organisation fonctionnelle

| Module | Groupes |
| --- | --- |
| Data Analytics | Activité & finances : synthèse, rentabilité, créances, encaissements, qualité ; ventes & clients : ventes, clients, articles, devis/commandes ; achats & stocks : stock, achats, fournisseurs, réceptions/mouvements. |
| Data Science | 16 vues existantes : direction/clients, prévisions/risques, opérations/simulations, contrôle/modèles. |
| Agentic AI | Quatre entrées à onglets, reprises de la maquette V1. Centre de pilotage : vue d'ensemble, agents, plateformes et connexions ; assistant métier : AI Director, quatre spécialistes, laboratoire de décision ; actions & validations : missions, approbations, notifications, centre d'actions ; historique & audit. Les onglets non autorisés pour le profil ne sont pas proposés. |

BI 360 et V6 détaillées sont conservées sous « Analyses détaillées BI ». Les fonctions Smart OCR et Copilot de l'ERP d'origine restent dans leur application existante : elles ne font pas partie de cette intégration V1.

## Module Data Science natif

Les 16 vues affichent exclusivement `dataScience.analysis` et `insights` de `GET /api/v1/analytics/overview`, c'est-à-dire le même snapshot, la même agence et la même période que Data Analytics et Agentic AI. Le navigateur ne calcule aucun indicateur métier : il met en forme, trie, filtre et exporte.

| Groupe | Vues | Contenu |
| --- | --- | --- |
| Vue du jour & clients | Vue du jour, Clients 360° & RFM, Tâches & équipes | CA observé, récence, courbe mensuelle avec prévision pilote, priorités ; segments RFM ; renvoi vers les missions Agentic |
| Prévisions & risques | Prévisions & tendances, Risques clients, Ventes croisées, Encaissements & relances | Modèles par agence et famille face à leur référence naïve, demande par article ; test du modèle de non-réachat ; associations d'articles ; balance âgée et relances |
| Opérations & simulations | Stock intelligent, Fournisseurs, Production, Rentabilité & scénarios | Positions sous seuil et transferts à examiner ; volumes et délais documentaires ; marge par client et article, sensibilités |
| Contrôle & modèles | Qualité & anomalies, Impact des actions, Modèles & validation, Assistant de direction, Sources de données | Couverture et rapprochements ; registre de tous les modèles évalués ; provenance du jeu |

Règles d'affichage :

- **Production** et **Impact des actions** n'ont pas de données dans le jeu analysé : la vue l'indique et liste les données requises (pour la production, les tables `Doc_Ent_Prod_Of`, `Doc_lignedet_Prod_of`, `Doc_ligneens_Prod_of`, `Doc_Ent_Prod_Prog` et `tab_besoinmat` du dictionnaire IAINEG). Aucun chiffre n'est estimé à la place.
- Une prévision de modèle n'est tracée que si le pilote devance la meilleure référence naïve de la marge fixée dans `server/ds-policy.ts` ; à défaut, le serveur renvoie la référence naïve, étiquetée comme telle (règle et seuils non validés : [DATA_SCIENCE_FORECAST_POLICY.md](DATA_SCIENCE_FORECAST_POLICY.md) ; le rendu de ce cas dans la suite n'a pas été revérifié dans un navigateur le 30/12/2026). Le mois en cours, incomplet, est dessiné à part et n'est jamais relié à la courbe des mois clos.
- Quand la période contient moins de dix mois clos, les modèles mensuels s'abstiennent ; la vue l'explique et propose « Analyser l'historique 2025–2026 ».
- « Modèles homologués » vaut toujours 0 : le contrat fixe `verifiedProduction=false`. « Pilote admissible » signifie test chronologique réussi sur le jeu courant, pas homologation.
- « Créer mission » envoie au serveur un sélecteur (type, agence, identifiants) et la référence du snapshot ; montants et libellés sont recalculés côté serveur. Une confirmation précède chaque création ; rien n'est écrit dans l'ERP.
- Chaque export CSV porte la référence du snapshot, la source, l'arrêté, la période et l'agence ; les cellules texte commençant par `=`, `+`, `-` ou `@` sont neutralisées.

## Comparaison et gouvernance

Deux périmètres indépendants (A et B) : période inclusive et agence autorisée. Chaque périmètre est demandé au même endpoint analytique via la session existante. Les révisions incompatibles sont refusées. Écart = A − B ; variation = (A − B)/abs(B) ; pourcentage non calculable si B = 0. Les taux comparent également des points de pourcentage. Aucun KPI manquant n'est traité comme zéro. Les classements non exhaustifs affichent N/D pour les entités absentes. Les montants TND détaillés utilisent trois décimales. Les exports incluent les deux périmètres et leur provenance. Les barres représentent l'amplitude des valeurs, avec les montants signés affichés.

Le stock et le portefeuille de créances sont des positions à l'arrêté, pas des cumuls historiques. Les marges partielles affichent leur couverture; les réceptions physiques, le TTC et les catégories non exposées restent N/D. Les prévisions et agents conservent les limitations existantes. Aucun write-back ERP ajouté.

## Vérifications

```bash
npm run suite:test
npm run agentic:typecheck
npm run agentic:build
node --check dashboards/unified-suite/prototype/app.js
node --check dashboards/unified-suite/prototype/icons.js
npx playwright test --config dashboards/agentic-ai/playwright.config.ts dashboards/agentic-ai/tests/suite-data-science.spec.ts
```

`suite:test` et `ds:decision:test` passent `--experimental-strip-types` à Node : sans cette option, Node 22 antérieur à 22.18 refuse les fichiers `.ts`.

Tests de validation : couverture de la navigation, formules, dates, révisions, absences de données, alignement des mois. Pour recette interactive : lancer le backend et le portail ; connecter une identité sandbox ; comparer deux agences/périodes ; vérifier exports et N/D ; ouvrir les 16 vues DS ; revenir aux agents et tester le flux d'approbation sans écriture ERP. Confirmer séparément les permissions, les résultats et les sources avec les données réelles avant livraison client.
