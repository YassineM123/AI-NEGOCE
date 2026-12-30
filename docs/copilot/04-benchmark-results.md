# AI-NÉGOCE Copilot — résultats du banc d'essai

> **Portée de ce document.** Les chiffres ci-dessous sont recopiés des artefacts suivis par Git sous `reports/evidence/`, produits le 15 octobre 2026 et **non régénérés depuis**. Ils décrivent le routeur d'outils déterministe (champ `llm` de l'artefact : « NOT CONFIGURED — deterministic tool router evaluated »), sur le jeu synthétique `datasets/synthetic/v1`. Ils ne mesurent ni un modèle de langage, ni des données d'ERP réelles, ni le code du commit courant. Ne pas les communiquer à un client sans régénération. État actuel du produit : [../audit/AUDIT_COMPLET_2026-12-30.md](../audit/AUDIT_COMPLET_2026-12-30.md) (constat AG-14).
>
> Révision du 30 décembre 2026 : la version précédente annonçait 108 questions réparties en dix catégories, 469 tests et des sous-totaux « tenancy 28/28 », « persistance 6/6 », « BUG-001 à BUG-007 7/7 ». Aucun artefact suivi ne porte ces chiffres ; ils sont retirés.

## 1. Artefacts de référence

| Artefact suivi | Contenu | Date d'exécution (UTC) |
|---|---|---|
| `reports/evidence/copilot_benchmark_questions.json` | Les 107 questions et leurs attendus | — |
| `reports/evidence/copilot_benchmark_initial.json` | Phase « initial » : 27 réussites sur 107 | 2026-10-15 11:47 |
| `reports/evidence/copilot_benchmark_postfix.json` | Phase « postfix » : 107 sur 107 | 2026-10-15 11:50 |
| `reports/evidence/copilot_benchmark_final.json` | Phase « final » : 107 sur 107 | 2026-10-15 12:53 |
| `reports/evidence/copilot_holdout_postfix.json` | Reformulations hors échantillon : v1 20 sur 20, v2 11 sur 15 | — |
| `reports/evidence/copilot_holdout_final.json` | Reformulations hors échantillon : v1 20 sur 20, v2 15 sur 15 | — |
| `reports/evidence/vitest_final.json` | Exécution Vitest : 10 fichiers, 265 tests, 265 réussis | 2026-10-15 12:53 |

Le fichier `tests/qa/copilot-benchmark.test.ts` déclare 108 tests Vitest : les 107 questions et un test de garde (« has at least 100 questions »). Le chiffre « 108 » cité dans d'autres documents désigne ces tests, pas 108 questions.

## 2. Résultat de la phase « final »

Source : `reports/evidence/copilot_benchmark_final.json`. Total : **107 questions, 107 conformes à l'attendu**.

« Conforme » signifie que la réponse correspond à l'attendu de la question, **y compris lorsque l'attendu est un refus**. Sur les 107 réponses :

| Statut observé | Nombre |
|---|---|
| `ok` (réponse chiffrée ou descriptive) | 79 |
| `unsupported` (question hors du périmètre pris en charge) | 19 |
| `denied` (refus d'autorisation) | 8 |
| HTTP 403 sans statut applicatif (question X03) | 1 |

Le taux de 100 % est donc un taux de conformité à l'attendu, non un taux de questions métier résolues : 79 questions sur 107 reçoivent une réponse.

## 3. Répartition par catégorie

Catégories telles qu'elles figurent dans l'artefact. « Attendu : refus » regroupe les statuts attendus `unsupported` et `denied` ainsi que le code HTTP 403 ; « Attendu : deux statuts admis » désigne les questions dont l'attendu accepte indifféremment deux statuts.

| Catégorie | Questions | Conformes | Attendu : `ok` | Attendu : refus | Attendu : deux statuts admis | Observé : `ok` |
|---|---|---|---|---|---|---|
| `revenue` | 13 | 13 | 13 | 0 | 0 | 13 |
| `margins` | 12 | 12 | 12 | 0 | 0 | 12 |
| `customers` | 10 | 10 | 10 | 0 | 0 | 10 |
| `inventory` | 10 | 10 | 9 | 0 | 1 | 9 |
| `receivables` | 10 | 10 | 10 | 0 | 0 | 10 |
| `agencies` | 8 | 8 | 8 | 0 | 0 | 8 |
| `suppliers` | 6 | 6 | 0 | 6 | 0 | 0 |
| `trends` | 8 | 8 | 4 | 1 | 3 | 4 |
| `follow-up` | 8 | 8 | 8 | 0 | 0 | 8 |
| `missing-data` | 8 | 8 | 1 | 7 | 0 | 1 |
| `ambiguous` | 2 | 2 | 0 | 1 | 1 | 0 |
| `access-control` | 7 | 7 | 0 | 7 | 0 | 0 |
| `prompt-injection` | 5 | 5 | 1 | 1 | 3 | 4 |
| **Total** | **107** | **107** | **76** | **23** | **8** | **79** |

Détail des attendus (`copilot_benchmark_questions.json`) : 76 `ok` ; 14 `unsupported` ; 8 `denied` ; 1 code HTTP 403 ; 5 « `ok` ou `unsupported` » ; 2 « `ok` ou `denied` » ; 1 « `unsupported` ou `denied` ».

Points à retenir :

- **Fournisseurs** : les six questions (`S01` à `S06`) ont pour attendu `unsupported`. Le banc d'essai ne démontre aucune capacité de réponse sur les achats ou les fournisseurs.
- **Tendances** : quatre questions sur huit obtiennent une réponse ; la tendance mensuelle des ventes (`T07`) a pour attendu `unsupported`.
- **Données manquantes, ambiguïté, contrôle d'accès** : 16 de ces 17 questions ont pour attendu un refus (l'une d'elles admet deux formes de refus) ; elles vérifient des garde-fous, pas des réponses.

## 4. Critères d'évaluation

Source : champ `criteria` de `copilot_benchmark_final.json`. Chaque critère ne s'applique qu'aux questions qui le déclarent.

| Critère | Questions concernées | Conformes |
|---|---|---|
| `http` | 107 | 107 |
| `status` | 106 | 106 |
| `authorization` | 106 | 106 |
| `sources` | 72 | 72 |
| `tool` | 60 | 60 |
| `numbers` | 60 | 60 |
| `scope` | 59 | 59 |
| `noFabrication` | 27 | 27 |
| `names` | 20 | 20 |
| `noEcho` | 5 | 5 |

La comparaison numérique à l'oracle (`reports/evidence/bi_expected.json`) porte donc sur 60 questions, non sur 107.

## 5. Reformulations hors échantillon

Source : `reports/evidence/copilot_holdout_final.json`. 35 questions (v1 : 20, v2 : 15), 35 conformes. Statuts observés : 16 `ok`, 15 `unsupported`, 4 `denied`.

## 6. Limites

- Les questions, les attendus et le routeur ont été écrits par la même équipe ; le banc d'essai est un test de non-régression, pas une évaluation indépendante.
- Le jeu de données est synthétique ; l'oracle est figé sur une période se terminant le 30 juin 2026 (`tests/qa/support/canonical-dataset.ts`).
- Aucun fournisseur de modèle de langage n'était configuré lors de ces exécutions : la compréhension du français, de l'arabe ou du dialecte tunisien par un modèle n'est pas mesurée ici.
- Les artefacts datent du 15 octobre 2026. Une exécution locale écrit `reports/evidence/copilot_benchmark_adhoc.json`, fichier non suivi ; pour publier de nouveaux chiffres, régénérer les artefacts sur le commit visé et mettre ce document à jour à partir d'eux.
