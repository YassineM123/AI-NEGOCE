# AI-NÉGOCE Intelligence Suite — Data Science décisionnelle

## Démarrer le sandbox

```bash
npm ci
npm --prefix dashboards/bi-standard-v6 ci
npm run suite:dev
```

Le portail React est disponible à http://localhost:8444/suite. Connecter une identité de sandbox puis choisir Data Science. Utiliser « Historique 2025–2026 » ou une période personnalisée pour les modèles mensuels. Suivre le README pour initialiser le jeu synthétique PostgreSQL. Le filtre d'agence est appliqué côté serveur.

## Moteurs intégrés au snapshot gouverné

| Vue | Calcul | Décision à examiner |
| --- | --- | --- |
| Stock intelligent | Quantité et seuil, couverture indicative à partir des ventes brutes des 90 derniers jours, surplus, candidats dormants | Transfert inter-agences préservant le seuil du donateur et, si disponible, 30 jours de ventes observées ; besoin résiduel au seuil |
| Encaissements et relances | Factures ouvertes à l'arrêté dans le périmètre de dates, priorité ancienneté puis montant, échéancier contractuel 30/60/90 | Examiner une relance auprès de Finance |
| Clients 360° et RFM | Identifiants stables par agence, récence, factures positives distinctes, CA net avec avoirs, quartile de valeur | Réactiver, fidéliser, suivre |
| Ventes croisées | Support, confiance directionnelle, lift par panier facture et agence ; seuil 10 paniers / 3 occurrences / lift >1 | Considérer une proposition commerciale en vérifiant le stock et la marge |
| Prévisions | Baselines dernier mois, moyennes mobiles 3/6 mois et saisonnalité 12 ; quatre mois de test walk-forward, seuil WAPE 35%, biais 30% | Trois mois non clos publiés seulement si pilote admissible |
| Rentabilité et scénarios | Marge brute par article et client avec coûts complets, sensibilité CA +3% à volume et coût constants | Examiner les groupes à faible marge ; simulation, non prix optimal |
| Fournisseurs | Commande → facture, montants documentaires et derniers prix unitaires observés par SKU/agence | Vérifier prix/unités/dates et conditions avant arbitrage |
| Contrôles | Couverture des données, backtests, abstentions et sources | Ne jamais extrapoler une donnée indisponible |

Les vues disposent de tableaux détaillés, exports CSV du périmètre autorisé (snapshot, source, dates, agence), et accès à l'agent métier compétent. L'export contient les lignes retournées par l'API, limitées à 100 par vue. Accéder à l'agent ne crée ni mission, ni commande, ni transfert, ni relance automatique. Toute action ERP reste désactivée.

## Limites bloquantes avant recette client

- Jeu de données réel et historique continu ; confirmer correspondance SKU, unités, réservations, ruptures, délais et seuils.
- Paiements documentés ≠ rapprochement bancaire. Pas de prédiction bancaire ou décaissements sans données de trésorerie.
- Factures fournisseurs ≠ bons de réception ; pas de score OTIF ni prédiction du délai physique sans réception et date promise.
- RFM et règles d'association descriptives ; le pilote d'inactivité ne prouve pas la résiliation contractuelle. Pas de CLV future ni causalité.
- Prix +3% est une variation illustrative à volume/coût constants, pas une recommandation tarifaire optimale.
- La bande de prévision est ± MAE historique, pas un intervalle de confiance calibré.
- Production (BOM, capacités, MRP), impact causal (décisions et résultats) et monitoring de dérive en exploitation nécessitent des sources additionnelles ; restent indiqués comme non disponibles.

## Tests

```bash
npm run ds:decision:test
npm run suite:test
node --check dashboards/data-science/governed-ds.js
npx vitest run server/data-science-platform.test.ts server/analytics-platform.test.ts
npm run agentic:typecheck
npm run agentic:build
```

Validation humaine obligatoire. Définitions métier, tolérances de forecast, qualité des données et permissions doivent être validées par LAI avant toute utilisation réelle.
