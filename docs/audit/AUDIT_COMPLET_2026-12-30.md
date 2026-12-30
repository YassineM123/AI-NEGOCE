# Audit complet — AI-NÉGOCE Intelligence Suite

| | |
|---|---|
| Date de l'audit | 30 décembre 2026 |
| Dépôt / branche / commit | `AI-NEGOCE` · `feature/intelligence-suite-v1-unified` · `a8569ea` |
| Nature | Audit en lecture seule. Aucun commit, aucun push, aucune suppression, aucun refactoring. Ce fichier est le seul ajout au dépôt (non commité). |
| Périmètre | Suite `/suite` (Data Analytics, Data Science, Agentic AI), Reporting Center, Administration, portail Agentic hérité, BI 360, BI Standard V6, prototype Data Science hérité, maquette statique, application de bureau, application « Nexora » (ERP bac à sable, Copilot, Smart OCR), backend, base de données, tests, CI, Docker, documentation |
| Données utilisées | Jeu **synthétique** local uniquement (`demo-fictive`, arrêté au 2026-10-20). Aucun ERP client n'a été consulté. |

---

## 0. Méthode, niveau de preuve et limites

### 0.1 Niveaux de preuve utilisés dans ce rapport

| Marque | Signification |
|---|---|
| **[Obs]** | Observé en exécutant l'application ou l'API en local (64 captures d'écran, appels API authentifiés en `local-dev`) |
| **[Exé]** | Résultat d'une commande exécutée (tests, builds, requêtes) |
| **[Code]** | Lu dans le code source ; fichier et ligne cités |
| **[Calc]** | Recalcul hors ligne des formules du code sur le jeu de démonstration (pas une réponse d'API) |
| **[Lect]** | Déduit par lecture du code, comportement **non exécuté** — à confirmer avant de le traiter comme un bogue avéré |

Un constat sans **[Obs]** ni **[Exé]** n'a pas été reproduit à l'écran. Les lignes citées ont été recoupées pour les constats critiques ; quelques plages peuvent être décalées de quelques lignes.

### 0.2 Vérifications exécutées

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | Réussi |
| `npm run agentic:typecheck` | Réussi |
| `npm run agentic:build` | Réussi (bundle JS 613 kB, avertissement > 500 kB) |
| `npm run build` (application racine) | Réussi |
| `npm audit` | 0 vulnérabilité connue (333 dépendances) |
| `npm run test` (Vitest) | 58 fichiers réussis, 5 ignorés ; 665 tests réussis, 32 ignorés (les 5 fichiers `*.pg.test.ts`, faute de `TEST_DATABASE_URL`). Effet de bord : réécrit un fichier **suivi par Git** (restauré). |
| `npm run suite:test` | 16/16 |
| `npm run ds:decision:test` | 12/12 |
| Tests d'intégration PostgreSQL (5 fichiers, base jetable sur le PostgreSQL embarqué) | 32/32 |
| Playwright portail/suite (`dashboards/agentic-ai`) | 40 réussis, 2 ignorés (`connected-decisions.spec.ts`, exige `RECETTE_REAL_API=1`) |
| `npm run test:e2e` (Playwright racine, projets `desktop` + `mobile`) | **43 réussis, 3 échecs** (détail ci-dessous) |
| Parcours manuel instrumenté | 52 écrans de `/suite` (admin), 12 captures complémentaires (autres frontends, 390 px, 820 px, rôle commercial) |
| Sondes API | `/analytics/overview` (toutes périodes, périodes invalides, agence inconnue), `/bi/360/*`, `/dashboard`, agents, reporting (création, PDF, XLSX, suppression), chat |
| Mesures de latence locales | 4 appels par route |

**Détail des 3 échecs e2e racine [Exé]**

| Test | Cause établie |
|---|---|
| `AI Copilot › grounded answer…` (desktop et mobile) | Le test attend `52752842.587 TND` (jeu canonique arrêté au 2026-06-30) ; la base locale créée par le lanceur contient `52701599.202 TND` (arrêté 2026-10-20). Échec **d'environnement** : le test copie `var/ai-negoce.db` au lieu de construire son propre jeu. En CI le jeu est régénéré, donc le test y passe. |
| `BI 360 › every KPI exposes a hover analysis…` (mobile) | Reproduit deux fois : l'infobulle `.bi-kpi-hover-analysis` reste masquée en émulation tactile. Échec **réel** du projet `mobile`, invisible en CI car la CI n'exécute que `--project=desktop`. |

### 0.3 Vérifications non exécutées, et pourquoi

| Non exécuté | Raison |
|---|---|
| `docker build`, `docker compose up` | Docker n'est pas installé sur ce poste. L'analyse Docker repose sur la lecture des fichiers. |
| Conversation LLM réelle | La clé configurée n'a pas de crédit : l'API renvoie `502 AGENT_LLM_UNAVAILABLE`. Le chat déterministe (règles) a été testé ; la qualité des réponses génératives **n'a pas pu être évaluée**. |
| Accès à un ERP réel / base IAINEG | Interdit par le cadre de l'audit et sauvegarde absente du poste. Le brouillon SQL de `docs/erp/` n'a jamais été exécuté, ni par le projet ni par cet audit. |
| `connected-decisions.spec.ts` (e2e contre API réelle) | Ignoré par défaut ; à la lecture, il cible des éléments qui n'existent plus (`iframe[title="Data Analyse"]`). |
| Workflows GitHub Actions, protection de branche, visibilité du dépôt distant | Hors du poste local. |
| Build et exécution de l'application de bureau (Tauri) | Configuration lue seulement. |
| Tests de charge, tests d'intrusion actifs | Hors cadre (tests non destructifs uniquement). |
| Contenu de 99 des 101 captures `evidence/**/*.png` et des caches Chrome suivis par Git | Non ouverts un par un ; une revue humaine est nécessaire (voir OPS-01). |

### 0.4 Traces laissées sur l'environnement local

Aucun fichier du dépôt n'a été modifié. Ont été créés puis nettoyés : fichiers `reports/evidence/*_adhoc.json` (sous-produits des tests), une base PostgreSQL temporaire, un rapport de test dans le Reporting Center. Restent dans la base locale de démonstration : des lignes de journal d'audit (consultations, sessions de test) et un tour de conversation. Les dossiers ignorés par Git `dist/`, `dist-agentic/` et `test-results/` ont été régénérés. Les serveurs lancés pour l'audit ont été arrêtés.

---

## A. Synthèse exécutive

### A.1 Verdict

**AI-NÉGOCE Intelligence Suite est aujourd'hui une démonstration soignée sur données synthétiques, pas un logiciel livrable à un client payant.** Trois faits structurent ce verdict :

1. **Il n'existe aucun chemin de production.** Aucun connecteur ERP n'est implémenté (`server/app.ts:129` injecte `UnconfiguredErpAdapter`) ; en `NODE_ENV=production`, toutes les routes analytiques répondent 503. Aucun frontend ne sait s'authentifier autrement que par la session de développement. L'image Docker ne contient pas la suite.
2. **Le produit expose plusieurs vérités pour un même indicateur.** Trois moteurs de calcul coexistent, six interfaces BI se recouvrent, et un même écran affiche « Créances » à 14 556 798 DT et à 786 467 DT avec le même filtre **[Obs]**. Un directeur financier perd confiance au premier rapprochement.
3. **Une partie de l'ancien module BI 360 présente comme des faits des valeurs inventées** : objectif de chiffre d'affaires (« Budget fixé »), classification XYZ à 45/35/20 %, prévision de trésorerie à coefficients fixes, saisonnalité en sinus, « backtest » calculé sur l'échantillon d'apprentissage, dettes fournisseurs égales au cumul des achats (98,25 M TND affichés **[Obs]**). C'est contraire à la règle du projet lui-même (« No unverified … model outputs may be presented as genuine »).

### A.2 Ce qui est réellement solide

Ces points ont été vérifiés dans le code ou à l'exécution et doivent être préservés :

- **Isolation multi-locataire** : RLS `ENABLE` + `FORCE` sur toutes les tables locataires, `SET LOCAL ROLE` et `set_config(..., true)` par transaction, prédicat `organization_id` en seconde couche. Les 32 tests PostgreSQL passent **[Exé]**.
- **Configuration « fail-closed »** : pas de mode d'authentification par défaut, `local-dev` interdit en production et limité à la boucle locale, session de développement auditée.
- **Aucune écriture vers un ERP réel n'existe dans le code.** Les recommandations des agents passent par un circuit maker/checker avec contrôle de version et empreinte de la proposition.
- **Aucune injection SQL, aucune route métier sans authentification, aucun secret dans l'historique Git** (recherche sur tout l'historique).
- **Téléversements durcis** (octets magiques, nom serveur aléatoire, dédoublonnage, service du fichier en bac à sable CSP).
- **Honnêteté de la suite native** : l'onglet Data Science s'abstient (« Historique insuffisant », `verifiedProduction:false`), n'affiche aucun chiffre de maquette en session connectée, et la fausse conversation (fournisseur simulé) est refusée par le serveur.
- **Le rapport PDF/XLSX se rapproche au millime de la vue d'ensemble** pour le même périmètre **[Obs]**.
- **Socle de tests réel** : 665 tests unitaires et d'API, oracle Python indépendant sur 8 métriques.

### A.3 Les douze constats qui bloquent une mise en vente

| # | Constat | Réf. |
|---|---|---|
| 1 | Aucun connecteur ERP, aucune ingestion, 503 partout en production | PRD-01, DAT-01 |
| 2 | Aucun parcours de connexion OIDC dans les frontends | PRD-02 |
| 3 | Image Docker sans la suite, sans proxy TLS, sans worker, sans migration | PRD-03 |
| 4 | Stockage analytique plafonné à 100 000 lignes par tableau et 24 Mio par organisation, face à 403 693 en-têtes de factures et 1,55 M lignes de BL dans IAINEG | DAT-02 |
| 5 | Valeurs fabriquées présentées comme mesurées dans l'ancien BI 360 | BI-01 à BI-06 |
| 6 | Trois moteurs KPI et six interfaces BI ; définitions contradictoires (créances, marge, DSO, stock dormant, sous-seuil) | PRD-04, BI-13 à BI-18 |
| 7 | Extraits réels pseudonymisés et captures de l'ERP client suivis par Git, étiquetés « entièrement fictifs » à l'écran | DAT-03, OPS-01 |
| 8 | Modèles prédictifs sans compétence démontrée (battus par la moyenne) mais affichés « admis » ; 0,15 % des séries SKU admises | DS-01 à DS-03, DS-09 |
| 9 | L'application de bureau distribuée est la maquette fictive, pas le produit | PRD-05 |
| 10 | Les indicateurs de l'écran BI principal ne sont couverts par aucun test (2 lecteurs sur 53) ; les tests navigateur sont simulés à 86 % | TST-01, TST-02 |
| 11 | Connexion PostgreSQL en superutilisateur ; deux modèles d'autorisation contradictoires (un commercial lit finances et achats sur `/bi/360/*`) | SEC-01, SEC-02 |
| 12 | Fiscalité tunisienne incomplète (FODEC et retenue à la source absentes, timbre codé en dur, TVA par défaut à 20 %) | DAT-06 |

### A.4 Maturité par module

Échelle : 0 = absent · 1 = maquette · 2 = démonstration sur données synthétiques · 3 = pilote exploitable sur données réelles · 4 = production.

| Module | Niveau | Commentaire en une ligne |
|---|---:|---|
| Socle sécurité / multi-locataire | 3 | Conception solide ; rôles PostgreSQL et modèle d'autorisation à corriger |
| Suite — Data Analytics | 2 | Un seul atelier de comparaison A/B décliné en 13 vues ; pas de lecture simple d'une période |
| Suite — Data Science | 2 | Statistiques classiques et règles, honnêtement étiquetées, sans compétence prouvée |
| Suite — Agentic AI | 2 | Agents déterministes corrects sur le fond, valeur décisionnelle limitée, interface surchargée |
| Reporting Center | 2 | Exports valides et rapprochés ; planification et diffusion non opérationnelles |
| Administration | 1–2 | Lecture de configuration ; ni utilisateurs, ni rôles, ni sauvegardes |
| BI 360 (iframe) / BI Standard V6 | 2 | Redondants avec la suite ; à retirer |
| BI 360 hérité (port 8443) | 1–2 | Indicateurs les plus riches, mais valeurs fabriquées et autre jeu de données |
| Copilot (port 8443) | 1–2 | Routeur à expressions régulières présenté comme une IA conversationnelle |
| Smart OCR | 2 | Chaîne de téléversement solide ; pas de correction des champs, valeurs de repli inventées |
| Ingestion ERP | 0 | Inexistante |
| Déploiement / exploitation | 1 | Image incomplète, pas de sauvegarde, pas de supervision |
| Application de bureau | 1 | Affiche la maquette |

### A.5 Lecture stratégique

Le projet a accumulé cinq frontends, trois moteurs de calcul et sept workflows CI au fil de branches successives, sans jamais retirer l'existant. Le travail restant n'est pas principalement d'ajouter des fonctions : c'est de **supprimer** (surfaces redondantes, valeurs inventées, code mort), d'**unifier** (une couche sémantique, un glossaire, un formateur) et de **brancher** (ingestion ERP en lecture seule, authentification, déploiement). Tant que la phase de branchement n'a pas eu lieu sur une base réelle, aucune affirmation de performance — BI, prévision ou agent — n'est démontrable.

---

## B. Évaluation module par module

Classification : **F** entièrement fonctionnel · **P** partiellement fonctionnel · **D** démonstration uniquement · **N** non implémenté · **C** cassé · **R** redondant.

### B.1 Cartographie de ce qui existe réellement

| Surface | Adresse | Technologie | Source de données | Statut |
|---|---|---|---|---|
| Intelligence Suite | `:8444/suite` | React + Vite | Contrat gouverné `/api/v1/analytics/overview` (moteur B) | Produit cible |
| Portail Agentic hérité | `:8444/` | même application | idem + tableaux de démonstration hors session | R |
| BI 360 Enterprise | `:8444/platform/bi/` (iframe) | React | moteur B via `postMessage` | R |
| BI Standard V6 | `:8444/platform/bi-v6/` (iframe) | React (JS) | moteur B ; **proxy de développement seulement, absent du build** | R, D |
| Prototype Data Science hérité | `:8444/platform/ds/` | HTML monolithique | moteur B si connecté ; **moteur navigateur sur données simulées ou extrait embarqué si ouvert seul** | R, D |
| Maquette statique | `:8444/platform/suite-preview/` | HTML/JS | littéraux fictifs (étiquetés) | D |
| Application de bureau | Tauri | — | **la maquette statique** (`desktop/src-tauri/tauri.conf.json:7`) | D |
| Application « Nexora » | `:8443` | React (`src/`) | SQLite bac à sable ; moteurs A et L | P, R |

Trois moteurs de calcul : **A** `server/bi/*` (SQL sur SQLite → `/bi/360/*`), **L** hérité (`erp-db.ts`, `erp-bi.ts` → `/dashboard`, `/bi/360`), **B** contrat gouverné (`services.ts`, `analytics-insights.ts`, `analytics-bi-modules.ts`, `data-science-platform.ts` → `/analytics/overview`). Le catalogue sémantique `METRIC_CATALOG` n'est utilisé que par des tests. Sur 30 indicateurs du catalogue métier `data/CATALOGUE_KPI_NEGOCE.csv` : 9 alignés, 8 avec une définition différente, 3 partiels, 10 non implémentés.

### B.2 Suite — coque commune

| Fonction | Statut | Constat |
|---|---|---|
| Connexion bac à sable (`?connect=sandbox`) | F (dév.) | Seul mode de connexion existant ; rien pour la production (PRD-02) |
| Sélecteur Agence / Période du bandeau | P | N'alimente **pas** le module Data Analytics, qui gère ses propres périmètres A/B (`ComparisonWorkspace.tsx:37-38, 69`) (BI-20) |
| Période par défaut | C (métier) | « T4 2026 » = 20 jours de données : la page d'accueil affiche CA « -80.0 % », tous les modèles DS « Historique insuffisant », Revenue Growth 0 constat **[Obs]** (BI-21) |
| Identité affichée | C | « AI-NÉGOCE Distribution », « AD », « Administrateur », « Environnement démo » codés en dur (`App.tsx:1094`), affichés à l'identique en étant connecté comme commercial **[Obs]** (AG-08) |
| Liste des agences | P | Littérale, identique pour toute identité : un gestionnaire Sfax peut choisir Tunis et obtient une erreur |
| Bandeau instantané (CA, créances) | C (libellé) | « Créances · Encours à la date d'arrêté » affiche en réalité la cohorte des factures de la période ; montant brut `1463137.088` sans séparateur **[Obs]** (BI-17, BI-27) |
| Navigation latérale | P | 20 entrées en mode BI, jusqu'à 4 niveaux ; ouvrir un outil commun bascule l'en-tête sur « Agentic AI » (`App.tsx:430`) |
| « Analyses détaillées BI » | R / C en build | Mène à une page d'un autre style visuel et par défaut à BI V6, absent du build de production (PRD-04) |
| Lien « Maquette interactive » | D | Maquette fictive accessible depuis la navigation du produit (PRD-06) |
| Titre d'onglet | — | Toujours « AI-NÉGOCE \| Agentic Command Center » **[Obs]** |
| Contrôle d'accès par rôle | P | Les pages interdites affichent un refus correct, mais les entrées de menu ne sont pas masquées et trois appels 403 polluent la console **[Obs]** |
| Adaptation 390 px / 820 px | F | Pas de débordement horizontal **[Obs]** ; libellés de groupe masqués sous 800 px |

### B.3 Suite — Data Analytics (13 vues)

Les 13 vues sont **le même composant** (`ComparisonWorkspace`) paramétré par une liste de métriques : deux périmètres A et B, quatre cartes, un tableau « Tous les KPI », un graphique, un export. Il n'existe pas de lecture simple « une période, un tableau de bord ».

| Vue | Statut | Constat |
|---|---|---|
| Synthèse | P | Fonctionne ; par défaut compare 20 jours à 92 jours (avertissement présent, bouton « Comparer à durée égale ») |
| Ventes | P | « Séries » toujours N/D ; panier moyen calculé dans le navigateur, avoirs inclus au dénominateur |
| Clients | P | Top-N : colonne B « N/D » pour la plupart des lignes **[Obs]** ; « Clients analysés 220 » vs « Clients distincts 227 » selon l'écran |
| Articles | P | « Quantités », « Liens article » N/D |
| Rentabilité | P | Libellé « Taux de marque sur coûts connus » ici, « Taux de marge » dans l'onglet DS pour le même 19,3 % **[Obs]** |
| Créances (intitulé du modèle : « Recouvrement ») | P | DSO N/D ; cohorte et portefeuille coexistent |
| Encaissements | P | « Taux de recouvrement » toujours N/D |
| Qualité & couverture | P / R | Répète le graphique de Rentabilité **[Obs]** |
| Commandes & devis | N | Cinq métriques, toutes N/D en permanence |
| Stock | P | Rotation, stock nul, stock négatif, PMP : N/D |
| Achats | P | Taux de réception, retards : N/D |
| Fournisseurs | R | Mêmes quatre métriques que Achats ; OTIF N/D |
| Réceptions & mouvements | P | « Mouvements documentés 30 000 » identique pour A et B **[Obs]** ; pas de dimension |
| Export CSV / JSON | F | Échappement correct (`csvCell`) |
| Modale de détail | P | Pas de fermeture par Échap ni de gestion du focus |

Environ un tiers des métriques déclarées sont N/D en permanence (21 sur 74 n'ont pas de lecteur). Aucune polarité (une hausse des créances et une hausse du CA ont la même couleur).

### B.4 Suite — Data Science (16 vues)

Aucun modèle servi n'est de l'apprentissage automatique : statistiques classiques (naïf, moyenne mobile, tendance linéaire) et règles déterministes, recalculées à chaque requête, évaluées sur 4 points.

| Modèle / vue | Nature réelle | Statut | Verdict |
|---|---|---|---|
| Prévision CA `ridge-trend-v1.0.0` (`server/agents/predictive.ts`) | Tendance linéaire MCO (le « ridge » `+3` change la pente de 0,4 %) | D | **Remplacer.** WAPE 2,55 % contre 1,52 % pour la simple moyenne historique **[Calc]** ; admis sur seuils absolus (35 %), sans comparaison à une référence |
| Prévisions décisionnelles `ds-decision-forecast-v1` | Famille naïve (dernier mois, moyennes 3/6, saisonnier 12) | D | **Améliorer.** 52 séries admises sur 72, dont 21 « saisonnières » alors que le générateur n'a aucune saisonnalité **[Calc]** |
| Demande SKU `sku-demand-walkforward-v1` | Naïf / moyenne mobile / saisonnier | D | **Remplacer.** 10 séries admises sur 6 533 (0,15 %) **[Calc]** ; une prévision admise vaut 0 unité |
| Réapprovisionnement, point de commande, stock de sécurité, quantité économique | Règle : écart au seuil ERP, réserve 30 jours | N | Non implémenté en tant que modèle ; seuils du jeu synthétique tirés au hasard |
| Segmentation RFM | Règle (30/90 jours, quartile) | P | **Améliorer.** Dépend du filtre de période : un même client change de segment (DS-04) |
| Classification ABC / XYZ | ABC sur valeur de stock (moteur A) ; **XYZ fabriqué** | N / C | Voir BI-02 |
| Inactivité client | Harnais d'évaluation (taux par classes, embargo 90 jours) | P | **Conserver le harnais, ne publier aucun score.** Rejeté sur le jeu synthétique, ce qui est correct |
| Risque de paiement | Balance âgée + règle de priorité | P | Balance à conserver ; aucun score par client ou par facture |
| Prévision d'encaissements | Deux modèles, deux règles d'admission | P | Fusionner |
| Délai fournisseur | Décalage commande → facture (pas réception) | D | Seuil d'admission impossible à manquer sur le jeu synthétique |
| Affinité produits | Support / confiance / lift | D | 4 règles fondées sur 3 co-occurrences sur 3 323 paniers : fausses découvertes |
| Analyse de marge, « Marge si prix +3 % » | Arithmétique à volume constant | P | Conserver, renommer « sensibilité » |
| Détection d'anomalies | Seuils fixes | N | Aucun détecteur statistique |
| Scénarios −10 / 0 / +15 % | Arithmétique, étiquetée comme hypothèse | P | Rendre paramétrable |
| Registre « Modèles pilotes admis X / Y » | Compteur côté navigateur | C (lecture) | Dénominateur tronqué (DS-03) |
| Vues « Production », « Impact des actions » | — | N | Pages explicatives vides |
| Registre de modèles, versions, dérive | — | N | Versions = constantes de chaîne ; rien n'est persisté |

### B.5 Suite — Agentic AI

Les cinq « agents » sont des fonctions déterministes pures, sans modèle de langage. Le LLM n'intervient que dans le chat, après un routeur à règles.

| Élément | Statut | Constat |
|---|---|---|
| Revenue Growth | P | Correct et testé à la main ; 0 constat sur la période par défaut |
| Financial Strategy | P | « Créances échues 147 191,757 TND » avec le filtre par défaut contre 12,49 M dans l'onglet BI **[Obs]** : l'échu dépend de la période |
| Supply Chain | P | S'appuie sur les seuils aléatoires du jeu synthétique |
| Business Strategy | P | Produit des scénarios, **aucune recommandation** |
| AI Director | P | Classement alphabétique à priorité égale ; porte `snapshot_date` jamais satisfaite : expression régulière doublement échappée (`decision-gates.ts:70`) **[Code]** |
| Missions, exécution, annulation | P | Disparaissent de la liste quand on change la période |
| Approbations maker/checker | F (mécanique) | Séparation, contrôle de version, empreinte : solides. Le valideur approuve un **nombre** de constats, pas leur contenu ; exige deux comptes admin/manager distincts |
| Chat déterministe | F | 200, `mode:"deterministic"`, 0 jeton **[Obs]** |
| Chat génératif | Non vérifiable | 502 uniforme quelle que soit la cause ; l'échec est décompté du quota **[Obs]** |
| Alertes proactives, rappels | P / D | Formulaire non stylé, libellés qui se chevauchent **[Obs]** ; rappels « in-app » uniquement, worker non déployé |
| Laboratoire de scénarios | D | Paramètre `days` inutilisé ; « J+30 » fixe |
| « Tâches & équipes », « Assistant de direction » | N | Pages explicatives |
| Journal d'audit | P | Inondé par `analytics.overview.viewed` et les investigations répétées **[Obs]** |
| Mise en page | — | Page d'ensemble très longue ; bloc « Centre décisionnel » dupliqué ; style visuel différent des deux autres modules ; bouton mort « Lancer une investigation » (`App.tsx:939`) ; « Paramètres » annonce encore « API et données communes à brancher » |

Aucun agent ne chiffre l'impact attendu d'une recommandation, et aucun suivi du résultat après décision n'existe.

### B.6 Reporting Center et Administration

| Fonction | Statut | Constat |
|---|---|---|
| Création de rapport | P | 5 sections fixes (`sales, finance, stock, forecast, operations`) ; pas de modèle par destinataire |
| Export PDF | F | Fichier valide, 3 pages ; rapproché au millime avec la vue d'ensemble **[Obs]** ; caractères hors Latin-1 (arabe) perdus **[Code]** |
| Export XLSX | F | Fichier valide ; noms d'onglets en anglais ; « Taux de marge brute » exporté `19.133114772535304` **[Obs]** |
| Reproductibilité | N | Ni révision ni empreinte ; suppression définitive ; plafond de 100 rapports |
| Planification | D | Ne peut pas se déclencher : date d'arrêté antérieure à aujourd'hui, worker absent du déploiement, drapeau de démonstration |
| Envoi par e-mail | D | Relais webhook en bac à sable seulement ; n'affiche jamais un faux « envoyé » |
| Envoi WhatsApp | N | Absent |
| Administration — utilisateurs et rôles | N | Aucune gestion ; rôles issus du jeton |
| Administration — politique LLM, configuration, source | P | Lecture et quelques réglages |
| Sauvegarde / restauration | N | Aucun outillage |
| Journal d'audit | P | Ajout seul pour le rôle applicatif (droits `SELECT/INSERT`) ; pas d'export ni de rétention |

### B.7 Interfaces BI redondantes et application héritée

| Surface | Statut | Ce qu'elle apporte en propre | Décision recommandée |
|---|---|---|---|
| Page « Plateformes » + `UnifiedExperience` | R | Rien (« Modèles homologués » = `0` codé en dur, `UnifiedExperience.tsx:88`) | Retirer de la suite |
| BI 360 Enterprise (iframe, 15 onglets) | P, R | Fenêtre d'explication par carte, catalogue des KPI | Porter l'explication par carte dans la suite, puis retirer ; **export CSV cassé** (BI-23) |
| BI Standard V6 (14 pages) | D, R | Comparaison entité contre entité | Retirer ; hors build, comparaisons par défaut arbitraires (tranche « 91+ » contre « 61-90 ») |
| BI 360 hérité, port 8443 (9 onglets) | P | Seul à proposer objectifs, DSO, dettes fournisseurs, remises, ABC, stock dormant, marge négative, alertes prix, diagnostics, simulations | Retirer les écrans ; **réutiliser les définitions** une fois recalculées sur le jeu commun et débarrassées des valeurs fabriquées |
| Maquette statique | D | Référence de design (polarité des écarts, filtres par dimension, lignes source) | Garder comme cible de conception, sortir du build |
| ERP bac à sable (Ventes, Achats, Stocks, Finance) | P, R | Mini-ERP qui écrit dans SQLite | Hors périmètre d'un produit décisionnel branché sur un ERP existant ; à isoler comme outil de démonstration |
| Copilot | D | Réponses gabarit par routeur à expressions régulières | Voir AG-13 ; ne pas le présenter comme une IA |
| Smart OCR | P | Chaîne de téléversement et de validation | Voir UX-07 ; pas de correction des champs extraits |

### B.8 Analyse par persona

| Persona | Ce qu'il peut faire aujourd'hui | Ce qui lui manque pour décider | Verdict |
|---|---|---|---|
| **Dirigeant** | Voir CA, marge, encours, stock sur données synthétiques ; lire les constats des agents | Une page d'accueil lisible en 30 secondes (elle ouvre sur une comparaison à −80 %) ; objectifs réels ; tendance sur 12 mois avec N-1 ; trois priorités chiffrées ; une seule valeur par indicateur | Non utilisable en l'état |
| **Directeur financier** | Balance âgée du portefeuille, encaissements, export PDF/XLSX rapproché | DSO défini et unique ; dettes fournisseurs réelles (règlements absents du modèle) ; BFR ; prévision de trésorerie fondée sur les échéances ; TTC/HT explicite ; FODEC, retenue à la source, timbre ; multidevise | Non utilisable : chiffres contradictoires entre écrans |
| **Comptable** | Téléverser et valider une facture fournisseur (bac à sable) | Corriger un champ OCR ; lettrage ; impayés et effets ; rapprochement avec le journal des ventes de l'ERP ; séparation saisie / validation | Démonstration seulement |
| **Acheteur** | Montants facturés par fournisseur, décalage commande → facture | Commandes en cours (toujours 0), délais de réception réels, taux de service, historique chronologique des prix, quantité minimale de commande | Non utilisable |
| **Gestionnaire de stock** | Valeur du stock, positions sous le seuil ERP, propositions de transfert | Rotation et couverture par article, ruptures (exclues des alertes), dormant défini une seule fois, quantité à commander fondée sur la demande et le délai | Non utilisable : cinq définitions du « sous seuil » |
| **Directeur commercial** | Top clients, concentration, segments de récence | Performance par commercial, nouveaux clients et clients perdus sur fenêtre fixe, remises accordées, marge par client et famille avec N-1, objectifs par agence | Partiel |
| **Administrateur ERP / SI** | Lire la configuration, la politique LLM, le journal | Créer des utilisateurs et des rôles, planifier une synchronisation, voir la fraîcheur et les rejets d'ingestion, sauvegarder, superviser | Non implémenté |

---

## C. Registre complet des constats

**Gravité** : Critique (bloque la vente ou affiche un chiffre faux comme un fait) · Élevée · Moyenne · Faible.
**Effort** : S ≤ 1 jour · M 2 à 5 jours · L 1 à 3 semaines · XL plus de 3 semaines.
Les chiffres cités proviennent du jeu synthétique local (toutes agences, arrêté 2026-10-20).

Le registre compte **114 constats** : 12 critiques, 48 élevés, 48 moyens, 6 faibles.

### C.1 Produit et structure

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| PRD-01 | Backend | Aucun chemin de données de production : l'adaptateur ERP est toujours `UnconfiguredErpAdapter` ; `requireErpData` répond 503 en production et 403 hors locataire synthétique | [Code] `server/app.ts:129`, `:370-396` ; `server/config.ts` (« demo only ») | Rien n'est vendable au-delà du bac à sable | Critique | Implémenter un adaptateur de lecture seule alimentant le contrat analytique ; l'injecter dans les dépendances par défaut | XL | Conteneur en configuration de production : `/readyz` 200 et `/analytics/overview` 200 pour une organisation non synthétique ; trois KPI rapprochés avec l'ERP |
| PRD-02 | Frontends | Aucun parcours de connexion OIDC ; seule la session de développement existe | [Code] `dashboards/agentic-ai/src/api.ts:47-65, 335-362` ; `src/api.ts:360-362` | Un build de production ne peut pas obtenir de jeton | Critique | Flux code d'autorisation + PKCE, jeton en mémoire, renouvellement, déconnexion, gestion du 401 | L | Test navigateur contre un fournisseur d'identité de test : connexion, `/me`, expiration → reconnexion, cloisonnement entre deux organisations |
| PRD-03 | Déploiement | L'image Docker ne construit ni ne sert `dist-agentic` ; `docker-compose.yml` ne contient que `postgres` et `api` (HTTP simple), sans proxy TLS, worker ni étape de migration | [Code] `Dockerfile`, `docker-compose.yml` ; non exécuté (Docker absent) | `docker compose up` donne une API sans interface ni schéma | Critique | Build multi-étapes produisant la suite, servie derrière un proxy TLS ; services `migrate` et `worker` ; serveur compilé | L | Job CI : démarrage de la pile, `/readyz`, ouverture de `/suite` en HTTPS, redémarrage sans perte |
| PRD-04 | Produit | Six interfaces BI vivantes, deux mortes, trois moteurs de calcul ; le BI hérité et la suite lisent deux jeux de données différents | [Code] `server/app.ts:459` vs `:635-799` ; [Obs] CA cumul annuel 23 236 291,658 (moteur A) vs 52 701 599,202 tout historique (moteur B), bases et périodes par défaut différentes | Deux démonstrations au même client donnent deux chiffres | Élevée | Une seule interface BI (la suite), une seule couche sémantique côté serveur ; retirer BI 360 iframe, V6, page Plateformes, code mort | L | Aucun KPI n'est affiché par deux bases de code ; test de rapprochement automatique |
| PRD-05 | Bureau | L'application de bureau charge la maquette fictive | [Code] `desktop/src-tauri/tauri.conf.json:7` | Le livrable installable n'est pas le produit | Élevée | Pointer vers la suite connectée, ou titrer la fenêtre « Maquette » | S–M | L'application ouvre `/suite` connecté, ou son titre contient « Maquette » |
| PRD-06 | Build | Maquette et prototype DS hérité copiés dans le build ; lien « Maquette interactive » dans la navigation ; le prototype ouvert seul calcule dans le navigateur sur données simulées ou sur un extrait embarqué de 3 158 enregistrements | [Code] `dashboards/agentic-ai/vite.config.ts:18-21, 72-74` ; `dashboards/data-science/index.html:808` ; [Obs] `/platform/ds/` affiche « Prévision 13,0 M TND · WAPE 9,0 % » | Un client peut prendre un chiffre fictif pour une performance | Élevée | Exclure ces montages du build de production | S | Le build ne contient ni `platform/suite-preview` ni `platform/ds` |
| PRD-07 | Identité | Quatre noms : « Nexora » (titre, `lang="en"`), `figma-make-app` (`package.json`), « Agentic Command Center » (titre d'onglet), AI-NÉGOCE ; « BI Standard · V6 » dans la barre latérale de BI 360 ; deux fichiers de verrouillage | [Obs] + [Code] | Impression d'assemblage | Moyenne | Un nom, un titre par module, un gestionnaire de paquets | S | Recherche de « Nexora » et « figma » vide dans le code livré |
| PRD-08 | Nexora | Mini-ERP (ventes, achats, stocks, finance) dupliquant l'ERP du client et écrivant dans SQLite ; le libellé « intégré à l'ERP » désigne une écriture SQLite | [Code] `server/app.ts:817-850` | Confusion avec la règle « aucune écriture ERP » | Moyenne | Isoler comme outil de démonstration, hors produit ; renommer le drapeau | S | Aucune route d'écriture exposée hors mode démonstration |

### C.2 Données et ingestion

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| DAT-01 | Ingestion | Aucun pipeline : pas d'extraction, pas d'incrémental, pas de rejet, pas de rapprochement ; `tools/dataset/export.ts` bloqué ; brouillon SQL jamais exécuté ; 10 questions de correspondance ouvertes | [Code] `docs/erp/IAINEG_READ_MODEL.md:114-123` | Aucune donnée réelle ne peut entrer | Critique | Extraction en lecture seule sur une copie restaurée, chargement par lots horodatés, journal des rejets, totaux de contrôle | XL | CA d'un mois clos = journal des ventes de l'ERP, au millime |
| DAT-02 | Stockage | Un document JSONB par organisation, plafonné à 100 000 lignes par tableau et 24 Mio, relu et revalidé à chaque requête ; IAINEG compte 403 693 en-têtes de factures, 1,55 M lignes de BL, 1,16 M mouvements | [Code] `server/analytics-database.ts:31-63` | Le volume réel ne tient pas | Critique | Tables relationnelles partitionnées par mois avec RLS, ou agrégats matérialisés ; cache par révision | L–XL | Chargement de 36 mois réels ; p95 de la vue d'ensemble sous un budget fixé |
| DAT-03 | Gouvernance | Extraits IAINEG pseudonymisés suivis par Git (16 fichiers `Database/extractions/`), pseudonymes SHA-256 sans sel, agrégats embarqués dans BI V6 et le prototype DS ; chiffres réels cités dans `docs/PHASE2_DATABASE_DEMO.md:20` ; à l'écran, ces extraits héritent de la mention « données entièrement fictives » | [Exé] `git ls-files` ; [Code] | Données d'entreprise dans un dépôt hébergé ; fausse mention | Critique | Décision écrite du propriétaire des données ; sortir les extraits du dépôt ; purge d'historique si confirmé réel ; libellé distinct « extrait pseudonymisé » | M | `git ls-files Database/extractions` vide ; aucune constante dérivée dans les bundles |
| DAT-04 | Devises | Factures EUR et USD exclues sans méthode de conversion ; sémantique de `mtht` (devise ou TND) non résolue | [Code] extrait : 3 101 TND / 56 EUR / 1 USD | CA sous-estimé ou mélangé | Élevée | Table de taux datés ; montants stockés en devise et en TND ; aucun total multidevise sans taux | M | Une facture EUR apparaît avec son taux et sa contre-valeur |
| DAT-05 | Qualité | Données maîtres manquantes ramenées à 0 à l'ingestion (seuil, coût, limite de crédit) ; coût nul compté comme marge de 100 % dans le moteur A | [Code] `server/bi/cockpit.ts:48, 82` | Marge surévaluée, alertes fausses | Élevée | `null` + motif ; couverture affichée | M | Un article sans coût n'entre pas dans la marge et incrémente « coûts manquants » |
| DAT-06 | Fiscalité | FODEC et retenue à la source absentes (0 occurrence) ; timbre codé en dur `const stamp = 1` ; TVA inconnue → 20 % ; timbre perdu à l'import OCR | [Code] `server/erp-writes.ts:255` ; `server/ocr.ts:391` ; `server/ocr-purchases.ts:58-60` | Une facture soumise à FODEC ne se rapproche pas | Élevée | Règles fiscales datées et paramétrées (0/7/13/19 %, FODEC, timbre, RS) ; code TVA inconnu = anomalie bloquante | M–L | Facture FODEC 1 % + TVA 19 % + timbre validée au millime |
| DAT-07 | Montants | Arithmétique flottante et colonnes `REAL` dans le bac à sable et le moteur A, alors qu'une classe décimale exacte existe (`server/money.ts`) | [Code] `server/erp-db.ts:277` ; `migrations/sqlite/001_erp.sql` | Écarts d'arrondi entre modules | Moyenne | Millimes entiers de bout en bout | M | 10 000 factures aléatoires : somme des lignes = en-tête au millime |
| DAT-08 | Jeu d'essai | Fixture avec raisons sociales réelles (« SOTUVER SA », « AMS INDUSTRIE ») et impayés inventés | [Code] `server/data.ts:140-161` | Risque de réputation en démonstration | Moyenne | Noms manifestement fictifs | S | Aucun nom de fixture ne correspond à une société existante |
| DAT-09 | Fraîcheur | `lastUpdated` non fiable ; la fraîcheur des alertes devient muette au-delà de 90 jours ; `sourceKind:"sandbox"` codé en dur | [Code] `server/app.ts:481` | L'utilisateur ignore l'âge des données | Moyenne | Horodatage de la dernière synchronisation réussie, affiché partout | S | Bandeau « Données au … » identique à la dernière ingestion |
| DAT-10 | Historisation | Chaque chargement écrase le précédent ; pas de révision conservée | [Code] migration 009 | Un rapport passé ne peut pas être reproduit | Moyenne | Révisions immuables référencées par les rapports | M | Régénérer un rapport ancien donne le même fichier |
| DAT-11 | Jeu d'essai | Générateur sans saisonnalité, tendance, attrition ni affinité ; seuils de réapprovisionnement aléatoires ; d'où 86 % d'encours échu, 65 % de positions sous seuil, rotation 0,2, couverture 1 644 jours | [Code] `tools/dataset/generate.ts:173, 292-305, 366-368` ; [Obs] | Démonstration peu crédible ; aucune fonction prédictive testable | Élevée | Générateur à scénarios avec vérité terrain documentée | L | Les modèles retrouvent les paramètres plantés |

### C.3 Indicateurs et BI

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| BI-01 | BI 360 hérité | Objectif de CA inventé : N-1 × 1,08, sinon CA courant × 1,05 (réalisation constante de 95,2 %), libellé « Budget fixé (+8 % vs N-1) » | [Code] `server/bi/cockpit.ts:202, 467-489` | La direction voit un objectif que personne n'a fixé | Critique | Retirer la carte tant qu'il n'existe pas de table d'objectifs | S | Sans ligne d'objectif, aucune valeur renvoyée |
| BI-02 | BI 360 hérité | Classification XYZ = 45 % / 35 % / reste, quel que soit le jeu | [Code] `server/bi/inventory.ts:177, 183, 189` | Analyse fictive | Critique | Coefficient de variation de la demande mensuelle par article, ou retrait | S–M | Deux jeux de variabilité différente donnent des répartitions différentes |
| BI-03 | BI 360 hérité | « Prévision d'encaissements » = encours × 0,38 / 0,32 / 0,20 ; décaissements × 0,32 / 0,28 / 0,25 | [Code] `server/bi/finance.ts:245-259` | Fausse projection de trésorerie | Critique | Ventiler par dates d'échéance réelles, échu à part | M | Somme des tranches + échu = encours ; déplacer une échéance déplace une tranche |
| BI-04 | BI 360 hérité | Prévision : saisonnalité en sinus, « backtest » sur l'échantillon d'apprentissage, mois partiel inclus, formule d'intervalle fausse, libellés « multivariée », « Excellente robustesse », « Intervalle de confiance à 95 % » | [Code] `server/bi/forecasting.ts:26, 56-66, 91, 93` ; `ForecastingView.tsx:40, 59-62, 84` ; [Obs] « mape 21.7 » | Prévision indéfendable, contradictoire avec l'onglet DS | Critique | Supprimer l'écran ; servir le moteur gouverné | S | Aucun `Math.sin` ni valeur de repli numérique dans le fichier |
| BI-05 | BI 360 hérité | « Dettes fournisseurs » = cumul TTC des factures fournisseurs ; aucune table de règlements fournisseurs | [Code] `cockpit.ts:139-144` ; [Obs] 98 250 667,812 TND | BFR et trésorerie faux | Critique | Ajouter les règlements fournisseurs au modèle, sinon « non disponible » | M | Régler une facture diminue l'indicateur du même montant |
| BI-06 | BI 360 hérité | Valeurs de repli inventées quand la donnée manque : DSO 45, retard 32, couverture 90, MAPE 4,8, 500 000 / 350 000, ville « Tunis », seuil 10 | [Code] `finance.ts:57, 273` ; `inventory.ts:44, 205` ; `forecasting.ts:54, 66, 106-107` | Une agence vide affiche un DSO plausible | Élevée | Renvoyer `null` et un motif | S | Base vide : chacun de ces champs vaut `null` |
| BI-07 | BI 360 hérité | Commandes fournisseurs en cours toujours à 0 : le filtre cherche des statuts qui n'existent pas (trois vocabulaires) | [Code] `cockpit.ts:196`, `purchases.ts:70` ; [Obs] 0 contre 1 457 commandes | Engagements d'achat invisibles | Élevée | Une énumération unique ; en cours = ni facturée ni annulée | S | Créer une commande incrémente le compteur |
| BI-08 | Stock | Alertes de réapprovisionnement plafonnées à 20 et ruptures exclues (`qty > 0`) ; cinq définitions du « sous seuil » (5 027, 5 207, 3 970, 5 207, 5 361) | [Code] `inventory.ts:59, 72-74, 225` ; [Obs] 20 contre 5 207 | Les ruptures, cas les plus urgents, n'apparaissent jamais | Élevée | Une fonction, une règle ; compter avant de tronquer | S–M | Tous les points d'accès renvoient le même nombre |
| BI-09 | Rentabilité | Perte et nombre de ventes à marge négative calculés après `LIMIT 25` | [Code] `profitability.ts:168, 181, 273` | Sous-estimation au-delà de 25 lignes | Élevée | Agrégat séparé | S | 30 lignes en perte → 30 |
| BI-10 | Comparaison | Quatre règles de « période précédente » ; en période personnalisée, chevauchement d'un jour ; même valeur libellée « vs N-1 » et « vs période précédente » | [Code] `server/bi/semantic.ts:167-200` | Écarts non comparables | Élevée | Une règle exposée par le serveur, libellé généré | M | Pour toute plage, fin précédente < début courant |
| BI-11 | BI 360 hérité | Filtres appliqués à une partie seulement de la réponse (dénominateur du DSO, tendances, marge par catégorie, nouveaux clients) | [Code] `finance.ts:53`, `cockpit.ts:219-255`, `sales.ts:78` | Cartes et graphiques d'un même écran se contredisent | Élevée | Constructeur de clause unique, ou rejet des filtres non pris en charge | M | Somme de la tendance mensuelle = carte CA |
| BI-12 | Créances | Tranche « Courant (0–30 j) » mélangeant non échu et retard de 1 à 30 jours ; échéance nulle classée en « Contentieux » | [Code] `finance.ts:97-124` ; [Calc] 3,20 M dont 2,06 M non échus | La balance âgée ne se rapproche pas de l'échu | Élevée | Une fonction de balance âgée : non échu, 1–30, 31–60, 61–90, 91–120, > 120, sans échéance | S | Somme des tranches de retard = échu |
| BI-13 | Créances | DSO : trois définitions ; valeur 158 j au-delà de la fenêtre de 90 j ; « délai moyen de paiement » = retard moyen des impayés encore ouverts ; quatre valeurs proches sous quatre noms | [Code] `finance.ts:35, 50-57` ; [Obs] 158 / 254 / 255 / 251,19 | Indicateur central non défini | Élevée | Choisir (épuisement, ou délai réel facture → règlement), documenter, un seul nom | M | Cas calculé à la main rapproché |
| BI-14 | Stock | Stock dormant : articles jamais vendus comptés d'office (29,9 M) ; 90 jours (DS) contre 180 (BI) ; `>180` contre `≥180` | [Code] `cockpit.ts:163`, `inventory.ts:67`, `decision-intelligence.ts:54` ; [Obs] 65,9 % | Deux modules, deux stocks dormants | Élevée | Âge = arrêté − max(dernière vente, dernière réception, ouverture) ; définition unique | M | Un article reçu hier n'est pas dormant ; BI et DS identiques |
| BI-15 | Achats | Alerte « hausse de prix fournisseur » fondée sur min/max sans chronologie (une baisse devient une hausse) ; sous-requêtes sans filtre d'agence | [Code] `diagnostics.ts:83-93`, `purchases.ts:152-161` [Lect] | Alerte fausse ; coûts d'autres agences visibles | Élevée | Premier et dernier prix par date, dans le périmètre | M | Coût en baisse → aucune alerte |
| BI-16 | Ventes | Nombre de factures et panier moyen incluent les avoirs | [Code] `sales.ts:43, 89`, `services.ts:141` ; [Calc] 5 291,800 contre 5 568,708 | Panier sous-estimé de 5 % | Moyenne | Compter séparément factures, avoirs, montant des avoirs | S | Nombre de factures = pièces de type facture |
| BI-17 | Créances | « Créances » désigne deux montants : cohorte des factures de la période et portefeuille à l'arrêté ; le bandeau affiche la cohorte sous « Encours à la date d'arrêté » | [Obs] 14 556 798 DT (onglet BI) contre 786 467,149 (bandeau), 786,5 kDT (DS), échu 12 493 827 contre 147 191,757 ; [Code] `UnifiedExperience.tsx:86` | Le directeur financier voit deux encours | Élevée | Titre = portefeuille à l'arrêté ; cohorte renommée explicitement ou retirée des bandeaux | S | Sur période courte, libellé et valeur du bandeau = vue Créances |
| BI-18 | Marge | « Taux de marque » et « Taux de marge » échangés selon l'écran ; dans le code, `markupRate` = marge / CA | [Obs] 19,3 % sous deux noms ; [Code] `cockpit.ts:87-89` ; `ProfitabilityView.tsx:82-85` | Erreur de lecture d'un ratio de base | Élevée | Glossaire unique : taux de marque = marge / CA HT ; taux de marge = marge / coût | S | Un libellé par formule, écrans et exports |
| BI-19 | Stock | `inventoryValue` renvoyé quelle que soit la période alors que `modules.stock` est indisponible hors date d'arrêté | [Obs] S1 2026 : 105 M et module N/D dans la même réponse | Contradiction dans une même charge utile | Moyenne | Même règle d'applicabilité | S | T3 avec arrêté en T4 : N/D partout |
| BI-20 | Suite BI | Les filtres Agence / Période du bandeau n'alimentent pas le module | [Code] `ComparisonWorkspace.tsx:37-38, 69` ; non reproduit clic par clic | L'utilisateur croit filtrer | Élevée | Faire du bandeau la source du périmètre A, ou le masquer | S | Changer l'agence change les quatre cartes |
| BI-21 | Suite | Période par défaut fondée sur l'horloge (T4 2026) et non sur la date d'arrêté | [Obs] CA « -80.0 % », DS « Historique insuffisant », 0 constat | Première impression désastreuse | Élevée | Défaut = 12 derniers mois clos à la date d'arrêté | S | À l'ouverture, aucun avertissement de durée inégale |
| BI-22 | Suite BI | 13 vues = un seul atelier A/B ; pas de tableau de bord mono-période ; 21 métriques sur 74 sans lecteur ; « Commandes & devis » entièrement N/D | [Code] `suite/analytics/model.ts` ; [Obs] | Un dirigeant ne lit pas un atelier de comparaison | Élevée | Page d'accueil mono-période + comparaison comme mode ; masquer les vues sans source | L | Aucune entrée de menu ne mène à un écran entièrement N/D |
| BI-23 | BI 360 iframe | Export CSV corrompu : barres obliques doublées dans l'expression régulière, le séparateur de lignes et la marque d'ordre d'octets | [Code] `dashboards/bi-360/src/App.tsx:291-295` | Fichier sur une seule ligne, en-têtes altérés | Élevée | Utilitaire CSV partagé avec la suite | S | Le fichier s'ouvre avec une ligne par enregistrement |
| BI-24 | Export serveur | « undefined pts », cellules non échappées, formules non neutralisées, paramètre `module` non validé | [Code] `server/bi/reports.ts:55` ; `app.ts:798-816` [Lect] | Injection de formule à l'ouverture dans un tableur | Moyenne | Écrivain CSV conforme, énumération validée, événement d'audit | S | Client nommé `=1+1"x` : un seul champ, préfixé |
| BI-25 | Alertes | Acquittement dans un `Set` en mémoire du processus : commun à tous, perdu au redémarrage, non audité ; plafonds de liste ; trois moteurs d'alertes aux seuils différents | [Code] `server/bi/alerts.ts:7` ; `app.ts:772-781` | Un clic masque l'alerte pour tout le monde | Moyenne | Conserver le seul mécanisme persistant (signaux de l'espace de travail) | M | L'acquittement survit au redémarrage et reste propre à l'utilisateur |
| BI-26 | Suite BI | Ratios calculés dans le navigateur (panier, CA moyen, marge sur coût, couverture) | [Code] `suite/analytics/model.ts:37-53` | Exports et agents ne peuvent pas les reproduire | Moyenne | Les déplacer dans le contrat serveur | M | Le modèle client ne contient que des lectures de champs |
| BI-27 | Format | Sept formateurs, quatre conventions : « DT » et « TND », 0 ou 3 décimales, `1463137.088` brut, « -80.0 % » à côté de « -41,2 % », « +137.4 % » sur un pourcentage | [Obs] | Aspect non professionnel | Moyenne | Un module de formatage partagé (TND, 3 décimales, virgule) | S–M | Un même montant s'affiche à l'identique partout |
| BI-28 | BI 360 hérité | Pastilles de réassurance codées en dur : « PMP Certifié », « Analyse Déterministe 100% vérifiée », « Toutes agences », « Maîtrisé » | [Code] `InventoryView.tsx:48`, `DiagnosticsView.tsx:60`, `FinanceView.tsx:48, 76-77` | Fausse garantie | Élevée | Supprimer ou lier à un champ serveur | S | Recherche de « Certifié » vide |
| BI-29 | Graphiques | Hauteurs minimales artificielles, deux graphiques comparés sur des échelles indépendantes, aucun axe, pas de polarité des écarts | [Code] `ExecutiveCockpitView.tsx:176-178`, `ProfitabilityView.tsx:144-182` | Comparaison visuelle trompeuse | Moyenne | Échelle commune, pas de minimum, polarité par métrique | M | Rapport 2:1 rendu en hauteur 2:1 |
| BI-30 | API | Agence inconnue → 200 avec des zéros ; validation de dates plus faible sur `/bi/360` (plage inversée ignorée en silence) | [Obs] ; [Code] `app.ts:625-626` | Zéro pris pour une donnée | Moyenne | 404 ou 403 ; schéma de période commun | S | Agence inconnue → erreur explicite |
| BI-31 | Qualité | Encaissements d'octobre (20 jours) 2 680 539 supérieurs à ceux des mois complets (≈ 2,0 M) | [Obs] ; cause non recherchée | Anomalie possible du jeu ou du calcul | Faible | À investiguer | S | Explication documentée |

### C.4 Data Science

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| DS-01 | Prévision CA | « ridge_trend » est une tendance linéaire ordinaire, admise sur seuils absolus sans référence naïve, battue par la moyenne (2,55 % contre 1,52 %), alors que l'interface écrit « comparé à une référence naïve » | [Code] `server/agents/predictive.ts:36, 80` ; `DataScienceWorkspace.tsx:68, 966` ; [Calc] | La prévision phare n'a aucune compétence démontrée | Élevée | Admission = gain relatif sur la meilleure référence, origine glissante ≥ 8 points | M | Série plate bruitée : la tendance n'est pas admise devant la moyenne |
| DS-02 | Prévisions | Sélection du meilleur candidat et admission sur les mêmes 4 points : 27 modèles « saisonniers » admis sur un jeu sans saisonnalité ; bande constante ± erreur moyenne | [Code] `decision-forecasts.ts:22-27`, `sku-demand-model.ts:82-84` ; [Calc] Sousse 320 k → 579 k → 375 k, bande ± 20 k | Rejoue le bruit de l'an passé avec une bande étroite | Élevée | Fenêtres de sélection et de test distinctes ; ≥ 24 mois et test de saisonnalité ; quantiles empiriques par horizon | L | Aucun modèle saisonnier admis sur le jeu actuel ; couverture de la bande mesurée |
| DS-03 | Registre | « Modèles pilotes admis X / Y » compte les lignes renvoyées (tronquées à 10 et 100), références naïves comprises | [Code] `DataScienceWorkspace.tsx:244` ; `sku-demand-model.ts:91-96` | Le lecteur conclut à ≈ 77 % de modèles validés ; taux réel SKU 0,15 % | Élevée | Dénominateurs issus des totaux serveur ; catégorie « référence naïve retenue » | S | Le KPI affiche 10 / 6 533 pour les SKU |
| DS-04 | Segmentation | RFM, inactivité et affinité calculés sur la fenêtre du filtre : période par défaut → 74 % « nouveau ou occasionnel », 0 inactif | [Code] `decision-intelligence.ts:96-98` ; [Calc] | Listes d'action instables | Élevée | Fenêtre fixe ancrée sur la date d'arrêté, indépendante de l'affichage | M | Deux périodes, même arrêté : même segment par client |
| DS-05 | Stock | Aucun modèle (point de commande, stock de sécurité, quantité économique) ; réserve de 30 jours inventée ; un article peut être à la fois « à commander » et « dormant » ; stock jamais vendu non signalé | [Code] `decision-intelligence.ts:51, 54, 72` | Pas d'aide réelle au réapprovisionnement | Élevée | Statuts exclusifs ; libeller « écart au seuil ERP » ; modèle seulement avec délais réels | M (règles) / XL (modèle) | Article dormant sous le seuil : aucune action de commande |
| DS-06 | Affinité | Règles publiées à partir de 3 co-occurrences, sans test de significativité, transformables en mission | [Code] `decision-intelligence.ts:115` ; [Calc] | Ventes croisées lancées sur du hasard | Moyenne | Support minimal absolu et relatif, test exact avec contrôle du taux de fausses découvertes | M | Jeu sans affinité plantée : 0 règle |
| DS-07 | Cohérence | Trois prévisions pour octobre : 2 406 109 (tendance), 2 435 073 (total), 2 537 347 (somme des agences) ; deux règles d'admission pour les encaissements | [Calc] ; [Code] `data-science-advanced.ts:120-138` | Rapport, onglet DS et agents citent des chiffres différents | Moyenne | Un module de prévision, une politique par cible, réconciliation hiérarchique | L | Somme des agences = total, au millime |
| DS-08 | Paramètres | Constantes inventées présentées comme des règles métier (−10/0/+15 %, +3 %, ±20 %, 30 jours, 0,35/0,45/0,30, 8, 0,002) | [Code] multiples | Seuils non traçables | Moyenne | Objet de politique versionné par locataire, visible à côté de chaque résultat | M | Aucun littéral de seuil hors du module de politique |
| DS-09 | Demande SKU | 10 séries admises sur 6 533 ; aucune méthode pour la demande intermittente ; non utilisée pour dimensionner une commande | [Calc] | Fonction sans valeur opérationnelle | Élevée | Niveau famille × agence + méthode intermittente | L | Taux d'admission publié avec son vrai dénominateur |
| DS-10 | Gouvernance | Ni registre, ni persistance, ni versionnement, ni suivi de dérive ; `predictions: []` en permanence dans le contrat | [Code] `server/analytics-platform.ts:122-126` | Un résultat passé n'est pas reproductible | Moyenne | Registre indexé par révision du jeu de données | M | Chaque prévision affichée renvoie à une entrée du registre |
| DS-11 | Tests | Fixtures sans bruit (WAPE 0) ; aucune assertion de compétence, de couverture d'intervalle ou de taux de fausses découvertes | [Code] `predictive.test.ts`, `sku-demand-model.test.ts` | DS-01 à DS-06 passent la CI | Élevée | Banc statistique à graines (bruit blanc, tendance, saisonnalité, intermittence, signaux plantés) | L | CI en échec si un bruit blanc est admis dans plus de 10 % de 200 graines |
| DS-12 | Libellés | Légende « ± erreur moyenne du test » alors que le code prend le maximum de 4 erreurs ; « Marge si prix +3 % » sans mention du volume constant ; énumérations anglaises à l'écran (`insufficient_history`, `available`) | [Code] `suite/datascience/ui.tsx:390`, `predictive.ts:86` ; [Obs] | Incertitude mal décrite | Faible | Légende générée depuis le contrat | S | Test de composant sur la légende |
| DS-13 | Vues | « Production », « Impact des actions » : pages vides permanentes | [Obs] | Promesse non tenue | Moyenne | Masquer jusqu'à disponibilité d'une source | S | Menu sans entrée vide |

### C.5 Agentic AI et Copilot

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| AG-01 | Chat | Noms de clients transmis au fournisseur LLM sans pseudonymisation ; texte libre de l'ERP inséré dans l'invite système | [Code] `server/agents/workspace-api.ts:545-600` [Lect] | Confidentialité ; injection d'instructions par un libellé | Élevée | Pseudonymiser avant l'appel, réassocier après ; séparer données et instructions | M | L'invite envoyée ne contient aucun nom de tiers |
| AG-02 | AI Director | Porte `snapshot_date` jamais satisfaite : `/^\\d{4}-\\d{2}-\\d{2}$/` | [Code] `server/agents/decision-gates.ts:70` | Un contrôle de gouvernance est faux en permanence | Élevée | Corriger l'échappement ; test avec une date valide | S | Date valide → porte vérifiée |
| AG-03 | AI Director | Classement alphabétique à priorité égale | [Lect] | L'ordre des priorités est arbitraire | Moyenne | Trier par impact financier | S | Deux constats de même priorité triés par montant |
| AG-04 | Chat | Toute panne du fournisseur → 502 identique, cause non journalisée, appel décompté du quota | [Obs] `AGENT_LLM_UNAVAILABLE` | Diagnostic impossible ; quota consommé par les pannes | Moyenne | Distinguer délai, quota, crédit, refus ; ne pas décompter | S | Fournisseur en erreur : quota inchangé, cause dans les journaux |
| AG-05 | Droits | Le comptable lit les missions d'autres agents ; l'aperçu échoue pour commercial et comptable (appels 403) | [Lect] ; [Obs] trois 403 en console pour le commercial | Incohérence d'autorisation | Moyenne | Filtrer côté serveur ; ne pas appeler les routes interdites | S | Matrice rôle × route conforme |
| AG-06 | Missions | Missions et approbations masquées quand la période change ; cycle de vie ambigu | [Lect] | Une décision en attente disparaît de la vue | Moyenne | Lister indépendamment du filtre | S | Une mission ouverte reste visible quelle que soit la période |
| AG-07 | Approbation | Le valideur approuve un nombre de constats et non leur contenu ; deux comptes admin/manager distincts obligatoires | [Lect] | Validation formelle | Moyenne | Afficher le dossier complet et son empreinte au valideur | M | Le valideur voit chaque ligne approuvée |
| AG-08 | Coque | Identité, société, rôle et agences codés en dur en session connectée ; bouton « Lancer une investigation » sans effet | [Code] `dashboards/agentic-ai/src/App.tsx:939, 1094` ; [Obs] | Le commercial se voit « Administrateur » | Élevée | Dériver de `/platform/context` | S | Connecté en `manager-sfax` : son nom, sa seule agence |
| AG-09 | Valeur | Aucun chiffrage de l'impact attendu ; Business Strategy ne recommande rien ; aucune boucle de mesure après décision | [Lect] | L'utilisateur ne sait pas quoi faire en premier ni si cela a servi | Élevée | Montant en jeu par constat ; recommandation explicite ; suivi à 30/60/90 jours | L | Chaque recommandation porte un montant et un critère de succès |
| AG-10 | Chat | Ancrage mince (4 faits de 280 caractères), sources sans citation vérifiable, `finishReason` ignoré, routeur en français seulement | [Lect] ; non vérifiable à l'exécution | Réponses génératives peu fiables | Moyenne | Citations obligatoires par fait ; refus si la réponse n'est pas ancrée | M | Chaque chiffre de la réponse renvoie à une source du contrat |
| AG-11 | Stockage | Espace de travail entier dans une ligne JSONB par organisation, réécrite à chaque mutation et chaque minute par le worker ; plafond de 500 missions | [Code] `migrations/008_agentic_workspace.sql` ; `workspace.ts:179-208` | Verrou unique ; décisions non interrogeables en SQL | Moyenne | Tables pour missions, approbations, notifications ; approbations en ajout seul | L | 50 créations concurrentes ; `UPDATE` d'une approbation refusé |
| AG-12 | Interface | Page d'ensemble très longue, bloc dupliqué, formulaire d'alertes non stylé, « 0 / 40 appels LLM aujourd'huiOrganisation », journal d'audit saturé par les consultations | [Obs] | Illisible | Moyenne | Cinq entrées : Priorités, Missions, Validations, Assistant, Journal | M | Page d'ensemble tenant sur deux hauteurs d'écran |
| AG-13 | Copilot 8443 | Routeur à expressions régulières et réponses gabarit présentés comme « certifiées » ; flux de réponse simulé (`app.ts:1281-1286`) ; phrases causales fabriquées (`copilot-engine.ts:331, 491`) ; invites en derja et en arabe proposées mais non prises en charge ; mots de période ignorés | [Code] | Promesse d'IA non tenue ; causalité inventée | Élevée | Retirer les phrases causales ; retirer les invites non prises en charge ; renommer « assistant à règles » | M | Aucune phrase explicative sans donnée source |
| AG-14 | Documentation | `docs/copilot/04-benchmark-results.md` annonce 108 questions et 100 % ; les preuves versionnées en comptent 107 dans d'autres catégories, dont 6 dont le statut attendu est « non pris en charge » | [Code] | Affirmation commerciale non étayée | Élevée | Régénérer depuis les artefacts ou supprimer | S | Chiffres du document = artefact du même commit |

### C.6 Reporting, administration, interface

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| REP-01 | Reporting | Rapports non reproductibles : ni révision ni empreinte, suppression définitive, plafond de 100 | [Code] `server/reporting/model.ts` | Pas de piste d'audit d'un rapport diffusé | Moyenne | Empreinte, révision du jeu, archivage | M | Deux générations du même rapport → même empreinte |
| REP-02 | Reporting | La planification ne peut pas se déclencher (date d'arrêté passée, worker non déployé, drapeau de démonstration) | [Code] ; non observé en fonctionnement | Fonction annoncée, inopérante | Élevée | Horloge réelle, worker déployé | M | Un rapport planifié est produit à l'heure, une seule fois |
| REP-03 | Diffusion | E-mail = relais webhook de bac à sable ; WhatsApp absent | [Code] `server/reporting/api.ts:81` | Pas de diffusion réelle | Moyenne | Fournisseur d'envoi réel, accusés, liste de destinataires validée | M | Message reçu avec pièce jointe ; échec visible |
| REP-04 | Exports | PDF : caractères hors Latin-1 perdus ; XLSX : onglets en anglais, taux non arrondi | [Code] ; [Obs] | Raisons sociales en arabe illisibles | Moyenne | Police Unicode embarquée ; libellés français ; formats numériques | M | « شركة » lisible dans le PDF |
| REP-05 | Administration | Pas de gestion des utilisateurs, des rôles, des agences ; pas de sauvegarde ; pas d'export du journal | [Code] `server/reporting/api.ts:110-140` | L'administrateur du client ne peut rien administrer | Élevée | Écrans utilisateurs / rôles / périmètres ; sauvegarde planifiée et testée | L | Créer un utilisateur limité à une agence sans toucher au fournisseur d'identité |
| UX-01 | Navigation | 20 entrées latérales, jusqu'à 4 niveaux, bascule de module involontaire, libellés divergents (« Créances » / « Recouvrement ») | [Code] `App.tsx:429-435` ; [Obs] | Désorientation | Moyenne | Structure cible de la section E | M | L'en-tête de module ne change que sur clic d'un module |
| UX-02 | États | Session expirée, accès refusé et source indisponible partagent le même message ; message 403 en caractères corrompus (« Agence hors pÃ©rimÃ¨tre ») | [Code] `server/app.ts:471` ; `dashboards/agentic-ai/src/api.ts:100` | L'utilisateur ne sait pas quoi faire | Moyenne | Trois états distincts, chacun avec son action | S | Jeton expiré → invite de reconnexion |
| UX-03 | Accessibilité | Modales sans touche Échap ni gestion du focus ; onglets sans navigation clavier ; contraste du texte secondaire 3,7 à 4,3:1 ; anneau de focus ≈ 2,2:1 ; corps de 9 à 11 px | [Code] `ComparisonWorkspace.tsx:152` ; feuilles de style [Lect] | Non conforme AA | Moyenne | Composant de dialogue unique ; 12 px minimum ; couleurs assombries | M | Parcours clavier complet ; contrôle de contraste automatisé |
| UX-04 | Langue | Énumérations et clés anglaises à l'écran (« Coûts A : complete », « all ») ; application 8443 en `lang="en"` | [Obs] | Finition | Faible | Table de libellés | S | Aucun jeton anglais dans les écrans français |
| UX-05 | Cohérence | Le module Agentic n'a pas le même langage visuel que BI et DS ; menus non masqués selon le rôle | [Obs] | Trois produits collés | Moyenne | Un système de composants ; menu filtré par permissions | L | Un commercial ne voit aucune entrée interdite |
| UX-06 | Nexora | `body{min-width:1180px}`, polices de 6 à 9,5 px, environ 600 lignes mortes (`src/App.tsx:921-1533`) | [Code] | Inutilisable sur portable | Moyenne | À traiter seulement si l'application est conservée | M | — |
| UX-07 | Smart OCR | Aucune correction des champs extraits ; valeurs de repli fabriquées (`FC-2026-00125`, « 100.000 », 19 %) ; confirmation de réception pré-cochée ; agence « Tunis Centre » codée en dur (`src/api.ts:704`) ; OCR désactivé par défaut ; pas d'arabe ; modèles Tesseract chargés depuis un CDN | [Code] | Une facture mal lue ne peut qu'être approuvée ou rejetée ; valeurs inventées | Élevée | Écran de correction avec nouvelle version d'extraction ; aucune valeur de repli ; données de langue embarquées, arabe compris | L | Corriger un total crée une version et un événement « corrigé » |

### C.7 Sécurité, backend, performance

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| SEC-01 | PostgreSQL | L'application se connecte avec le rôle créé par `initdb` / `POSTGRES_USER`, superutilisateur qui ignore la RLS ; le worker énumère les organisations sans `SET ROLE` | [Code] `docker-compose.yml` ; `scripts/launch.mjs` ; `server/agents/workspace-worker.ts:43` | Une seule requête hors `tenantTx` exposerait tous les locataires ; avec un rôle restreint, le worker ne trouverait plus rien | Élevée | Trois rôles (migration, connexion sans privilège, worker restreint) | M | Au démarrage, `rolsuper` et `rolbypassrls` sont faux ; tests PG réussis avec ce rôle |
| SEC-02 | Autorisation | Deux modèles parallèles (permissions et listes de rôles) : un commercial lit `/bi/360/finance`, `/profitability`, `/purchases` ; la matrice documentée ne décrit pas ce que l'API applique | [Code] `server/permissions.ts:21-37` ; `server/app.ts:634-816` | Un vendeur voit marges et conditions fournisseurs | Élevée | Permissions uniquement, par domaine | M | Test tabulaire rôle × route ; commercial → 403 sur finance |
| SEC-03 | Séparation des tâches | Pas de maker/checker sur l'approbation des factures OCR ; un administrateur valide seul ses propres règles financières | [Code] `server/app.ts:1631-1708, 1763` | Auto-approbation | Moyenne | Le déposant ne peut pas approuver ; double regard sur les règles | S | Approuver son propre document → 403 |
| SEC-04 | Bac à sable | Écritures sans idempotence (en-tête accepté, jamais lu), coût unitaire fourni par le client, dates validées par expression régulière, pas de contrôle de stock négatif, `erpGuard` sans contrôle de `NODE_ENV`, audit écrit après la validation SQLite | [Code] `server/erp-writes.ts:15, 238` ; `app.ts:555-588` | Doublons ; marge falsifiable depuis le client | Moyenne | Idempotence, coût serveur, dates réelles, garde de production | M | Même requête deux fois → une seule facture |
| SEC-05 | Débit | Un seul compteur par IP (120/min), pas de `trust proxy`, pas de limite par utilisateur ni par route ; `/copilot/query` sans quota LLM | [Code] `server/app.ts:200-208` | Derrière un proxy, toute l'entreprise partage 120 requêtes par minute ; la suite en émet beaucoup (sondage toutes les 30 s) | Moyenne | Clé par identité ; limites dédiées (téléversement, OCR, LLM) | S–M | Deux jetons derrière la même IP : compteurs indépendants |
| SEC-06 | OCR | Traitement synchrone dans la requête, un seul worker, délai qui n'interrompt pas la tâche, pas de plafond de pixels, pas d'antivirus | [Code] `server/app.ts:1316-1443` ; `server/ocr/local.ts` [Lect] | Un fichier lourd bloque tous les utilisateurs | Moyenne | File asynchrone (la table `processing_jobs` existe), plafonds, arrêt du worker | L | Téléversement → 202 en moins d'une seconde |
| SEC-07 | Jeton | `jwtVerify` sans liste d'algorithmes autorisés ni revendication `exp` obligatoire ; noms de revendications `role` et `agencies` figés ; `localOnly()` ne contrôle pas l'en-tête `Host` | [Code] `server/auth.ts:118-129, 164-167` | Défense en profondeur ; intégration d'un fournisseur d'identité difficile | Moyenne | Liste d'algorithmes, revendications configurables, liste d'hôtes | S | Jeton sans `exp` rejeté |
| SEC-08 | Nexora | Le build de production n'a aucun chemin d'authentification ; CSP désactivée (`helmet contentSecurityPolicy:false`) ; polices importées depuis un tiers | [Code] `src/api.ts:360-362` ; `server/app.ts:178` | Non déployable | Élevée (si conservée) | Voir PRD-02 ; CSP sur l'hôte statique | M | — |
| SEC-09 | Iframes | `sandbox="allow-scripts allow-same-origin"` sur un contenu de même origine : aucune isolation réelle | [Code] `dashboards/agentic-ai/src/App.tsx:615` ; non exploité | La garantie « le jeton n'atteint pas les iframes » repose sur la confiance | Faible | Supprimer les iframes (PRD-04) | — | Plus aucune iframe dans la suite |
| SEC-10 | Schéma | 14 tables de migration sans aucune référence en production ; modules importés seulement par des tests (`server/catalog.ts`, `server/normalize/`) ; capacité `canCorrect` renvoyée sans route de correction | [Code] | Maturité surévaluée ; dette | Moyenne | Implémenter ou supprimer | M | Chaque table a un lecteur ou un auteur en production |
| SEC-11 | Performance | `/analytics/overview` 1,2 à 1,5 s pour 265 Ko ; 0,6 à 0,7 s avec période ; `/bi/360/purchases` ≈ 1 s ; chaque changement de filtre déclenche contexte + 4 agents + vue d'ensemble, plus un sondage toutes les 30 s | [Obs] mesures locales, 4 appels | Lenteur perceptible sur 10 000 documents ; pire sur volumes réels | Moyenne | Cache par révision et périmètre ; charge utile découpée par module | M | p95 < 400 ms sur le jeu de démonstration |
| SEC-12 | Base | Index manquants (`messages`, `audit_logs`, `approval_events`) ; migration sans verrou consultatif ; pas de migration descendante pour 001 ; pas de gestionnaire `unhandledRejection` | [Code] | Dégradation avec le volume | Faible | Index ; `pg_advisory_lock` | S | `EXPLAIN` utilise un index |
| SEC-13 | Copilot | Messages utilisateur et assistant horodatés à l'identique et triés par date ; recherche renvoyant `total: 0` ; `PUT` de préférence sans valeur → 500 | [Code] `server/app.ts:858, 1188-1199` [Lect] | Ordre d'un échange indéfini | Faible | Colonne de séquence ; validation | S | 20 tours relus dans l'ordre |

### C.8 Tests, CI, exploitation, documentation

| ID | Module | Problème | Preuve | Impact métier | Gravité | Correction recommandée | Effort | Test d'acceptation |
|---|---|---|---|---|---|---|---|---|
| TST-01 | Suite BI | 53 lecteurs de métriques, 2 testés ; aucune spécification navigateur n'ouvre l'une des 13 vues | [Code] `suite/analytics/model.test.ts:44-47` | Une formule fausse sur l'écran principal passe la CI | Critique | Test tabulaire sur chaque lecteur avec un jeu calculé à la main ; un parcours des 13 vues | M | Muter un lecteur fait échouer au moins un test |
| TST-02 | Navigateur | 37 tests Playwright sur 43 simulent l'API ; la seule spécification contre API réelle est ignorée et périmée ; la fixture de 59 Ko n'est validée par aucun schéma | [Code] `connected-decisions.spec.ts:6, 12-13` | Aucune preuve automatique que la suite fonctionne contre le vrai serveur | Élevée | Un parcours non simulé sur API amorcée ; valider la fixture par le schéma | M | Renommer un champ serveur fait échouer un test navigateur |
| TST-03 | CI | `store.pg.test.ts` et `model.pg.test.ts` (RLS sur documents et journal, aller-retour des migrations) ne tournent dans aucun workflow | [Code] `.github/workflows/agentic-specialists.yml:41` ; réussis localement [Exé] | Une politique cassée fusionne au vert | Élevée | Exécuter tous les `*.pg.test.ts` ; échec si un fichier est ignoré | S | Supprimer une politique fait échouer la CI |
| TST-04 | Qualité des tests | Valeurs attendues produites par le code testé ; blocs d'assertions sous `if` (maker/checker compris) ; ≈ 55 assertions sur le littéral `erpWrites:0` ; tests BI 360 en `toBeGreaterThan(0)` lisant la base du développeur | [Code] `analytics-platform.test.ts:140-145` ; `workspace.api.test.ts:52` ; `bi-modules.test.ts:21-41` | Preuve de plomberie, pas d'exactitude ; « écriture désactivée » non prouvée | Moyenne | Valeurs littérales ; précondition affirmée ; adaptateur espion à zéro appel | M | Parcours complet : zéro appel à l'adaptateur ERP |
| TST-05 | Exports | PDF vérifié par ses octets d'en-tête, XLSX par sous-chaîne | [Code] `reporting.api.test.ts:39-47` | Un PDF aux chiffres faux passe | Moyenne | Extraire le texte, relire le classeur, comparer au JSON | M | Chaque métrique du fichier = rapport JSON |
| TST-06 | e2e racine | 3 échecs en local sur 46 : 2 par couplage à la base du développeur, 1 réel sur le projet `mobile` (infobulle au survol), jamais exécuté en CI | [Exé] | Suite non déterministe en local ; régression mobile invisible | Moyenne | Jeu propre au test ; exécuter `mobile` en CI ou adapter le test au tactile | S | Suite verte en local après le lanceur |
| TST-07 | Hygiène des tests | Les tests réécrivent un fichier suivi (`reports/evidence/copilot_benchmark_questions.json`) et créent sept fichiers non ignorés | [Exé] | `git status` sale après chaque exécution | Moyenne | Écrire sous `var/` ou `test-results/` | S | Arbre propre après `npm test` |
| TST-08 | Oracle | Oracle Python indépendant mais limité à 8 métriques du moteur B en mémoire, jamais exécuté en CI ; définitions « à valider par le métier » | [Code] `tools/qa/bi_oracle.py:4, 28` | Couverture étroite du contrôle le plus fiable | Moyenne | Exécuter en CI ; étendre (balance âgée, familles, encaissements) ; passer par le chemin PostgreSQL | M | Écart oracle / API = 0 sur 14 scénarios étendus |
| TST-09 | CI | Deux workflows ne se déclenchent pas sur cette branche ; Node 24 dans un workflow, 22 ailleurs ; « contrôle de format » sur un seul fichier ; ni analyse statique, ni recherche de secrets, ni démarrage du conteneur | [Code] `.github/workflows/` | Signal vert trompeur | Moyenne | Consolider en un pipeline ; ajouter recherche de secrets et test de fumée du conteneur | M | Un seul pipeline requis pour fusionner |
| OPS-01 | Dépôt | 867 fichiers `tmp/` (cinq profils Chrome complets), 108 fichiers `evidence/` dont 101 captures (au moins deux montrent le client ERP réel avec identifiant de licence), 4 crochets Git sous `dev/null/`, journaux et PDF de rapports ; le tout contraire à `AGENTS.md` | [Exé] `git ls-files` ; cookies et identifiants vides d'après la taille des fichiers, historique de navigation non inspecté | Fuite potentielle de données d'entreprise ; dépôt alourdi | Élevée | Revue humaine des captures ; retrait de l'index ; décision sur la réécriture d'historique | M | `git ls-files -ci --exclude-standard` vide |
| OPS-02 | Exploitation | Ni sauvegarde, ni restauration testée, ni supervision, ni alerte, ni déploiement continu ; `/readyz` reste à 503 en production | [Code] `server/app.ts:213` | Aucune reprise après incident | Élevée | Sauvegarde chiffrée quotidienne, restauration mensuelle testée, métriques et alertes | L | Restauration complète en moins d'une durée fixée |
| DOC-01 | Documentation | Trois branches « canoniques » selon le fichier ; `AGENTS.md` décrit `dashboards/data-analysis/`, inexistant ; documentation d'API : ≈ 18 routes sur ≈ 95 ; `TEST_REPORT.md` (19 octobre, « 274 tests ») et `AUDIT_REPORT.md` (« Aucun dépôt Git ») périmés ; guide de déploiement irréalisable ; « 8 modules », port 8445 | [Code] | Affirmations non vérifiables remises à un client | Élevée | Une source de vérité ; référence d'API générée ; supprimer ou dater les rapports | M | Script CI comparant routes enregistrées et documentées |

---

## D. Matrice de rationalisation des KPI

### D.1 Règles communes proposées

Ces règles conditionnent toutes les décisions de la matrice. Elles doivent être validées par un responsable métier avant d'être codées.

| Règle | Proposition |
|---|---|
| Source unique | Tous les KPI sont calculés par le serveur dans le contrat gouverné (moteur B). Les moteurs A et L sont retirés. Aucun ratio n'est calculé dans le navigateur. |
| Devise | TND à 3 décimales. Aucun total multidevise sans table de taux datés. Les pièces en devise sont affichées avec leur taux et leur contre-valeur. |
| HT / TTC | Activité et marge en HT. Créances, dettes et encaissements en TTC. Le suffixe figure dans le libellé. |
| Avoirs | Déduits du CA ; comptés à part des factures. |
| Marge | **Taux de marque** = marge / CA HT. **Taux de marge** = marge / coût. Calculés sur les seules lignes à coût connu, avec la couverture affichée. |
| Périodes | Flux (CA, encaissements, achats) : période choisie. Positions (encours, stock, dettes) : date d'arrêté, sinon « N/D ». |
| Comparaison | Une règle par type de période (N-1 calendaire ; période adjacente de même durée, sans jour commun), renvoyée par le serveur avec son libellé. |
| Donnée absente | `null` et un motif, jamais 0 ni une valeur de repli. |
| Périmètre | Organisation du jeton, puis agences autorisées. Agence inconnue ou interdite → erreur explicite. |

Colonne **Existant** : A = `/api/v1/bi/360/*` · L = `/api/v1/dashboard`, `/api/v1/bi/360` · B = `/api/v1/analytics/overview`. Colonne **Décision** : CONSERVER · FUSIONNER · RENOMMER · DÉPLACER · CORRIGER · SUPPRIMER · AJOUTER.

### D.2 Ventes et clients

| KPI | Décision servie · utilisateur | Formule cible | Existant | Unité · période · périmètre | Décision | Emplacement cible |
|---|---|---|---|---|---|---|
| Chiffre d'affaires HT | Piloter l'activité · dirigeant, directeur commercial | Σ lignes HT postées, avoirs déduits | B `bi.data.revenue` (millimes entiers) ; A `revenueHt` ; L `revenue` (en-têtes) | TND · période · agence | **FUSIONNER** sur B | Accueil, Ventes |
| Évolution du CA | Détecter une rupture de tendance | (CA − CA de référence) / \|CA de référence\| | A `deltaPct` ; B `monthlyChangePercent` (deux mois clos) ; suite : écart A/B | % · selon la règle de comparaison | **CORRIGER** (BI-10) | Accueil, Ventes |
| Nombre de factures | Mesurer le volume | Pièces de type facture | A, L, B comptent factures + avoirs | nb · période | **CORRIGER** (BI-16) | Ventes |
| Avoirs (nombre, montant, part du CA) | Surveiller les retours et litiges | Σ avoirs ; avoirs / CA brut | Inexistant | nb, TND, % | **AJOUTER** | Ventes |
| Panier moyen HT | Suivre la valeur par vente | CA HT / nombre de factures | A `averageOrderValue` ; suite : calcul navigateur | TND · période | **CORRIGER** + **DÉPLACER** côté serveur | Ventes |
| Clients actifs | Mesurer la base active | Clients distincts facturés | B `customerCount` ; affiché « Clients distincts » et « Clients actifs » | nb · période | **RENOMMER** : un seul libellé, « Clients actifs » | Clients |
| Nouveaux clients | Mesurer la conquête | Première facture dans la période | A `newCustomersCount` (0 observé ; ignore les filtres) | nb · période | **CORRIGER** | Clients |
| Clients inactifs (90 j, 180 j) | Relancer | Dernière facture antérieure à l'arrêté − n jours, fenêtre fixe | B `portfolio.inactive90` (dépend du filtre ; un avoir « réactive ») | nb · arrêté | **CORRIGER** (DS-04) | Clients |
| Concentration (5 premiers, premier client) | Mesurer la dépendance | CA des n premiers / CA | B `topFiveSharePercent` ; A Pareto | % · période | **CONSERVER** | Clients |
| Remises accordées (montant, taux) | Contrôler la politique tarifaire | Σ (brut − net) ; remises / brut | A `totalDiscountsGranted`, `averageDiscountPct` | TND, % · période | **DÉPLACER** vers B | Ventes |
| CA par commercial | Piloter la force de vente | CA HT par représentant | A `salesByRep` | TND · période | **DÉPLACER** vers B | Ventes |
| CA moyen par client, par article | — | CA / nombre | Suite : calcul navigateur | TND | **SUPPRIMER** (redondant avec concentration et classements) | — |
| CA TTC, timbres, écart TTC | Contrôle comptable | — | Suite, tableau « Tous les KPI » | TND | **DÉPLACER** vers Qualité des données | Qualité |
| Objectif de CA et taux de réalisation | Piloter contre le budget | CA / objectif saisi | A, **inventé** (BI-01) | % | **SUPPRIMER**, puis **AJOUTER** quand une table d'objectifs existe | Accueil |
| Devis, commandes clients, taux de conversion, reste à livrer | Anticiper l'activité | Selon les pièces de l'ERP | Déclarés, toujours N/D | — | **SUPPRIMER** de l'affichage jusqu'à ingestion des devis et commandes | Ventes (ultérieur) |

### D.3 Rentabilité

| KPI | Décision servie · utilisateur | Formule cible | Existant | Unité · période · périmètre | Décision | Emplacement cible |
|---|---|---|---|---|---|---|
| Marge brute | Mesurer la rentabilité · dirigeant, directeur financier | CA à coût connu − coût | B `grossMargin` (coût connu) ; A (coût nul compté 0) ; L (en-têtes) | TND · période | **FUSIONNER** sur B | Accueil, Rentabilité |
| Taux de marque | Comparer la rentabilité commerciale | marge / CA HT × 100 | B `grossMarginPercent` ; A `markupRate` ; libellé variable (BI-18) | % | **RENOMMER** partout « Taux de marque » | Rentabilité |
| Taux de marge | Fixer un coefficient de vente | marge / coût × 100 | A `marginRate` ; suite « Marge sur coût connu » (navigateur) | % | **RENOMMER** + **DÉPLACER** côté serveur | Rentabilité |
| Couverture des coûts | Qualifier la marge | lignes à coût connu / lignes | B `marginCoverage` ; calcul navigateur | % | **DÉPLACER** en qualificatif permanent de la marge | Rentabilité, Qualité |
| Marge par famille, client, article, agence | Cibler les actions | Idem, par axe, avec N-1 | B `modules.margin.byFamily` ; A `marginByCategory`, `marginByCustomer` | TND, % | **FUSIONNER** | Rentabilité |
| Ventes à marge négative (nombre, perte) | Corriger prix et remises | Lignes où HT < coût | A, tronqué à 25 (BI-09) | nb, TND | **CORRIGER** + **DÉPLACER** vers B | Rentabilité |
| Pont de marge (prix, coût, remise, volume) | Expliquer une variation | Décomposition par article présent sur les deux périodes | A `waterfallBridge` ; sans objet sans période précédente | TND | **CORRIGER** : « non comparable » sinon | Rentabilité (analyse) |
| « Marge si prix +3 % » | Sensibilité | Arithmétique à volume constant | B (DS) | TND | **RENOMMER** « Sensibilité prix à volume constant » | Simulateur |

### D.4 Créances, encaissements, trésorerie

| KPI | Décision servie · utilisateur | Formule cible | Existant | Unité · période · périmètre | Décision | Emplacement cible |
|---|---|---|---|---|---|---|
| Encours clients à l'arrêté | Mesurer l'exposition · directeur financier | Σ soldes ouverts à l'arrêté | B `debtPortfolio.outstanding` ; A `receivablesTotal` | TND TTC · arrêté | **CONSERVER** comme valeur de référence | Accueil, Créances |
| Créances de la cohorte de factures de la période | Analyse du recouvrement d'une période | Σ soldes des factures datées dans la période | B `bi.data.receivables` ; affiché « Encours à la date d'arrêté » | TND TTC · période | **RENOMMER** et retirer des bandeaux (BI-17) | Créances (détail) |
| Encours échu et part échue | Prioriser les relances | Soldes dont l'échéance < arrêté ; / encours | B `debtPortfolio.overdue` ; A ; valeur des agents dépendante de la période | TND, % · arrêté | **FUSIONNER** sur la valeur à l'arrêté | Accueil, Créances |
| Balance âgée | Provisionner, relancer | Non échu, 1–30, 31–60, 61–90, 91–120, > 120, sans échéance | Trois implémentations (A, B module, B DS) | TND · arrêté | **FUSIONNER** (BI-12) | Créances |
| DSO | Mesurer le délai de recouvrement | À arbitrer : épuisement, ou délai réel facture → règlement | A (158 j, repli 45) ; suite N/D | jours | **CORRIGER** (BI-13) | Créances |
| Retard moyen pondéré des créances échues | Mesurer la gravité des retards | Σ montant × jours de retard / Σ échu | B `weightedOverdueDays` ; A `averagePaymentDelayDays` (non pondéré, mal nommé) ; L `averageReceivableAgeDays` | jours · arrêté | **FUSIONNER** + **RENOMMER** | Créances |
| Délai réel de règlement | Connaître le comportement de paiement | Moyenne pondérée (date de règlement − date de facture) | Inexistant, calculable aujourd'hui | jours · période | **AJOUTER** | Créances |
| Principaux débiteurs, dépassements de limite de crédit | Bloquer ou relancer | Encours par client ; encours > limite | A `topDebtorCustomers` ; B (50 premiers) ; L `overCreditLimit` | TND | **FUSIONNER** | Créances |
| Encaissements | Suivre les rentrées | Σ règlements datés dans la période | B `modules.cash.total` ; A `cashInflow` | TND TTC · période | **CONSERVER** | Encaissements |
| Taux de recouvrement | Mesurer l'efficacité | Encaissements imputés aux factures de la période / facturé TTC | Toujours N/D | % | **AJOUTER** (exige le lettrage) | Encaissements |
| Encaissements par mode, impayés et effets rejetés | Suivre le risque d'instrument | Par type de règlement | A `collectionByMethod` | TND | **DÉPLACER** vers B ; impayés à **AJOUTER** | Encaissements |
| Dettes fournisseurs | Piloter les décaissements | Σ (TTC − règlements) | A : cumul des achats (BI-05) | TND TTC · arrêté | **SUPPRIMER**, puis **AJOUTER** avec les règlements fournisseurs | Achats, Trésorerie |
| Prévision d'encaissements et de décaissements | Anticiper la trésorerie | Échéancier par dates d'échéance | A : coefficients fixes (BI-03) | TND | **SUPPRIMER**, puis **AJOUTER** | Trésorerie |
| BFR, délai fournisseurs | Piloter le cycle d'exploitation | Stocks + créances − dettes | Inexistant | TND, jours | **AJOUTER** (après dettes fournisseurs) | Accueil finance |

### D.5 Stocks

| KPI | Décision servie · utilisateur | Formule cible | Existant | Unité · période · périmètre | Décision | Emplacement cible |
|---|---|---|---|---|---|---|
| Valeur du stock | Mesurer l'immobilisation | Σ quantité × coût, toutes positions | B `stock.totalValue` et `inventoryValue` (règles d'applicabilité différentes) ; A (quantité > 0) | TND · arrêté | **FUSIONNER** (BI-19) | Accueil, Stock |
| Positions sous le seuil | Déclencher le réapprovisionnement | Seuil > 0 et quantité < seuil | Cinq définitions (BI-08) | nb · arrêté | **FUSIONNER** | Stock |
| Ruptures (stock nul ou négatif) | Traiter l'urgence | Quantité ≤ 0 | N/D dans la suite ; exclues dans A | nb | **AJOUTER** | Stock |
| Stock dormant | Déstocker | Âge = arrêté − max(dernière vente, dernière réception, ouverture) > seuil unique | A 180 j, DS 90 j, L ≥ 180 | TND, % · arrêté | **FUSIONNER** + **CORRIGER** (BI-14) | Stock |
| Rotation et couverture | Dimensionner le stock | Coût des ventes 365 j / stock moyen ; par article : quantité / consommation journalière | A (stock de fin, repli 90) ; suite N/D | tours, jours | **CORRIGER** | Stock |
| Classification ABC | Hiérarchiser | Sur consommation (valeur vendue), 80 / 95 | A sur valeur de stock | classe | **CORRIGER** l'axe | Stock |
| Classification XYZ | Régularité de la demande | Coefficient de variation mensuel | A, **fabriqué** (BI-02) | classe | **SUPPRIMER**, puis **AJOUTER** | Stock |
| Quantité suggérée | Commander | Demande × délai + sécurité − stock | A : `max(2 × seuil − quantité, 10)` | unités | **SUPPRIMER** jusqu'à délais réels | Stock |
| Surplus, transferts inter-agences | Rééquilibrer | Écart à la réserve ; appariement | B (DS) : réserve de 30 jours inventée | TND, unités | **CONSERVER** en proposition, paramètre exposé | Stock |

### D.6 Achats et fournisseurs

| KPI | Décision servie · utilisateur | Formule cible | Existant | Unité · période · périmètre | Décision | Emplacement cible |
|---|---|---|---|---|---|---|
| Achats HT | Suivre les dépenses | Σ factures fournisseurs HT, avoirs déduits, TND | B (factures liées à une commande) ; A (toutes, sans filtre de devise) | TND · période | **FUSIONNER** ; expliciter la base | Achats |
| Fournisseurs actifs, concentration des 3 premiers | Mesurer la dépendance | Part des n premiers | A, B | nb, % | **CONSERVER** | Achats |
| Commandes en cours (nombre, valeur) | Connaître les engagements | Commandes ni facturées ni annulées | A, toujours 0 (BI-07) | nb, TND · arrêté | **CORRIGER** | Achats |
| Délai commande → facture | — | Écart de dates documentaires | B `averageOrderToInvoiceDays` | jours | **RENOMMER** : ce n'est pas un délai de livraison | Achats |
| Délai de réception, taux de service, taux de réception | Évaluer les fournisseurs | Date de réception − date promise ; lignes complètes et à l'heure | N/D partout | jours, % | **AJOUTER** (exige les réceptions) | Fournisseurs |
| Évolution des prix d'achat | Négocier | Dernier prix − premier prix, par date | A : min/max sans chronologie (BI-15) | %, TND | **CORRIGER** | Achats |
| Vue « Fournisseurs » | — | — | Doublon de « Achats » | — | **FUSIONNER** les deux vues | Achats |

### D.7 Data Science, agents, qualité

| KPI | Décision servie · utilisateur | Formule cible | Existant | Décision | Emplacement cible |
|---|---|---|---|---|---|
| Prévision de CA et son intervalle | Anticiper | Moteur unique, gain mesuré contre une référence naïve | Quatre implémentations | **FUSIONNER** (DS-01, DS-07) ; supprimer celle du moteur A | Data Science |
| Erreur de prévision (WAPE) et gain | Qualifier la prévision | WAPE sur origine glissante ; gain = 1 − WAPE modèle / WAPE référence | WAPE sur 4 points, sans gain | **CORRIGER** | Data Science |
| « Modèles pilotes admis » | Suivre la gouvernance | Admis avec gain / évalués (totaux serveur) | Compteur navigateur (DS-03) | **CORRIGER** | Data Science |
| « Modèles homologués », « Modèles certifiés » | — | — | `0` codé en dur | **SUPPRIMER** | — |
| Segments RFM | Cibler | Quintiles sur fenêtre fixe | Règle dépendante du filtre | **CORRIGER** | Clients |
| Règles d'affinité | Vente croisée | Avec test de significativité | 3 co-occurrences | **CORRIGER** ou masquer | Data Science |
| Scénarios −10 / 0 / +15 % | Simuler | Paramètres saisis | Constantes | **CORRIGER** (paramétrable) | Simulateur |
| Constats par agent, montant en jeu | Prioriser | Montant par constat | Sans montant | **AJOUTER** (AG-09) | Priorités |
| Missions ouvertes, validations en attente | Suivre l'exécution | Compteurs indépendants de la période | Dépendants de la période | **CORRIGER** | Validations |
| Lignes à coût manquant, alertes de source, fraîcheur | Qualifier les chiffres | Compteurs d'ingestion | B `coverage.*`, `warnings` | **CONSERVER** + **AJOUTER** rejets et date de synchronisation | Qualité |
| « Lignes de vente analysées » | — | — | Affiche un nombre de factures distinctes | **RENOMMER** | Qualité |
| « Mouvements documentés » | — | — | 30 000 identique pour A et B (plafond possible, cause non vérifiée) | **CORRIGER** | Stock |

### D.8 Bilan chiffré de la rationalisation

Décompte des décisions portées par les 65 lignes des tableaux D.2 à D.7 (une ligne peut porter deux décisions) :

| Décision | Occurrences |
|---|---:|
| CONSERVER | 6 |
| FUSIONNER (plusieurs implémentations → une) | 13 |
| RENOMMER | 8 |
| CORRIGER (formule ou périmètre) | 20 |
| DÉPLACER (navigateur ou moteur A → contrat serveur) | 8 |
| SUPPRIMER (fabriqués, redondants ou sans source) | 8 |
| AJOUTER | 13 |

La suite déclare aujourd'hui 74 métriques et la maquette 76, auxquelles s'ajoutent les sorties du moteur A, avec de nombreux recouvrements. La cible est une cinquantaine d'indicateurs, chacun défini une seule fois (estimation, à confirmer lors de la validation du glossaire).

---

## E. Structure produit recommandée

### E.1 Principes

1. **Un produit, une adresse, une coque** : `/suite`. Les iframes, la page « Plateformes », BI 360, BI V6, le prototype DS et la maquette sortent du build livré.
2. **Un contrat, un glossaire, un formateur** : tout chiffre affiché, exporté ou cité par un agent vient du même champ serveur, porte le même libellé et le même format.
3. **Lecture avant comparaison** : chaque domaine s'ouvre sur un tableau de bord d'une période ; la comparaison A/B devient un mode, pas la page.
4. **Du constat à la décision** : chaque écran BI offre « créer une mission » ; chaque mission renvoie aux lignes source.
5. **Rien d'affiché sans source** : une vue dont tous les indicateurs sont N/D n'apparaît pas dans le menu.
6. **Validation humaine obligatoire, aucune écriture ERP** : inchangé.

### E.2 Navigation cible

| Niveau 1 | Niveau 2 | Contenu | Utilisateurs |
|---|---|---|---|
| **Accueil** | — | 6 indicateurs (CA, taux de marque, encours, part échue, valeur du stock, encaissements) sur 12 mois clos avec N-1 ; 3 priorités chiffrées ; fraîcheur des données | Dirigeant |
| **Analyse** | Ventes & clients | CA, factures, avoirs, panier, remises, clients actifs / nouveaux / inactifs, concentration, par agence, commercial, famille | Directeur commercial |
| | Rentabilité | Marge, taux de marque, taux de marge, couverture des coûts, marges négatives, pont de marge | Dirigeant, directeur financier |
| | Créances & trésorerie | Encours, balance âgée, DSO, délai réel de règlement, débiteurs, encaissements ; plus tard : dettes, échéancier, BFR | Directeur financier, comptable |
| | Achats & fournisseurs | Achats, engagements, concentration, prix ; plus tard : délais, taux de service | Acheteur |
| | Stocks | Valeur, ruptures, sous-seuil, dormant, rotation, couverture, ABC | Gestionnaire de stock |
| | *(mode)* Comparer | A/B sur n'importe quelle vue ci-dessus | Tous |
| **Prévisions** | Ventes · Encaissements · Demande | Un moteur, référence naïve et gain visibles, intervalle mesuré | Direction, achats |
| | Segments & risques | RFM sur fenêtre fixe, inactivité, priorités de relance | Commercial, finance |
| | Simulateur | Hypothèses saisies, clairement séparées des prévisions | Direction |
| | Registre des modèles | Version, fenêtre, métriques, statut | Administrateur, analyste |
| **Décisions** | Priorités | Constats des agents classés par montant en jeu | Dirigeant, responsables |
| | Missions | Cycle de vie, indépendamment de la période | Responsables |
| | Validations | Dossiers à approuver, contenu complet | Valideurs |
| | Assistant | Chat ancré, citations obligatoires | Tous |
| **Rapports** | Bibliothèque · Planification · Diffusion | Modèles par destinataire, archives avec empreinte | Direction, finance |
| **Administration** | Utilisateurs & rôles · Sources & synchronisation · Qualité des données · Paramètres métier · Journal d'audit · Politique LLM | — | Administrateur |

Soit **6 entrées de premier niveau et 2 niveaux au maximum**, contre 20 entrées et 4 niveaux aujourd'hui.

### E.3 Sort de chaque surface existante

| Surface | Sort |
|---|---|
| `/suite` | Conservée, restructurée selon E.2 |
| Portail Agentic `/` | Redirigé vers `/suite` |
| BI 360 Enterprise (iframe) | Retiré après reprise de la fenêtre d'explication par carte |
| BI Standard V6 | Retiré |
| BI 360 hérité (8443) | Écrans retirés ; définitions utiles recalculées dans le contrat |
| Prototype Data Science hérité | Retiré du build ; extrait embarqué supprimé |
| Maquette statique | Conservée hors build, comme référence de conception |
| Application de bureau | Pointe sur la suite connectée, ou suspendue |
| Mini-ERP et Copilot « Nexora » | Outil de démonstration interne, non livré |
| Smart OCR | Module optionnel, à reprendre dans la coque de la suite après UX-07 |

---

## F. Backlog priorisé

Priorités : **P0** arrêter d'afficher du faux et sécuriser le dépôt · **P1** une seule vérité · **P2** produit utilisable en démonstration crédible · **P3** branchement réel · **P4** valeur avancée.
L'ordre d'exécution suit la numérotation. Efforts indicatifs pour un développeur confirmé.

### P0 — Immédiat (bac à sable seulement, environ 2 semaines)

| N° | Lot | Constats | Dépend de | Effort | Critère d'acceptation |
|---|---|---|---|---|---|
| 0.1 | Décision sur les données réelles du dépôt : revue des 101 captures, des extraits et des profils Chrome ; retrait de l'index ; choix sur la réécriture d'historique | DAT-03, OPS-01 | Accord du propriétaire des données | M | `git ls-files -ci --exclude-standard` vide ; décision écrite |
| 0.2 | Supprimer les valeurs fabriquées du moteur A : objectif, XYZ, prévision de trésorerie, sinus et faux backtest, dettes fournisseurs, valeurs de repli, pastilles | BI-01 à BI-06, BI-28 | — | M | Aucun littéral de repli ; base vide → `null` |
| 0.3 | Sortir du build la maquette, le prototype DS et le lien « Maquette » ; statuer sur l'application de bureau | PRD-05, PRD-06 | — | S | Build sans `platform/suite-preview` ni `platform/ds` |
| 0.4 | Corriger les libellés faux de la suite : « Créances » du bandeau, taux de marque / marge, « comparé à une référence naïve », dénominateur des modèles admis, identité codée en dur | BI-17, BI-18, DS-01 (texte), DS-03, AG-08 | — | M | Un libellé par formule ; identité = `/platform/context` |
| 0.5 | Période par défaut ancrée sur la date d'arrêté | BI-21 | — | S | Accueil sans avertissement de durée inégale |
| 0.6 | Corrections ponctuelles : expression régulière de `decision-gates.ts`, message 403 corrompu, export CSV de BI 360 (ou retrait), agence inconnue | AG-02, UX-02, BI-23, BI-30 | — | S | Tests unitaires dédiés |
| 0.7 | Retirer ou dater les documents périmés et les affirmations non étayées | DOC-01, AG-14 | — | S | Aucun chiffre de test sans artefact du même commit |

### P1 — Une seule vérité (environ 4 à 6 semaines)

| N° | Lot | Constats | Dépend de | Effort | Critère d'acceptation |
|---|---|---|---|---|---|
| 1.1 | Glossaire métier validé (règles D.1) et couche sémantique unique dans le contrat serveur | PRD-04, BI-10 à BI-19, BI-26 | Validation métier | L | Chaque KPI de la section D a une définition, un test à valeur littérale et un seul champ |
| 1.2 | Retrait de BI 360 iframe, BI V6, page Plateformes, moteurs A et L, code mort | PRD-04, SEC-09, SEC-10 | 1.1 | M | Plus aucune iframe ; routes `/bi/360/*` supprimées |
| 1.3 | Formateur, composants et états d'erreur partagés | BI-27, UX-02, UX-03, UX-04 | — | M | Même montant, même rendu partout |
| 1.4 | Modèle d'autorisation unique par permissions ; rôles PostgreSQL sans privilège | SEC-01, SEC-02, SEC-03 | — | M | Matrice rôle × route testée ; `rolsuper` faux |
| 1.5 | Filet de tests : lecteurs de KPI, parcours non simulé de `/suite`, tous les tests PG en CI, fixture validée par schéma, exports relus, suite e2e déterministe | TST-01 à TST-07 | 1.1 | L | Muter un lecteur ou un champ serveur fait échouer la CI |
| 1.6 | Moteur de prévision unique : origine glissante, référence naïve obligatoire, gain, réconciliation ; fenêtres fixes pour RFM et inactivité | DS-01 à DS-04, DS-07, DS-08 | 1.1 | L | Aucun modèle admis sans gain ; somme des agences = total |
| 1.7 | Générateur synthétique à scénarios et banc de tests statistiques | DAT-11, DS-11 | 1.6 | L | Signaux plantés retrouvés ; bruit blanc non admis |

### P2 — Produit de démonstration crédible (environ 6 à 8 semaines)

| N° | Lot | Constats | Dépend de | Effort | Critère d'acceptation |
|---|---|---|---|---|---|
| 2.1 | Nouvelle navigation, page d'accueil mono-période, comparaison en mode, bandeau pilotant tous les modules | BI-20, BI-22, UX-01, UX-05 | 1.1, 1.3 | L | 6 entrées, 2 niveaux ; test utilisateur « lire l'accueil en 30 secondes » |
| 2.2 | Indicateurs manquants calculables sans nouvelle donnée : avoirs, délai réel de règlement, ruptures, remises, CA par commercial, marges négatives | Section D (AJOUTER) | 1.1 | M | Oracle étendu à ces indicateurs |
| 2.3 | Agents : montant en jeu, recommandation explicite, dossier complet pour le valideur, missions indépendantes de la période, interface en cinq entrées | AG-03, AG-05 à AG-09, AG-12 | 1.1 | L | Chaque recommandation chiffrée ; validation sur contenu |
| 2.4 | Assistant : pseudonymisation, citations, erreurs différenciées, quota non consommé en cas de panne | AG-01, AG-04, AG-10 | Clé LLM créditée | M | Invite sans nom de tiers ; matrice de pannes testée |
| 2.5 | Rapports reproductibles, modèles par destinataire, PDF Unicode, libellés français | REP-01, REP-04 | 1.1 | M | Même rapport → même empreinte |
| 2.6 | Administration : utilisateurs, rôles, périmètres, paramètres métier, journal exportable | REP-05, DS-08 | 1.4 | L | Créer un utilisateur limité à une agence |
| 2.7 | Performance : cache par révision, charges utiles par module, arrêt du sondage inutile, limites de débit par identité | SEC-05, SEC-11 | 1.2 | M | p95 < 400 ms sur le jeu de démonstration |
| 2.8 | Smart OCR : correction des champs, aucune valeur de repli, traitement asynchrone, arabe | UX-07, SEC-06, DAT-06 (partie OCR) | — | L | Corriger un total crée une version |

### P3 — Branchement réel (dépend d'accès externes, environ 8 à 12 semaines)

| N° | Lot | Constats | Dépend de | Effort | Critère d'acceptation |
|---|---|---|---|---|---|
| 3.1 | Authentification OIDC de bout en bout | PRD-02, SEC-07 | Fournisseur d'identité du client | L | Test navigateur contre un fournisseur de test |
| 3.2 | Stockage analytique relationnel à l'échelle | DAT-02, DAT-10, AG-11 | 1.1 | XL | 36 mois réels chargés ; budget de latence tenu |
| 3.3 | Connecteur ERP en lecture seule et pipeline d'ingestion avec rapprochement | PRD-01, DAT-01, DAT-04, DAT-05, DAT-09 | Sauvegarde IAINEG, réponses de l'éditeur (annexe 1), 3.2 | XL | Un mois clos rapproché au millime avec le journal des ventes |
| 3.4 | Fiscalité et devises | DAT-04, DAT-06, DAT-07 | 3.3, validation comptable | L | Facture FODEC + TVA + timbre + RS rapprochée |
| 3.5 | Indicateurs dépendant de nouvelles données : dettes fournisseurs, échéancier, BFR, taux de recouvrement, délais et taux de service, devis et commandes, objectifs | Section D (AJOUTER) | 3.3 | L | Chacun rapproché avec un état de l'ERP |
| 3.6 | Déploiement : image complète, proxy TLS, worker, migrations, sauvegarde et restauration testées, supervision | PRD-03, OPS-02, REP-02, TST-09 | 3.1 | L | Pile démarrée en CI ; restauration chronométrée |
| 3.7 | Diffusion réelle des rapports | REP-03 | 3.6, fournisseur d'envoi | M | Message reçu ; échec visible |
| 3.8 | Période d'observation : au moins 3 mois de prévisions confrontées au réalisé avant tout affichage client | DS-01, DS-09 | 3.3 | — | Rapport d'écart publié |

### P4 — Valeur avancée (après P3)

| N° | Lot | Dépend de | Effort |
|---|---|---|---|
| 4.1 | Demande intermittente par article, point de commande et stock de sécurité fondés sur délais réels | 3.5, 3.8 | XL |
| 4.2 | Score de risque de paiement par client et par facture | 3.5 | L |
| 4.3 | Score d'inactivité calibré | 3.8 | L |
| 4.4 | Détection statistique d'anomalies | 3.8 | L |
| 4.5 | Mesure de l'effet des décisions (groupes témoins, suivi à 30/60/90 jours) | 2.3, 3.3 | L |
| 4.6 | Registre de modèles persistant et suivi de dérive | 1.6, 3.2 | M |
| 4.7 | Application de bureau et mobile sur la suite connectée | 3.1, 3.6 | L |

---

## G. Liste de contrôle de mise en production

### G.1 Réalisable maintenant, en bac à sable

- [ ] Retirer du dépôt les profils de navigateur, captures et extraits (après décision) — lot 0.1
- [ ] Supprimer toute valeur fabriquée ou de repli — lot 0.2
- [ ] Sortir maquette et prototype du build — lot 0.3
- [ ] Un glossaire, une couche sémantique, un formateur — lots 1.1, 1.3
- [ ] Retirer les interfaces et moteurs redondants — lot 1.2
- [ ] Modèle d'autorisation unique ; rôles PostgreSQL sans privilège — lot 1.4
- [ ] Tests des lecteurs de KPI, parcours non simulé, tests PG en CI, exports relus — lot 1.5
- [ ] Moteur de prévision unique avec référence naïve et banc statistique — lots 1.6, 1.7
- [ ] Navigation cible et page d'accueil — lot 2.1
- [ ] Administration des utilisateurs et paramètres — lot 2.6
- [ ] Image de conteneur complète et test de fumée (sur un poste disposant de Docker) — partie du lot 3.6
- [ ] Pseudonymisation avant appel au LLM — lot 2.4

### G.2 Exige un accès à l'ERP (copie restaurée, jamais la production)

- [ ] Réponses aux 10 questions ouvertes de `docs/erp/IAINEG_READ_MODEL.md`
- [ ] Exécution et validation du brouillon SQL sur une copie
- [ ] Rapprochement du CA, des encours et du stock avec les états de l'ERP pour un mois clos
- [ ] Vocabulaire réel des statuts de pièces, conventions de signe, sémantique des montants en devise
- [ ] Compte de lecture seule dédié, fenêtre d'extraction, volumétrie mesurée

### G.3 Exige un historique réel

- [ ] 36 mois de lignes de vente (48 pour la saisonnalité, Ramadan compris) pour toute prévision
- [ ] 24 mois de couples commande → réception par fournisseur pour les délais et le réapprovisionnement
- [ ] 24 mois de règlements lettrés pour le DSO réel et le risque de paiement
- [ ] Période d'observation de 3 mois avant d'afficher une prévision à un utilisateur final

### G.4 Exige des identifiants ou des services externes

- [ ] Fournisseur d'identité OIDC (émetteur, audience, correspondance des revendications rôle et agences)
- [ ] Clé LLM créditée ; accord de traitement des données avec le fournisseur
- [ ] Service d'envoi d'e-mails (et, si retenu, de messagerie) avec domaine vérifié
- [ ] Certificat TLS, nom de domaine, hébergement
- [ ] Stockage de sauvegardes chiffré, hors site

### G.5 Exige une validation du client

- [ ] Glossaire des indicateurs (définition du DSO, du stock dormant, des tranches de la balance âgée, traitement des avoirs)
- [ ] Autorisation d'utiliser des données pseudonymisées et périmètre de cette autorisation
- [ ] Matrice des rôles et des agences
- [ ] Seuils métier (alertes, matérialité, niveau de service cible)
- [ ] Règles fiscales applicables (FODEC, retenue à la source, timbre, taux de TVA)
- [ ] Objectifs commerciaux et budgets à charger
- [ ] Confirmation écrite que toute recommandation reste soumise à validation humaine et qu'aucune écriture ERP n'est attendue
- [ ] Recette signée par persona sur données réelles

### G.6 Critères de sortie proposés avant un premier client pilote

1. Aucun chiffre affiché sans source ; aucun constat de gravité Critique ouvert.
2. Un mois clos rapproché au millime avec l'ERP pour le CA, les encours et la valeur du stock.
3. Connexion OIDC, cloisonnement par organisation et par agence prouvés par des tests non simulés.
4. Sauvegarde restaurée avec succès ; pile déployée depuis l'image construite en CI.
5. Chaque prévision affichée porte sa référence naïve, son gain et sa couverture mesurée.
6. Recette par persona signée.

---

## Annexe 1 — Données à demander à l'éditeur de l'ERP (L'Assistance Informatique)

Les noms de tables viennent de `docs/erp/IAINEG_READ_MODEL.md`, correspondance **non vérifiée**. Profondeur minimale : 36 mois.

| Domaine | Données | Points à faire préciser |
|---|---|---|
| Ventes | En-têtes et lignes de factures et d'avoirs ; bons de livraison ; commandes ; devis | Statuts de pièce, codes d'avoir, annulations, lien devis → commande → BL → facture |
| Prix et remises | Prix brut, remise de ligne et de pied, prix net | Ordre d'application des remises |
| Taxes | TVA par ligne, FODEC, droit de timbre, retenue à la source | Base de calcul de chaque taxe |
| Clients | Fiche (création, secteur, agence, commercial, conditions, limite de crédit) | Clients comptoir et clients divers |
| Règlements clients | Règlements datés, mode, imputation aux factures (lettrage), effets, impayés | Sens des écritures, règlements partiels, avances |
| Encours | Solde par tiers et par pièce, échéances | Date d'échéance contractuelle ou calculée |
| Fournisseurs | Fiche, conditions, délai contractuel | — |
| Achats | Commandes (date promise), réceptions, factures et avoirs, lignes | Lien commande → réception → facture ; frais d'approche |
| Règlements fournisseurs | Règlements datés et imputés | Indispensable aux dettes et au BFR |
| Stocks | Positions par article et dépôt ; mouvements ; inventaires ; seuils | Mode de valorisation ; historique du PMP |
| Articles | Fiche, famille, unité, dates de création et de fin de vie, quantité minimale de commande | Articles composés, services |
| Organisation | Sites, dépôts, agences, commerciaux | Correspondance site ↔ agence |
| Devises | Devise par pièce, taux appliqué | Signification du montant HT stocké (devise ou TND) |
| Sécurité | Utilisateurs, groupes, droits par site | Pour reproduire les périmètres |
| Contrôle | Totaux mensuels du journal des ventes, de la balance âgée et de l'inventaire valorisé | Servent d'étalon au rapprochement |
| Technique | Fenêtre d'historique fiable, volumétrie, modalités d'un accès en lecture seule sur une copie | Question 10 du document de correspondance |

## Annexe 2 — Tests manquants prioritaires

1. Test tabulaire des 53 lecteurs de métriques de la suite, cas nuls et dénominateurs nuls compris.
2. Parcours `/suite` non simulé en CI : connexion, changement d'agence et de période, CA affiché égal à l'oracle.
3. Validation de la fixture navigateur par le schéma du contrat.
4. Oracle exécuté par le chemin PostgreSQL sur les 14 scénarios.
5. Extension de l'oracle : marge par famille, balance âgée, encaissements mensuels, classements, stock.
6. Tous les tests PostgreSQL en CI, avec contrôle positif et négatif par table et rôle de connexion non privilégié.
7. Contenu des exports : texte du PDF et classeur relus, caractères arabes, 3 décimales.
8. Preuve de l'absence d'écriture : adaptateur espion, zéro appel sur un parcours complet.
9. Matrice de pannes du LLM (délai, quota, refus, réponse vide).
10. Contrat du second fournisseur LLM contre un serveur local.
11. Processus worker : un rappel et un rapport par créneau, pas de doublon au redémarrage.
12. Avoirs, annulations, remises et TVA à travers la vue d'ensemble et chaque agent, avec valeurs exactes.
13. Matrice rôle × vue dans le navigateur contre l'API réelle.
14. Test de fumée du conteneur et de l'application de bureau.
15. Rapprochement avec l'ERP réel sur un mois clos (exige l'accès).

## Annexe 3 — Pièces de l'audit

Captures d'écran et sondes produites pendant l'audit (hors dépôt, dossier temporaire de session) : 52 écrans de la suite, 12 captures complémentaires, rapports PDF/XLSX/JSON de contrôle, scripts de sonde. Elles ne sont pas versionnées ; elles peuvent être régénérées en relançant l'application avec `node scripts/launch.mjs`.





