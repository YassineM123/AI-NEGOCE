# Décisions en attente du propriétaire

Rédigé le 30 décembre 2026, à la suite de `docs/audit/AUDIT_COMPLET_2026-12-30.md`.

Ce document liste les décisions que les corrections techniques ne peuvent pas prendre à la place du
propriétaire. Aucune n'a été appliquée, sauf la F, décidée le 1er janvier 2027. Pour chacune : le contexte, les options, et ce que l'option
entraîne. Les chiffres sont reproductibles par la commande indiquée, ou attribués à leur source.

| # | Décision | Réf. audit | Bloque |
|---|---|---|---|
| A | Données réelles suivies par Git : historique et visibilité du dépôt | DAT-03, OPS-01 | Tout partage du dépôt |
| B | Branche canonique | DOC-01 | Fusion des corrections |
| C | Retrait des surfaces et moteurs redondants | PRD-04 | Cohérence des indicateurs |
| D | Validation de la matrice d'autorisations BI | SEC-02 | Mise en service multi-rôles |
| E | Validation des seuils Data Science et du glossaire KPI | BI-13 à BI-18 | Publication de prévisions |
| F | Application de bureau : **décidé** (suite connectée) ; distribution à d'autres postes à décider | PRD-05 | Distribution |
| G | Clé API du fournisseur LLM : rotation et crédit | — | Conversations réelles |

---

## A. Données réelles suivies par Git

**Contexte.** Le dépôt suit des artefacts issus de l'ERP du client :

- `evidence/` : 108 fichiers suivis dont 101 captures PNG (`git ls-files evidence`), réparties entre
  `evidence/audit` (50), `evidence/exploration` (44) et `evidence/review` (14). D'après la revue
  visuelle faite pendant la session de correction, 33 captures montrent le numéro de licence de
  l'ERP et 5 montrent des raisons sociales de clients réels avec des montants. Ce décompte n'a pas
  été refait par un second relecteur ; l'audit, lui, n'avait ouvert que 2 captures sur 101.
- `Database/extractions/` : 16 fichiers suivis, dont 10 extraits pseudonymisés (hors
  `demonstration/`) lus par `server/demo-database.ts`. L'audit relève que les pseudonymes sont des
  SHA-256 sans sel, donc réversibles par dictionnaire (DAT-03).
- `data/INVENTAIRE_NEGOCE.csv`, `data/INVENTAIRE_NEGOCE_V2.csv`, `data/MAPPING_SQL_NEGOCE.csv` :
  inventaire et correspondance du schéma de la base ERP.

Le dépôt a une copie distante sur GitHub. Sa visibilité (public ou privé) et la liste des personnes
qui y ont accès n'ont pas été vérifiées. Retirer un fichier de l'index ne le retire pas de
l'historique : tout clone existant le conserve.

**Options.**

1. **Retrait de l'index seulement.** Les fichiers disparaissent des prochains commits et restent
   lisibles dans l'historique. Suffisant uniquement si le dépôt est privé, restera privé, et si le
   propriétaire des données accepte ce niveau.
2. **Retrait de l'index et réécriture de l'historique** (`git filter-repo`), puis poussée forcée.
   Tous les identifiants de commit changent, les branches distantes et les clones existants doivent
   être recréés, les demandes de fusion ouvertes sont perdues. GitHub conserve des objets
   inaccessibles un certain temps : une demande de purge au support est nécessaire. À faire une
   seule fois, après la décision B.
3. **Nouveau dépôt propre** créé à partir de l'arbre courant nettoyé ; l'ancien est archivé en
   privé ou supprimé. Plus simple que l'option 2, perd l'historique.
4. **Statu quo**, avec un accord écrit du propriétaire des données. Dans ce cas la mention « données
   entièrement fictives » affichée sur ces extraits doit quand même être corrigée.

**À décider aussi.** Où vivent les extraits s'ils sortent du dépôt (`server/demo-database.ts` en a
besoin pour le mode démonstration) ; si le numéro de licence visible doit être signalé à l'éditeur
de l'ERP.

**Recommandation technique.** Option 2 ou 3 si le dépôt est ou a été public, ou partagé hors de
l'entreprise. Rendre le dépôt privé immédiatement ne coûte rien et ne préjuge pas de la suite.

---

## B. Branche canonique

**Contexte.** Trois noms circulent :

Les trois existent sur le dépôt distant (références locales `origin/*`, non rafraîchies pendant
cette session). Mesure faite le 30 décembre avec `git rev-list --count` par rapport à la branche de
correction `fix/audit-2026-12-30` :

| Branche | Désignée par | Dernier commit | Commits absents de la branche de correction |
|---|---|---|---|
| `feature/unified-ai-analytics-platform` | `AGENTS.md`, `docs/agentic/ai-director-specialists-mvp.md`, `docs/PHASE2_DATABASE_DEMO.md` | 2026-11-26 | 4 |
| `feature/ai-negoce-complete-demo` | `dashboards/bi-standard-v6/README.md`, `docs/ENRICHED_LINKED_SYNTHETIC_DATA.md`, `docs/LIVING_SYNTHETIC_POSTGRES_DEMO.md`, `docs/agentic/PV_RECETTE_UI_POSTGRES_2026_11_23.md` | 2026-12-23 | 0 |
| `feature/intelligence-suite-v1-unified` | aucun document d'instructions ; c'est la base de `fix/audit-2026-12-30` | 2026-12-28 | 0 |

La branche que `AGENTS.md` déclare canonique est donc la plus ancienne des trois, et elle porte
4 commits qui ne sont dans aucune des deux autres lignes de travail. Leur contenu n'a pas été
examiné. Les corrections de l'audit sont sur `fix/audit-2026-12-30` (7 commits au-dessus de
`feature/intelligence-suite-v1-unified`, plus des modifications non validées), non fusionnée.

**Options.**

1. Déclarer `feature/intelligence-suite-v1-unified` canonique, y fusionner les corrections,
   corriger les trois noms dans les documents. C'est la branche la plus récente et elle contient
   déjà `feature/ai-negoce-complete-demo`.
2. Fusionner le tout dans `main` et faire de `main` la seule référence ; les branches `feature/*`
   deviennent des branches de travail éphémères.
3. Conserver `feature/unified-ai-analytics-platform` comme nom : il faut alors y fusionner l'état
   actuel, soit 52 commits de retard à rattraper.

**À faire dans tous les cas.** Examiner les 4 commits propres à
`feature/unified-ai-analytics-platform` avant de l'abandonner ou de la réécrire
(`git log fix/audit-2026-12-30..origin/feature/unified-ai-analytics-platform`).

**Conséquence sur la CI.** Aucune : les workflows se déclenchent sur toute poussée, ou sur les
motifs `main`, `feature/**`, `fix/**`. Aucun ne cite un nom de branche précis.

---

## C. Retrait des surfaces et moteurs redondants

**Contexte.** L'audit compte trois moteurs de calcul et six interfaces BI (PRD-04). Un même
indicateur prend des valeurs différentes selon l'écran. Sont concernés :

- BI 360 en iframe (`dashboards/bi-360/`, servi sous `/platform/bi/`) ;
- BI Standard V6 (`dashboards/bi-standard-v6/`, sans build) ;
- l'application héritée du port 8443 (`src/`) ;
- le moteur A (`server/bi/*`, routes `/api/v1/bi/360/*`) et le moteur L (`server/erp-db.ts`,
  `server/erp-bi.ts`, routes `/dashboard`).

`AGENTS.md` demande aujourd'hui de **préserver** les tableaux de bord Data Analyse et Data Science
existants. Un retrait contredit cette consigne : elle doit être levée explicitement.

**Options.**

1. **Retirer** ces surfaces et les deux moteurs ; la suite `/suite` et le moteur B (contrat
   `/analytics/overview`) restent seuls. Supprime la source des écarts. Smart OCR, Copilot et le bac
   à sable ERP vivent dans l'application 8443 : il faut décider de leur sort en même temps.
2. **Geler** : les garder dans le dépôt, hors du build de production et hors de la navigation, avec
   un bandeau « hérité, non maintenu ». La pile conteneurisée ne sert déjà pas l'application 8443.
3. **Conserver** et aligner les trois moteurs sur une définition unique. Option la plus coûteuse :
   chaque indicateur doit être maintenu trois fois.

**Dépendance.** La décision D ne porte que sur le moteur A ; elle devient sans objet avec l'option 1.

---

## D. Matrice d'autorisations BI

**Contexte.** Jusqu'au 30 décembre, un commercial lisait les finances, la rentabilité et les achats
sur `/api/v1/bi/360/*`. Une matrice par permission a été implémentée ; elle est décrite dans
`docs/SECURITY_MODEL.md` et porte la mention « à valider par le propriétaire ». Elle traduit une
hypothèse de l'équipe technique, pas une règle de gestion confirmée.

**À valider.**

- Quel rôle voit quoi : marge et prix de revient, créances, achats, stock, par agence ou toutes
  agences.
- Le commercial doit-il voir la marge de ses propres ventes ?
- Qui peut exporter, et qui peut acquitter une alerte (l'acquittement ne contrôle pas la catégorie
  de l'alerte aujourd'hui).
- Les routes encore protégées par des listes de rôles, listées dans `docs/SECURITY_MODEL.md` :
  les migrer vers les permissions, ou les laisser.

**Options.** Valider telle quelle ; valider avec corrections (les indiquer ligne par ligne dans la
matrice) ; ou reporter si la décision C retire le moteur A.

---

## E. Seuils Data Science et glossaire KPI

**Contexte.**

- Une prévision n'est publiée que si elle bat la meilleure référence naïve d'au moins 10 % de WAPE
  relatif, avec des plafonds de WAPE et de biais. Les valeurs sont dans `server/ds-policy.ts`
  (version `ds-policy-2026-12-30.1`) et expliquées dans `docs/DATA_SCIENCE_FORECAST_POLICY.md`.
  Elles ont été choisies par l'équipe technique sur un jeu d'essai synthétique. Aucune n'a été
  validée par le métier ni sur des données réelles.
- Les définitions d'indicateurs (créances, marge, DSO, stock dormant, sous-seuil) sont fixées dans
  `server/analytics-kpis.ts`. L'audit avait relevé des définitions contradictoires (BI-13 à BI-18).

**À valider.**

- Le gain minimal exigé et les plafonds d'erreur : quelle erreur de prévision est acceptable pour
  décider d'un réapprovisionnement ou d'une relance ?
- Pour chaque indicateur : la formule, l'unité, la période, et le nom affiché (« taux de marge » et
  « taux de marque » ne sont pas interchangeables).
- Qui signe : direction financière pour créances et marge, responsable stock pour dormant et seuils.

**Options.** Valider ; corriger puis valider ; ou maintenir l'affichage actuel avec la mention
« seuils non validés », qui est l'état présent.

---

## F. Application de bureau

**Décidé le 1er janvier 2027 par le propriétaire : option 3, l'application ouvre la suite connectée.**

**État.** L'application Tauri (`desktop/`) démarre les services locaux par `scripts/launch.mjs` s'ils
ne tournent pas déjà, affiche `/suite` en mode bac à sable, puis arrête en se fermant ce qu'elle a
démarré. La maquette reste consultable à `/platform/suite-preview/` et, sur le poste du propriétaire,
par un raccourci séparé nommé « AI-NEGOCE Maquette ».

**Limites.** L'exécutable exige ce dépôt et Node.js sur le même ordinateur. Il utilise l'identité de
développement et les données de démonstration. Il n'y a plus d'installeur.

**Reste à décider.** La distribution sur d'autres postes, qui suppose un serveur joignable et une
authentification réelle côté frontend (voir `DEPLOYMENT_GUIDE.md`).

---

## G. Clé API du fournisseur LLM

**Contexte.** Une clé API du fournisseur LLM a été collée dans une conversation pendant le projet.
Une clé exposée de cette façon doit être considérée comme compromise, quel que soit l'endroit. Par
ailleurs le compte associé n'a pas de crédit : l'audit a observé un refus du fournisseur, et la
qualité des réponses génératives n'a jamais pu être évaluée.

**Actions, que seul le titulaire du compte peut faire.**

1. Révoquer la clé dans la console du fournisseur et en créer une nouvelle.
2. Placer la nouvelle clé uniquement dans le fichier `.env` local ou dans le gestionnaire de secrets
   du serveur ; jamais dans une conversation, un commit ou une capture.
3. Créditer le compte, ou décider que le produit reste en mode déterministe (sans LLM).

**À décider aussi.** Le budget mensuel accepté. Les plafonds d'appels par utilisateur et par
organisation sont réglables (`AGENTIC_DAILY_LLM_CALL_LIMIT`, `AGENTIC_TENANT_DAILY_LLM_CALL_LIMIT`,
voir `docs/CONFIGURATION.md`). Ce qui est transmis au fournisseur est décrit dans
`docs/agentic/ADVANCED_WORKFLOWS.md`.

---

## Ordre conseillé

1. **G** et la mise en privé du dépôt (A) : immédiats, sans dépendance.
2. **B**, puis **A** : une réécriture d'historique se fait une fois, sur la branche retenue.
3. **C**, puis **D** : inutile de valider une matrice pour un moteur qui serait retiré.
4. **E** et **F**.
