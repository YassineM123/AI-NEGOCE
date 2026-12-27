# Base IAINEG → modèle de lecture de la suite

**Statut : proposition non vérifiée.** Ce document est tiré du dictionnaire « Conception & dictionnaire complet — Base IAINEG » (SQL Server 2019, version BD 2026.14, sauvegarde du 15/12/2026). Aucune requête n'a été exécutée sur la base : elle n'était pas accessible au moment de la rédaction. Les noms de tables et de colonnes viennent du dictionnaire ; **la signification des codes** (`etat`, `sens`, `type_mvt`, `usage`…) **n'y figure pas** et doit être confirmée par l'éditeur ou sur une copie restaurée avant toute utilisation.

Le projet de vues associé est dans [`iaineg-read-views.draft.sql`](iaineg-read-views.draft.sql). Il n'a jamais été exécuté.

## Ce que la suite attend

BI, Data Science et les agents lisent un seul jeu (`Dataset`, `server/data.ts` et `server/services.ts`) : ventes par ligne, créances par facture, stock par article et dépôt, et deux historiques facultatifs (paiements clients, documents fournisseurs). Connecter IAINEG revient à alimenter ce jeu ; aucun écran ni agent n'est à réécrire.

Règles déjà appliquées par la suite et à respecter par l'extraction :

- Montants en TND à trois décimales. Les documents en devise ne sont jamais additionnés au TND.
- Un coût inconnu vaut `null`, jamais zéro : la marge du groupe concerné devient indisponible.
- Les avoirs portent un chiffre d'affaires et un coût négatifs ; les documents annulés sont exclus par l'application, pas supprimés par l'extraction.
- Les identifiants servent aux jointures ; les noms sont des libellés. Les données personnelles ne quittent pas l'ERP en clair (voir « Données à ne jamais extraire »).

## Correspondances proposées

### Ventes — `Sale` (une ligne par ligne facturée)

Les factures (`doc_ent_facture`, 403 693 entêtes) n'ont pas de table de lignes propre : d'après le dictionnaire, une facture regroupe des bons de livraison, dont l'entête `doc_ent_blbr` porte la référence de facture (`iddocseriefact`, `prefixefact`, `numerofact`) et dont les lignes sont dans `doc_ligne_blbr` (1 549 712 lignes).

| Champ de la suite | Source IAINEG proposée | À confirmer |
| --- | --- | --- |
| `invoiceId` | `doc_ent_facture` : `iddocserie` + `prefixe` + `numero` | Unicité de ce triplet ; il est la clé primaire déclarée |
| `id` (ligne) | `doc_ligne_blbr` : `iddocserie` + `prefixe` + `document` + `lignenum` | — |
| `date` | `doc_ent_facture.datefacture` | Date de facture ou de livraison (`doc_ent_blbr.datedoc`) pour le CA |
| `agency` | `doc_ligne_blbr.sitecode` → `site_param.id_site`, `site_param.nom` | 7 sites déclarés ; lesquels sont des agences commerciales |
| `customerId` | `doc_ent_facture.clicode` → `client.code` | `FactCode` désigne-t-il un tiers facturé différent |
| `customer` | `client.nom` | À pseudonymiser hors de l'ERP |
| `productId`, `product` | `doc_ligne_blbr.ref_c` → `ARTICLE.REF_C`, `ARTICLE.intitule` | — |
| `family` | `ARTICLE.IdFamille` → `art_famille.identifant`, `art_famille.intitule` | — |
| `representative` | `doc_ent_blbr.represent` → `representant.identifiant` (`nom`, `prenom`) | `represent2` existe : règle de partage |
| `quantity` | `doc_ligne_blbr.qte` | Unité : vente ou stock (`coefficient`, `unite_achat`) |
| `revenue` | `doc_ligne_blbr.mtht` | Net de remise ou non (`mtrem`, `mtrem_ventile`) ; lignes `gratuit` |
| `cost` | `doc_ligne_blbr.prixrevient` × `qte`, ou `pmpa` × `qte` | Base de coût retenue par l'entreprise : prix de revient, `prixrevientc` ou PMP |
| `kind` | `doc_serie.famille` : `AVF`, `AVR`, `AVN` = avoir | Signe des montants sur les avoirs dans la base |
| `status` | `doc_ent_blbr.etat`, `doc_ent_facture.etatcompt` / `etatstat`, `doc_ent_facture.Simulation` | Valeurs des codes ; exclusion des simulations |
| filtre ventes | `doc_serie.usage = 'VTE'` | `usage` vaut `VTE` / `ACH` d'après la page des familles de documents |
| devise | `doc_ent_facture.NatDevise`, `Taux_dev`, `Mtht_Dev` | Code de la devise nationale (`dossier_param.DeviseNational`) |

Contrôle de cohérence : la table de faits `statistique` (780 712 lignes : `site`, `date_mvt`, `client`, `represent`, `ref_c`, `ca_vte`, `ca_ret`, `qte_vte`, `prix_revient`, `usage`) est décrite comme l'agrégat ventes/marges de l'ERP. Elle n'a pas de numéro de facture, donc elle ne peut pas alimenter `Sale`, mais ses totaux par mois et par site doivent retrouver ceux de l'extraction. Un écart signale une règle mal comprise.

### Créances — `Receivable` (solde ouvert par facture)

| Champ | Source proposée | À confirmer |
| --- | --- | --- |
| `invoiceId` | `encrecouvrement` : `iddocseriedet` + `prefixe` + `documentdet` + `lignedet` | Lien avec la facture d'origine (`origine`, `idorigine`, `numint`) |
| `customerId` | `encrecouvrement.codeclient` → `client.code` | — |
| `date` | `encrecouvrement.datedoc` (à défaut `daterec`) | — |
| `dueDate` | `encrecouvrement.Echeance` | `dateechorg` = échéance d'origine avant report |
| `outstanding` | `montant` − `mtutilise` | Sens débit/crédit (`sens`), exclusion des lignes `clotpert`, `garantie`, `EtatDocAnn` |
| `agency` | `iddocseriedet` → `doc_serie.site` | — |

`encrecvent` (652 257 lignes) est le lettrage entre débits et crédits ; il sert de contrôle (`mtutilise` doit égaler la somme ventilée). `encsoldeclient` et la vue `View_TiersSolde` donnent un solde par tiers à rapprocher.

### Stock — `InventoryItem` (position par article et dépôt)

| Champ | Source proposée | À confirmer |
| --- | --- | --- |
| `reference`, `product` | `stk_art.ref_c` → `ARTICLE.REF_C`, `ARTICLE.intitule` | `stk_art` est aussi détaillée par lot (`idlot`) : somme par article et dépôt |
| `agency` | `stk_art.idsite` → `site_param` | Dépôts sans activité commerciale |
| `quantity` | `qteinit` + `qtee` − `qtes` | Formule exacte ; quantités réservées (`qte_reserve_s`, `qte_reserve_devis`, `qte_reserve_of`) |
| `reorderPoint` | `article_site.stkminimal` (`site`, `ref_c`) | Seuil saisi ou seuil calculé `stock_min_auto` |
| `unitCost` | `article_site.pmpa`, à défaut `stk_art.pmpa` | Valorisation retenue (`dossier_param.type_valorisation_pmpa`) |
| `openingDate`, `openingQuantity` | `stk_art.dateinit`, `stk_art.qteinit` | — |

Journal des mouvements : `stk_mvt` (294 282 lignes : `sens`, `qte`, `datemvt`, `idsite`, `ref_c`, `annule`) et `stk_mvt_cl` (1 159 359 lignes, historique étendu). Avec lui la suite peut reconstituer un stock à une date passée, ce qu'elle ne fait aujourd'hui que sur le jeu synthétique. `Stk_PMP_Periode` donne le PMP clôturé par période.

### Paiements clients — `collections`

Entêtes `encentrecenc` (407 310 : `datedoc`, `montant`, `tierspaie`, `etat`, `typeenc`), lignes `encdetrecenc` (486 380 : `naturedoc`, `montant`, `dateech`, `etat`, `Devise`). Agence par `iddocserie` → `doc_serie.site`. Encaissement ou décaissement : `doc_serie.usage` (`ENC` / `DEP` d'après la page des familles). Les impayés sont dans `encimpann` (41 501) : un chèque ou un effet revenu impayé ne doit pas rester compté comme encaissé. À confirmer : valeurs de `etat`, traitement des effets non échus.

### Achats — `supplierDocuments`

Commandes fournisseurs : `doc_entete` dont la série a `famille = 'CDE'` et `usage = 'ACH'`. Factures fournisseurs : `doc_ent_facture` en usage `ACH`. Le chaînage passe par les colonnes d'origine (`famdocorg`, `iddocserieorg`, `prefixeorg`, `documentorg`) des lignes.

IAINEG contient aussi les **bons de réception** (`doc_ent_blbr` / `doc_ligne_blbr`, familles `BR` et `BRS` en achat, avec `datedoc`) et la date souhaitée sur la ligne de commande (`doc_ligne.livdate`). Ces deux informations manquent au jeu synthétique ; elles permettraient de mesurer un vrai délai de réception et un taux de service fournisseur, aujourd'hui affichés « N/D ». À confirmer : `livdate` est-elle une date promise par le fournisseur ou une date souhaitée.

### Trésorerie — piste à vérifier

La suite n'affiche aucun solde bancaire : le jeu actuel n'en contient pas. Dans le dictionnaire, `encreleve` (18 794 lignes) décrit des relevés sans montant, donc pas de lignes de relevé exploitables. Deux tables pourraient donner un solde par compte : `nosbanques` (43 comptes, colonne `cptecompta` = compte comptable de la banque) et `balancecpte` (82 711 lignes : `compte`, `date_mvt`, `mt_debitouv`, `mt_creditouv`, `mt_debit`, `mt_credit`). Solde proposé : ouverture + débits − crédits du compte de la banque à la date voulue. À confirmer : la balance est-elle tenue à jour dans cette base (le dossier a un paramètre `intdirectcg` d'intégration comptable), et à quel rythme.

### Production — non alimentée aujourd'hui

`Doc_Ent_Prod_Of` (2 274 ordres), `Doc_lignedet_Prod_of` (34 543 lignes de matières), `Doc_ligneens_Prod_of` (2 591 produits finis), `Doc_Ent_Prod_Prog` (2 278 programmes), `tab_besoinmat`. Le dictionnaire ne montre ni gamme ni capacité d'atelier : un suivi des ordres et des consommations est possible, pas une planification à capacité finie.

### Droits d'accès

`DepotUtilisateur` (`idsite`, `codeut`, `acces`) relie les utilisateurs aux dépôts ; `AutProfile` et `AutPro_AutFonc` portent les profils. Ils peuvent alimenter le périmètre d'agences que la suite reçoit aujourd'hui du fournisseur d'identité. La suite ne lit jamais `utilisateur.mot_de_passe` ni `Users.PasswordHash`.

## Données à ne jamais extraire

| Table | Colonnes | Raison |
| --- | --- | --- |
| `client` | `matr_fiscale`, `ncin`, `tel1`…`tel6`, `fax*`, `mail`, `Email_Envoi`, `regcommerce` | Identifiants fiscaux et personnels |
| `contacts`, `contacttiers`, `adresses` | toutes | Personnes physiques, adresses |
| `cli_dombq`, `encclientrib`, `nosbanques` | toutes | Coordonnées bancaires |
| `utilisateur`, `Users` | `mot_de_passe`, `MpOutils`, `PasswordHash`, `PasswordSalt` | Secrets d'authentification |
| `encdetrecenc` | `rib`, `riborg`, `tireur`, `numdoc` | Références de moyens de paiement |

Le nom du client (`client.nom`) est nécessaire à l'affichage interne ; il est pseudonymisé pour toute démonstration ou tout jeu de test.

## Mode d'accès recommandé

1. Un compte SQL Server en lecture seule, limité par `GRANT SELECT` aux vues du schéma `ai_read` ; aucun droit sur `dbo`.
2. Des vues qui ne projettent que les colonnes listées ici. Les 148 déclencheurs et 79 procédures de l'ERP ne sont jamais appelés.
3. Une extraction planifiée vers le snapshot PostgreSQL versionné déjà utilisé par la suite (`npm run analytics:seed`), et non des requêtes en direct depuis les écrans : `doc_ligne_blbr` pèse 4,5 Go et sert la production.
4. Aucune écriture. L'écriture dans l'ERP reste désactivée dans la suite ; elle demanderait de passer par les procédures de l'éditeur (`pro_insert_doc_ent_blbr` a 89 paramètres), pas par des `INSERT`.

## Questions à poser avant la première extraction

1. Valeurs et sens de `doc_ent_blbr.etat`, `doc_ligne_blbr.etat`, `doc_ent_facture.etatcompt`, `etatstat` : quel code désigne un document validé, annulé, en brouillard ?
2. `doc_ligne_blbr.mtht` est-il net de remise ? Les lignes `gratuit = 'O'` ont-elles un montant nul ?
3. Quel coût l'entreprise retient-elle pour la marge : `prixrevient`, `prixrevientc` ou `pmpa` ?
4. Sur un avoir, les montants sont-ils stockés positifs (signe porté par la famille) ou négatifs ?
5. `encrecouvrement.sens` : quelles valeurs, et quelles `origine` / `nature` correspondent à une facture client ?
6. Formule officielle du stock disponible dans `stk_art`, et rôle des réservations.
7. Quels `site_param.id_site` sont des agences commerciales, lesquels sont des dépôts ou des sites techniques ?
8. `doc_ligne.livdate` sur une commande fournisseur : date promise ou date souhaitée ?
9. Le schéma `dbo` contient-il des données de plusieurs sociétés, ou un dossier par base (`dossier_param` n'a qu'une ligne) ?
10. Fenêtre d'historique fiable : depuis quelle date les données sont-elles complètes dans cette base ?

## Étapes de validation

1. Restaurer la sauvegarde sur une instance isolée (SQL Server Developer : la base fait 17,3 Go, au-delà de la limite de l'édition Express).
2. Répondre aux dix questions ci-dessus sur cette copie, puis corriger le projet de vues.
3. Rapprocher par mois et par site : total `Sale.revenue` contre `statistique.ca_vte − ca_ret` ; total des créances contre `View_TiersSolde` ; stock contre `view_stk_art_detaille`.
4. Faire valider les écarts résiduels et les définitions par un responsable financier de l'entreprise.
5. Charger le snapshot PostgreSQL, puis rejouer les tests de réconciliation BI de la suite sur ces chiffres.
