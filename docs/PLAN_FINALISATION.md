> **Document historique du 27 décembre 2026 — mesures non régénérées depuis ; ne pas communiquer à un client. État actuel : voir [audit/AUDIT_COMPLET_2026-12-30.md](audit/AUDIT_COMPLET_2026-12-30.md).**

# AI-NÉGOCE Intelligence Suite — plan de finalisation

État constaté le 27 décembre 2026 sur la branche `feature/intelligence-suite-v1-unified`. Ce plan dit ce qui fonctionne et a été vérifié, ce qui a été fait lors de la dernière session de travail, et ce qui reste, dans l'ordre où cela peut avancer.

## 1. Où en est le logiciel

Le logiciel est la suite ouverte par `START-AI-NEGOCE.cmd` : `http://127.0.0.1:8444/suite`, trois modules dans un même cadre, une session, une agence et une période communes.

| Module | État | Source des chiffres |
| --- | --- | --- |
| Data Analytics | Comparaison de deux périmètres, 13 vues | Serveur, snapshot gouverné |
| Data Science | 16 vues natives : 12 alimentées, 2 renvois vers Agentic (tâches, assistant), 2 explicitement sans données (production, impact) | Serveur, même snapshot |
| Agentic AI | 5 agents, missions, approbations, notifications, centre d'actions, rapports | Serveur ; le chat demande un fournisseur LLM |

Ce qui borne tout le reste : **les chiffres viennent d'un jeu synthétique**. Aucune donnée de l'ERP IAINEG n'est connectée, aucun modèle n'est homologué, aucune écriture dans l'ERP n'existe. Les écrans le disent.

Mesures du 27/12/2026 sur ce poste :

| Vérification | Résultat |
| --- | --- |
| `npm run typecheck`, `npm run agentic:typecheck`, `npm run agentic:build` | Sans erreur |
| `npx vitest run` | 696 tests : 664 réussis, 32 ignorés (tests PostgreSQL sans `TEST_DATABASE_URL`), 0 échec |
| `npm run suite:test` / `npm run ds:decision:test` | 15 / 15 et 12 / 12 |
| `npx playwright test --config dashboards/agentic-ai/playwright.config.ts` | 40 tests : 38 réussis, 2 ignorés par construction |

Deux réserves sur ces mesures, à connaître avant de s'y fier :

- Les tests navigateur non simulés appellent l'API locale, limitée à 120 requêtes par minute. Après une exécution complète il restait 3 requêtes sur 120 : une seconde exécution lancée dans la minute fait échouer un ou deux tests de l'ancien portail (BI 360, vue adaptative), qui passent seuls. La configuration de recette (`RECETTE_REAL_API=1`) démarre sa propre API avec une limite de 1 000.
- À deux reprises, `vitest` a échoué en bloc avec « Cannot read properties of undefined (reading 'config') » sur tous les fichiers, puis a réussi à la relance sans aucun changement. La cause n'a pas été trouvée ; quatre tentatives de reproduction ont échoué.

## 2. Ce qui a été fait lors de la session du 27/12/2026

1. **Tests remis au vert.** Le lanceur génère le jeu de démonstration avec une fin de période au 20/10/2026, alors que l'oracle BI et le banc d'essai Copilot sont figés au 30/06/2026 : 78 tests échouaient localement. Les tests lisent maintenant une copie canonique générée sous `var/qa/`, sans toucher aux données de démonstration.
2. **Fournisseur Claude (Anthropic)** pour le chat des agents et le planificateur du Copilot, à côté de Gemini (`LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`). Vérifié avec un client simulé seulement : l'appel réel a authentifié la clé puis a été refusé pour crédit insuffisant.
3. **Module Data Science natif.** L'onglet affichait l'ancien tableau de bord dans un cadre, avec un second menu et un écran « session requise » même connecté. Il est remplacé par 16 vues dans le style de la suite, alimentées par le serveur. Détail : `docs/intelligence-suite-v1.md`.
4. **Le lanceur ouvre la suite connectée** au lieu de la maquette à chiffres fictifs ; la maquette reste dans le menu.
5. **Agentic : fin des chiffres de démonstration en session connectée.** AI Director, « Mes agents » et « Historique & audit » affichaient « 5 missions », « 3 décisions », la mission M-2026-014 à 72 % et un journal local, alors que le serveur n'avait aucune mission. Ces pages lisent maintenant le serveur. La carte Revenue Growth explique aussi un résultat vide sur une période trop courte pour comparer deux fenêtres de 90 jours.
6. **Préparation IAINEG.** Correspondance entre le dictionnaire de la base et le jeu attendu par la suite, avec un projet de vues en lecture seule : `docs/erp/IAINEG_READ_MODEL.md`. Non vérifié, la base n'étant pas accessible.

## 3. Décisions attendues

Ces points ne peuvent pas être tranchés par le développement.

| # | Décision | Pourquoi elle bloque |
| --- | --- | --- |
| D1 | Créditer le compte API Claude, ou revenir à Gemini | Aucune conversation réelle avec un agent n'a pu être vérifiée |
| D2 | Donner accès à une copie de la base IAINEG, ou à défaut à un interlocuteur qui connaît ses codes | Sans cela, tout chiffre « réel » reste hors de portée ; dix questions précises attendent dans `docs/erp/IAINEG_READ_MODEL.md` |
| D3 | Désigner la branche de référence | `AGENTS.md` cite `feature/unified-ai-analytics-platform`, le `README` cite `feature/ai-negoce-complete-demo`, le travail est sur `feature/intelligence-suite-v1-unified` |
| D4 | Choisir la base de coût de la marge (prix de revient ou PMP) et les définitions de KPI | Conditionne BI, rentabilité et agent Business Strategy |
| D5 | Nommer un responsable métier pour valider les seuils (inactivité à 90 jours, relances, réapprovisionnement) | Les seuils actuels sont des valeurs de démonstration |

## 4. Ce qui reste, par lot

Chaque lot indique ce qu'il lui faut pour démarrer et comment on saura qu'il est terminé.

### Lot 1 — Données réelles en lecture seule

- **Prérequis :** D2, D4.
- **Travaux :** restaurer la sauvegarde sur une instance isolée ; répondre aux dix questions ; corriger et créer les vues `ai_read` ; écrire l'extraction vers le snapshot PostgreSQL ; pseudonymiser les tiers pour les jeux de test.
- **Terminé quand :** le CA mensuel par site de la suite retrouve l'agrégat `statistique` de l'ERP, les créances retrouvent `View_TiersSolde`, le stock retrouve `view_stk_art_detaille`, et un responsable financier a signé les écarts résiduels.

### Lot 2 — Data Science

Fait : vues, registre des modèles évalués, comparaison à une référence naïve, abstention sur historique insuffisant.

| Reste | Prérequis | Terminé quand |
| --- | --- | --- |
| Registre persistant : version de modèle figée par révision du snapshot, promotion et retour arrière validés par une personne | Aucun | Une promotion laisse une trace d'audit et peut être annulée |
| Surveillance de dérive : erreur du pilote et distribution des entrées comparées entre la révision de promotion et la révision courante | Registre persistant | Une dérive au-delà du seuil rétrograde le modèle et crée un signal |
| Intervalles calibrés : la bande actuelle est ± l'erreur moyenne du test, pas un intervalle de confiance | Aucun | La couverture mesurée sur les mois de test est affichée avec la bande |
| Risque client individuel : aucun score publié aujourd'hui, le modèle de non-réachat n'ayant pas battu le taux historique | Lot 1 | Un modèle bat la référence sur données réelles, avec table de calibration |
| Production | Lot 1 (tables `Doc_Ent_Prod_*`) | Suivi des ordres et des consommations ; pas de planification à capacité finie, l'ERP n'ayant ni gamme ni capacité |
| Impact des actions | Missions approuvées datées et résultat observé ensuite | Un écart mesuré contre un groupe de comparaison |
| Délai de réception et taux de service fournisseur | Lot 1 (bons de réception `BR`) | Remplacement du délai « commande → facture » par un délai de réception |

### Lot 3 — Agents

Les cinq agents répondent sur toutes les périodes et agences testées, appliquent le filtre de période et refusent une agence non autorisée. Le cahier des charges compte 253 exigences : 34 sont couvertes partiellement, 219 ne sont pas démontrées (`docs/agentic/CDC_CAPABILITY_MATRIX_253.csv`). Ces statuts n'ont pas changé pendant cette session.

Ordre proposé, par dépendance de données :

1. **Sans nouvelle donnée :** expiration et révocation des approbations ; durée de conservation des conversations.

   Fait : Revenue Growth applique un seuil de matérialité. Un écart inférieur à 10 % de la fenêtre précédente classe le client « stable » ; un plancher en dinars (`minChangeTnd`) existe mais vaut 0 tant qu'aucun montant n'est validé (D5). Mesure sur le jeu fictif, année 2026 : 473 clients sur 500 restent classés (192 en hausse, 201 en baisse, 39 inactifs, 41 nouveaux), 27 passent en stables ; avec un plancher de 5 000 TND, 382 restent classés. Le seuil ne suffit donc pas à réduire la file sur ce jeu, où presque tous les clients varient fortement d'un trimestre à l'autre : la file reste une liste triée par priorité, pas une sélection.
2. **Avec le Lot 1 :** Financial Strategy sur les vraies échéances et impayés (`encrecouvrement`, `encimpann`) ; Supply Chain sur les réservations et réceptions ; Business Strategy sur la base de coût décidée.
3. **À confirmer ou hors de portée :** le dictionnaire ne montre pas de lignes de relevé bancaire (`encreleve` ne porte aucun montant). Un solde par compte bancaire pourrait se déduire de la balance comptable (`balancecpte`) croisée avec le compte de chaque banque (`nosbanques.cptecompta`) ; c'est une piste à vérifier, pas un acquis. Une trésorerie prévisionnelle demande en plus les décaissements à venir. Les capacités de production sont absentes de la base.
4. **Écriture dans l'ERP :** reste désactivée. Elle suppose une interface validée par l'éditeur, l'idempotence et une approbation à expiration.

### Lot 4 — Interface de la suite

| Reste | Remarque |
| --- | --- |
| Pages Agentic au style de la suite | Elles fonctionnent dans le cadre de la suite mais gardent l'ancien habillage |
| Smart OCR et Copilot dans la suite | Ils vivent dans l'application d'origine (port 8443) |
| Période par défaut | « T4 2026 » ne couvre que vingt jours de données. Chaque module l'explique désormais : Data Analytics signale les durées observées différentes et propose « Comparer à durée égale » (sur le bac à sable, l'écart de CA passe de −80,0 % à −15,5 %), Data Science propose l'historique complet, Revenue Growth dit pourquoi il n'a rien classé. La période par défaut elle-même n'a pas changé : aucune période fixe ne convient aux trois modules, et une période déduite de la date d'arrêté reste à concevoir |
| Montants du bandeau de snapshot | Affichés sans séparateur de milliers ; ce format est un contrat vérifié par les tests de rapprochement entre les trois tableaux de bord, à changer partout en même temps |

### Lot 5 — Mise en production

Inchangé par cette session et toujours ouvert : identité d'entreprise (OIDC), stockage objet et antivirus des pièces, file de traitement, supervision, sauvegarde et restauration, quotas par organisation, environnement de recette. Voir `REMAINING_BLOCKERS.md`.

## 5. Points d'attention

- `server/data.ts` et `tests/` contiennent des jeux d'essai dont certains libellés ressemblent à des raisons sociales existantes. Ils sont étiquetés fictifs, mais des noms manifestement inventés éviteraient toute confusion.
- `ANTHROPIC_MODEL` vaut par défaut `claude-opus-5-6`, qui exige une rétention de données de trente jours sur le compte.
- La clé API a été placée dans `.env`, qui n'est pas suivi par Git. `.env.example` ne contient aucune clé.

## 6. Vérifications à rejouer après chaque lot

```bash
npm run typecheck
npm run agentic:typecheck
npm run agentic:build
npm run suite:test
npm run ds:decision:test
npx vitest run
npx playwright test --config dashboards/agentic-ai/playwright.config.ts
```

Avec une base PostgreSQL jetable dans `TEST_DATABASE_URL`, ajouter les tests `*.pg.test.ts`.
