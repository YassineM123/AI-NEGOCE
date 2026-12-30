# Data Science — règle d'admission des prévisions

> Rédigé le 2026-12-30 à partir de `server/ds-policy.ts` (version `ds-policy-2026-12-30.1`), `server/forecast-evaluation.ts`, `server/decision-forecasts.ts`, `server/sku-demand-model.ts` et `server/agents/predictive.ts`.
> **Aucun seuil de ce document n'est validé par le métier.** `server/ds-policy.ts` qualifie chacun de « paramètre non validé par le métier » et porte le marqueur `validation: "parametres_non_valides_par_le_metier"`. Leur validation est le point (e) de [`audit/DECISIONS_EN_ATTENTE.md`](audit/DECISIONS_EN_ATTENTE.md).
> **Aucun modèle n'est homologué** : les réponses portent `verifiedProduction: false`. Ce document remplace les règles décrites dans les documents Data Science antérieurs (seuils fixes sur quatre mois de test), qui ne sont plus celles du code.
> Constats d'origine : DS-01, DS-02, DS-03, DS-08, DS-11 dans [`audit/AUDIT_COMPLET_2026-12-30.md`](audit/AUDIT_COMPLET_2026-12-30.md).

## La règle

Une prévision issue d'un modèle n'est publiée que si ce modèle **devance la meilleure référence naïve d'une marge fixée**, sur des points qui n'ont pas servi à le choisir. Sinon, c'est la référence naïve qui est montrée, **étiquetée comme référence naïve**. Si la référence elle-même dépasse les plafonds d'erreur, rien n'est affiché.

| Décision (`admission.decision`) | Ce qui est affiché | Statut hérité (`status`) |
|---|---|---|
| `model_admitted` | La prévision du modèle | `backtested_pilot` |
| `naive_reference_retained` | La référence naïve, dans `referenceForecast`, avec son libellé ; `predictions` reste vide | `rejected_backtest` |
| `rejected` | Rien | `rejected_backtest` |
| `insufficient_history` | Rien | `insufficient_history` |

Le champ `reason` explique chaque décision en français, avec le gain mesuré.

## Le déroulé de l'évaluation

Série mensuelle, mois clos uniquement, évaluation à origine glissante et à un pas (`evaluateSeries`, `server/forecast-evaluation.ts`). Entre parenthèses : le nom du paramètre dans `DS_POLICY.forecast` et sa valeur.

1. **Historique minimal.** Il faut `minTrainMonths` (6) mois d'apprentissage avant la première origine et au moins `minOriginsForReference` (4) origines : 10 mois clos pour afficher quoi que ce soit. Le nombre d'origines est plafonné à `maxOrigins` (12).
2. **Admission possible à partir de `minOriginsForAdmission` (8) origines**, soit 14 mois clos. En dessous, aucun candidat n'est évalué : seule une référence naïve peut être montrée.
3. **Deux fenêtres distinctes.** Les origines sont partagées en une fenêtre de sélection (les plus anciennes) et une fenêtre de test (la moitié la plus récente). Le candidat est choisi sur la fenêtre de sélection (WAPE le plus faible) et jugé sur la fenêtre de test.
4. **Marge sur la référence.** Le candidat est admis si son gain relatif `1 − WAPE modèle / WAPE référence` atteint `minRelativeGain` (0,10) sur la fenêtre de test **et** sur la fenêtre de sélection (`requireSelectionWindowGain`). La référence est la meilleure des références naïves sur la fenêtre de test.
5. **Plafonds absolus.** Modèle admis ou référence retenue doivent rester sous `maxWapeRevenue` (0,35) pour le CA et les encaissements, `maxWapeSkuDemand` (0,45) pour la demande par article, et `maxAbsBias` (0,30) en biais relatif.
6. **Saisonnalité.** Une méthode saisonnière — référence ou candidat — n'est utilisable qu'avec `seasonalMinMonths` (24) mois et une autocorrélation d'ordre 12 significative après retrait de la tendance (`seasonalityZ`, 2,326), mesurée sur ce qui précède la fenêtre de test.
7. **Bandes.** La bande est formée des quantiles empiriques `bandLowerQuantile` (0,05) et `bandUpperQuantile` (0,95) des erreurs observées à chaque horizon, à partir de `bandMinErrors` (6) erreurs ; sinon aucune bande n'est publiée et `bandReason` le dit. Le commentaire de `server/ds-policy.ts` précise que la couverture mesurée sur le banc d'essai est d'environ 75 à 85 % : **la bande est descriptive, ce n'est pas un intervalle de confiance calibré**.

## Références et candidats par module

| Module | Fichier | Références naïves | Candidats | Horizon | Plafond WAPE |
|---|---|---|---|---|---|
| CA et encaissements (suite, onglet Data Science) | `server/decision-forecasts.ts` | Dernier mois ; moyenne de l'historique ; même mois de l'année précédente | Moyenne mobile 3 mois ; moyenne mobile 6 mois ; tendance linéaire | 3 mois | 0,35 |
| Demande par article et par agence | `server/sku-demand-model.ts` | Dernière observation ; moyenne de l'historique ; même mois de l'année précédente | Moyenne mobile 3 mois | 1 mois | 0,45 ; au moins `skuMinPositiveMonths` (8) mois de demande positive |
| Prévision pilote de l'espace Agentic | `server/agents/predictive.ts` | Dernière valeur ; moyenne de l'historique ; même mois de l'année précédente | Tendance linéaire (`linear-trend-naive-gated-v2.0.0`) | 1 mois | 0,35 |

La « tendance linéaire » est une droite des moindres carrés ordinaires dont la pente mensuelle est bornée à `trendSlopeCapShareOfMean` (0,25) de la moyenne. Elle était publiée sous le nom `ridge_trend` ; ce n'était pas une régression ridge.

Conditions d'entrée propres aux séries de CA et d'encaissements : au moins `minObservedShare` (0,8) de mois réellement observés, historique net non négatif, au plus `maxHistoryMonths` (60) mois retenus. Pour un modèle admis, les trois horizons ne sont publiés que si chacun dispose d'une bande.

## Ce qui n'est pas soumis à cette règle

Lu dans le code le 2026-12-30 ; ces chiffres sont servis par la même vue d'ensemble analytique.

| Sortie | Fichier | Règle réellement appliquée |
|---|---|---|
| `advancedModels.collections` (recouvrement) | `backtestCollections`, `server/data-science-advanced.ts` | **Ancienne règle** : quatre derniers mois retenus, meilleur de trois candidats (dernier mois, moyennes mobiles 3 et 6 mois) choisi sur ces mêmes quatre mois, prévision publiée si son WAPE est au plus 0,45. Aucun gain exigé sur une référence naïve, aucune fenêtre de sélection distincte, seuil écrit en dur hors de `DS_POLICY`. |
| `advancedModels.inactivity` (proxy d'inactivité client) | `backtestCustomerInactivity`, même fichier | Score de Brier comparé à la prévalence globale, amélioration minimale de 0,002 écrite en dur |
| `advancedModels.suppliers` (délais de facturation fournisseur) | `backtestSupplierDocuments`, même fichier | Règle propre, hors de `DS_POLICY` |
| Prévision de BI 360 (`GET /api/v1/bi/360/forecasting`) | `server/bi/forecasting.ts` | Projection naïve déclarée comme telle, avec une erreur mesurée sur des mois retenus ; ce n'est pas un modèle |

Le recouvrement est donc évalué deux fois avec deux règles différentes : par `server/decision-forecasts.ts` (règle de ce document, plafond 0,35) et par `backtestCollections` (ancienne règle, plafond 0,45). L'affirmation « toute prévision publiée a battu une référence naïve » **n'est pas vraie pour `advancedModels.collections`**. Le message du commit `41eb380` qualifie d'ailleurs le regroupement des seuils de « partiel » (DS-08).

## Totaux et dénominateurs

`buildDecisionForecasts` renvoie au plus `listLimit` (100) séries, mais `totals` compte toutes les séries évaluées : `evaluated`, `admitted`, `naiveReferenceRetained`, `rejected`, `insufficientHistory`, `returned`. Un taux d'admission se calcule sur `evaluated`, jamais sur la liste renvoyée.

## Autres seuils de la même politique

`server/ds-policy.ts` regroupe aussi, avec le même statut « non validé » : la fenêtre client de 365 jours ancrée sur la date d'arrêté et les seuils de récence (30 et 90 jours) ; le quantile de « valeur haute » (0,75) ; la fenêtre de 90 jours du taux de ventes et la réserve de 30 jours du donneur pour les transferts de stock ; les seuils d'affinité (20 paniers, 5 co-occurrences, support 0,005, lift supérieur à 1, taux de fausses découvertes de 0,05 par Benjamini–Hochberg) ; la sensibilité prix de 3 %. Changer une valeur impose de changer `DS_POLICY_VERSION`, faute de quoi deux résultats ne sont plus comparables.

## Ce qui est vérifié, et ce qui ne l'est pas

- `server/forecast-bench.test.ts` est un banc d'essai statistique à graines fixes (DS-11), relancé le 2026-12-30 pour cette rédaction : 11 tests réussis. Il vérifie notamment qu'un bruit blanc est admis comme modèle dans **au plus 10 % de 200 tirages** (et non jamais), qu'aucun modèle n'est admis avec moins de 8 origines, qu'une tendance bruitée est admise, qu'une saisonnalité plantée n'est retrouvée qu'avec 24 mois d'historique, qu'une demande intermittente n'est jamais admise, et il mesure la couverture de la bande. Ce sont des séries simulées, pas des données d'entreprise.
- Aucune prévision n'a été confrontée à des données réelles de l'ERP : le jeu par défaut est synthétique.
- Les seuils sont des choix d'analyste. La règle garantit qu'un modèle affiché a battu une référence naïve sur l'historique disponible ; elle ne garantit pas qu'il la battra ensuite.
