/**
 * DS-08 — single, versioned policy object for the Data Science and decision
 * modules. Every constant below is an analyst default that NO business owner
 * has validated: it is exposed next to the results it produces so that a
 * reader can trace a threshold to its definition. Changing a value requires a
 * new `version`, otherwise two results are no longer comparable.
 *
 * Runtime imports of this file use the `.ts` extension on purpose: the module
 * is also loaded by `node --experimental-strip-types` (npm run ds:decision:test).
 */
export const DS_POLICY_VERSION = "ds-policy-2026-12-30.1" as const

export const DS_POLICY = Object.freeze({
  version: DS_POLICY_VERSION,
  /** Aucun paramètre de cet objet n'est validé par le métier. */
  validation: "parametres_non_valides_par_le_metier" as const,

  forecast: Object.freeze({
    /** Paramètre non validé par le métier : longueur minimale d'apprentissage avant la première origine. */
    minTrainMonths: 6,
    /** Paramètre non validé par le métier : origines glissantes minimales pour afficher une référence naïve. */
    minOriginsForReference: 4,
    /** Paramètre non validé par le métier : origines glissantes minimales pour admettre un modèle (cible de l'audit DS-01). */
    minOriginsForAdmission: 8,
    /** Paramètre non validé par le métier : plafond d'origines glissantes (un an d'évaluation mensuelle). */
    maxOrigins: 12,
    /** Paramètre non validé par le métier : gain relatif minimal (WAPE) sur la meilleure référence naïve, fenêtre de test. */
    minRelativeGain: 0.10,
    /** Paramètre non validé par le métier : le candidat doit aussi devancer la référence sur la fenêtre de sélection. */
    requireSelectionWindowGain: true,
    /** Paramètre non validé par le métier : historique minimal pour tout candidat ou référence saisonnier. */
    seasonalMinMonths: 24,
    /** Paramètre non validé par le métier : seuil unilatéral (z de Fisher) de l'autocorrélation d'ordre 12 après retrait de la tendance. */
    seasonalityZ: 2.326,
    /** Paramètre non validé par le métier : plafond absolu d'erreur au-delà duquel aucune prévision CA / encaissements n'est affichée. */
    maxWapeRevenue: 0.35,
    /** Paramètre non validé par le métier : plafond absolu d'erreur pour la demande par article. */
    maxWapeSkuDemand: 0.45,
    /** Paramètre non validé par le métier : plafond absolu du biais relatif. */
    maxAbsBias: 0.30,
    /** Paramètre non validé par le métier : pente mensuelle bornée à ± cette part de la moyenne. */
    trendSlopeCapShareOfMean: 0.25,
    /** Paramètre non validé par le métier : erreurs observées minimales par horizon pour publier une bande. */
    bandMinErrors: 6,
    /**
     * Paramètre non validé par le métier : quantiles empiriques des erreurs formant la bande.
     * Avec 6 à 12 erreurs par horizon, la couverture mesurée sur le banc d'essai est d'environ
     * 75 à 85 % (voir forecast-bench.test.ts) : la bande est descriptive, pas un intervalle calibré.
     */
    bandLowerQuantile: 0.05,
    bandUpperQuantile: 0.95,
    /** Paramètre non validé par le métier : part minimale de mois observés dans l'historique mensuel. */
    minObservedShare: 0.8,
    /** Paramètre non validé par le métier : historique mensuel maximal retenu. */
    maxHistoryMonths: 60,
    /** Paramètre non validé par le métier : mois de demande positive requis pour une série article × agence. */
    skuMinPositiveMonths: 8,
  }),

  customers: Object.freeze({
    /** Paramètre non validé par le métier : fenêtre fixe (jours) ancrée sur la date d'arrêté pour RFM, inactivité et affinité. */
    windowDays: 365,
    /** Paramètre non validé par le métier : récence (jours) à partir de laquelle un client est « à surveiller ». */
    watchRecencyDays: 30,
    /** Paramètre non validé par le métier : récence (jours) à partir de laquelle un client est « inactif ». */
    inactiveRecencyDays: 90,
    /** Paramètre non validé par le métier : quantile de CA net par agence définissant la « valeur haute ». */
    highValueQuantile: 0.75,
    /** Paramètre non validé par le métier : factures distinctes minimales d'un client « fidèle ». */
    loyalMinInvoices: 2,
  }),

  stock: Object.freeze({
    /** Paramètre non validé par le métier : fenêtre (jours) du taux de ventes observé. */
    salesRateWindowDays: 90,
    /**
     * Paramètre non validé par le métier : jours de ventes observées conservés chez le donneur
     * avant de qualifier un surplus transférable. Ce n'est ni un stock de sécurité calculé ni
     * une règle de l'ERP : c'est une réserve arbitraire, nommée pour être contestable.
     */
    donorReserveDays: 30,
  }),

  affinity: Object.freeze({
    /** Paramètre non validé par le métier : paniers minimaux par agence pour tester une association. */
    minBaskets: 20,
    /** Paramètre non validé par le métier : co-occurrences minimales (support absolu). */
    minCooccurrences: 5,
    /** Paramètre non validé par le métier : support relatif minimal (co-occurrences / paniers de l'agence). */
    minSupport: 0.005,
    /** Paramètre non validé par le métier : lift minimal strictement supérieur à l'indépendance. */
    minLift: 1,
    /** Paramètre non validé par le métier : taux de fausses découvertes toléré (Benjamini–Hochberg), par agence. */
    falseDiscoveryRate: 0.05,
    /** Paramètre non validé par le métier : taille maximale d'un panier analysé. */
    maxBasketItems: 50,
  }),

  profitability: Object.freeze({
    /** Paramètre non validé par le métier : hausse de prix de la sensibilité arithmétique à volume et coût constants. */
    priceSensitivityShare: 0.03,
  }),

  /** Paramètre non validé par le métier : taille maximale des listes renvoyées ; les compteurs portent sur l'ensemble. */
  listLimit: 100,
})

export type DsPolicy = typeof DS_POLICY
