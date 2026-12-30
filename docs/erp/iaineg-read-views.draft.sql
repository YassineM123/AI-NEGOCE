/*
  PROJET — JAMAIS EXÉCUTÉ.

  Vues de lecture proposées pour alimenter la suite depuis la base IAINEG (SQL Server 2019).
  Écrites à partir du dictionnaire de données uniquement : la base n'était pas accessible.
  Les noms de tables et de colonnes viennent du dictionnaire ; le sens des codes n'est pas
  connu. Chaque « À CONFIRMER n » renvoie à la question n de IAINEG_READ_MODEL.md.

  Avant toute exécution :
    - travailler sur une copie restaurée, jamais sur la production ;
    - répondre aux questions, puis ajouter les filtres d'état qui manquent ici volontairement ;
    - rapprocher les totaux avec dbo.statistique, dbo.View_TiersSolde et dbo.view_stk_art_detaille.

  Ces vues ne projettent aucune colonne d'identité fiscale, de contact, de RIB ou de mot de passe.
  Elles ne font que lire : aucun déclencheur ni procédure de l'ERP n'est appelé.
*/

CREATE SCHEMA ai_read;
GO

/* Ventes : une ligne par ligne de bon de livraison rattaché à une facture de vente. */
CREATE VIEW ai_read.v_sales_lines AS
SELECT
    CONCAT(l.iddocserie, '|', l.prefixe, '|', CAST(l.document AS varchar(12)), '|', CAST(l.lignenum AS varchar(12))) AS line_id,
    CONCAT(f.iddocserie, '|', f.prefixe, '|', CAST(f.numero AS varchar(12)))                                        AS invoice_id,
    CAST(f.datefacture AS date) AS invoice_date,
    l.sitecode                  AS site_id,
    s.nom                       AS site_name,
    f.clicode                   AS customer_id,
    l.ref_c                     AS product_id,
    a.intitule                  AS product_label,
    a.IdFamille                 AS family_id,
    fam.intitule                AS family_label,
    b.represent                 AS representative_id,
    l.qte                       AS quantity,
    l.mtht                      AS amount_ht,        -- À CONFIRMER 2 : net de remise ?
    l.gratuit                   AS free_line_flag,   -- À CONFIRMER 2
    l.prixrevient               AS unit_cost_price,  -- À CONFIRMER 3 : base de coût retenue
    l.pmpa                      AS unit_weighted_average_cost,
    ser.famille                 AS document_family,  -- À CONFIRMER 4 : signe des avoirs (AVF, AVR, AVN)
    b.etat                      AS delivery_state,   -- À CONFIRMER 1
    f.etatcompt                 AS accounting_state, -- À CONFIRMER 1
    f.etatstat                  AS statistics_state, -- À CONFIRMER 1
    f.Simulation                AS simulation_flag,  -- À CONFIRMER 1 : à exclure
    f.NatDevise                 AS currency_code
FROM dbo.doc_ligne_blbr AS l
JOIN dbo.doc_ent_blbr AS b
    ON b.iddocserie = l.iddocserie AND b.prefixe = l.prefixe AND b.document = l.document
JOIN dbo.doc_ent_facture AS f
    ON f.iddocserie = b.iddocseriefact AND f.prefixe = b.prefixefact AND f.numero = b.numerofact
JOIN dbo.doc_serie AS ser
    ON ser.identifiant = f.iddocserie
LEFT JOIN dbo.ARTICLE AS a        ON a.REF_C = l.ref_c
LEFT JOIN dbo.art_famille AS fam  ON fam.identifant = a.IdFamille
LEFT JOIN dbo.site_param AS s     ON s.id_site = l.sitecode
WHERE ser.usage = 'VTE';
GO

/* Créances : une ligne par échéance, solde ouvert = montant − montant déjà lettré. */
CREATE VIEW ai_read.v_receivables AS
SELECT
    CONCAT(r.iddocseriedet, '|', r.prefixe, '|', CAST(r.documentdet AS varchar(12)), '|', CAST(r.lignedet AS varchar(12))) AS receivable_id,
    r.codeclient                AS customer_id,
    ser.site                    AS site_id,
    CAST(r.datedoc AS date)     AS document_date,
    CAST(r.daterec AS date)     AS recorded_date,
    CAST(r.Echeance AS date)    AS due_date,
    r.montant                   AS amount,
    r.mtutilise                 AS amount_matched,
    r.montant - ISNULL(r.mtutilise, 0) AS outstanding,
    r.sens                      AS direction,        -- À CONFIRMER 5
    r.origine                   AS origin_code,      -- À CONFIRMER 5
    r.nature                    AS nature_code,      -- À CONFIRMER 5
    r.etat                      AS state,            -- À CONFIRMER 1
    r.clotpert                  AS written_off_flag,
    r.garantie                  AS guarantee_flag,
    r.EtatDocAnn                AS cancelled_document_state,
    r.Devise                    AS currency_code
FROM dbo.encrecouvrement AS r
LEFT JOIN dbo.doc_serie AS ser ON ser.identifiant = r.iddocseriedet;
GO

/* Stock : position par article et dépôt, tous lots confondus. */
CREATE VIEW ai_read.v_stock_positions AS
SELECT
    k.ref_c                     AS product_id,
    a.intitule                  AS product_label,
    k.idsite                    AS site_id,
    SUM(ISNULL(k.qteinit, 0) + ISNULL(k.qtee, 0) - ISNULL(k.qtes, 0)) AS quantity_on_hand, -- À CONFIRMER 6
    SUM(ISNULL(k.qte_reserve_s, 0))  AS quantity_reserved_sales,                          -- À CONFIRMER 6
    MIN(k.dateinit)             AS opening_date,
    SUM(ISNULL(k.qteinit, 0))   AS opening_quantity,
    MAX(st.stkminimal)          AS reorder_point,
    MAX(st.stock_min_auto)      AS reorder_point_computed,
    MAX(st.pmpa)                AS unit_weighted_average_cost
FROM dbo.stk_art AS k
LEFT JOIN dbo.ARTICLE AS a       ON a.REF_C = k.ref_c
LEFT JOIN dbo.article_site AS st ON st.site = k.idsite AND st.ref_c = k.ref_c
GROUP BY k.ref_c, a.intitule, k.idsite;
GO

/* Paiements : entêtes des pièces d'encaissement et de décaissement. */
CREATE VIEW ai_read.v_payment_documents AS
SELECT
    CONCAT(e.iddocserie, '|', e.prefixe, '|', CAST(e.document AS varchar(12))) AS payment_id,
    CAST(e.datedoc AS date)     AS payment_date,
    ser.site                    AS site_id,
    ser.usage                   AS treasury_usage,   -- ENC = encaissement, DEP = décaissement (à vérifier)
    e.tierspaie                 AS payer_id,
    e.montant                   AS amount,
    e.typeenc                   AS payment_type,
    e.etat                      AS state,            -- À CONFIRMER 1
    e.Devise                    AS currency_code
FROM dbo.encentrecenc AS e
JOIN dbo.doc_serie AS ser ON ser.identifiant = e.iddocserie;
GO

/* Achats : commandes, réceptions et factures fournisseurs, sans chaînage imposé.
   Le lien commande → réception → facture passe par les colonnes d'origine des lignes
   (famdocorg, iddocserieorg, prefixeorg, documentorg) et sera ajouté après validation. */
CREATE VIEW ai_read.v_purchase_orders AS
SELECT
    CONCAT(o.iddocserie, '|', o.prefixe, '|', CAST(o.document AS varchar(12))) AS order_id,
    CAST(o.datedoc AS date)     AS order_date,
    CAST(o.livdate AS date)     AS requested_date,   -- À CONFIRMER 8 : promise ou souhaitée
    ser.site                    AS site_id,
    o.clicode                   AS supplier_id,
    o.mtht                      AS amount_ht,
    o.etat                      AS state             -- À CONFIRMER 1
FROM dbo.doc_entete AS o
JOIN dbo.doc_serie AS ser ON ser.identifiant = o.iddocserie
WHERE ser.usage = 'ACH' AND ser.famille = 'CDE';
GO

CREATE VIEW ai_read.v_purchase_receipts AS
SELECT
    CONCAT(b.iddocserie, '|', b.prefixe, '|', CAST(b.document AS varchar(12))) AS receipt_id,
    CAST(b.datedoc AS date)     AS receipt_date,
    ser.site                    AS site_id,
    ser.famille                 AS document_family,
    b.clicode                   AS supplier_id,
    b.mtht                      AS amount_ht,
    b.etat                      AS state             -- À CONFIRMER 1
FROM dbo.doc_ent_blbr AS b
JOIN dbo.doc_serie AS ser ON ser.identifiant = b.iddocserie
WHERE ser.usage = 'ACH' AND ser.famille IN ('BR', 'BRS');
GO

CREATE VIEW ai_read.v_purchase_invoices AS
SELECT
    CONCAT(f.iddocserie, '|', f.prefixe, '|', CAST(f.numero AS varchar(12))) AS invoice_id,
    CAST(f.datefacture AS date) AS invoice_date,
    ser.site                    AS site_id,
    f.clicode                   AS supplier_id,
    f.mtht                      AS amount_ht,
    f.etatcompt                 AS accounting_state, -- À CONFIRMER 1
    f.NatDevise                 AS currency_code
FROM dbo.doc_ent_facture AS f
JOIN dbo.doc_serie AS ser ON ser.identifiant = f.iddocserie
WHERE ser.usage = 'ACH';
GO

/* Référentiels sans donnée personnelle. Le nom du tiers sert à l'affichage interne
   et doit être pseudonymisé pour toute démonstration. */
CREATE VIEW ai_read.v_sites AS
SELECT id_site AS site_id, nom AS site_name, type AS site_type, actif AS active_flag, vente AS sales_flag, stock AS stock_flag
FROM dbo.site_param;
GO

CREATE VIEW ai_read.v_third_parties AS
SELECT code AS third_party_id, nom AS display_name, idcategorie AS category_id, idsecteur AS sector_id, type AS third_party_type, etat AS state
FROM dbo.client;
GO

CREATE VIEW ai_read.v_representatives AS
SELECT identifiant AS representative_id, nom AS last_name, prenom AS first_name, etat AS state
FROM dbo.representant;
GO

/* Contrôle de rapprochement : agrégat ventes de l'ERP, par mois et par site. */
CREATE VIEW ai_read.v_sales_control_monthly AS
SELECT
    site                        AS site_id,
    DATEFROMPARTS(YEAR(date_mvt), MONTH(date_mvt), 1) AS month_start,
    usage                       AS usage_code,
    SUM(ISNULL(ca_vte, 0))      AS sales_amount,
    SUM(ISNULL(ca_ret, 0))      AS returns_amount,
    SUM(ISNULL(prix_revient, 0)) AS cost_amount
FROM dbo.statistique
GROUP BY site, DATEFROMPARTS(YEAR(date_mvt), MONTH(date_mvt), 1), usage;
GO

/* Compte de lecture : droits limités au schéma ai_read, rien sur dbo.
   CREATE LOGIN ai_negoce_reader WITH PASSWORD = '<généré, conservé dans le gestionnaire de secrets>';
   CREATE USER ai_negoce_reader FOR LOGIN ai_negoce_reader;
   GRANT SELECT ON SCHEMA::ai_read TO ai_negoce_reader;
   DENY SELECT, INSERT, UPDATE, DELETE, EXECUTE ON SCHEMA::dbo TO ai_negoce_reader;
*/
