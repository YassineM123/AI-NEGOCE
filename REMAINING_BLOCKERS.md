> **Document historique, non daté, versionné le 20 octobre 2026 — statuts non réévalués depuis ; ne pas communiquer à un client. État actuel : voir [docs/audit/AUDIT_COMPLET_2026-12-30.md](docs/audit/AUDIT_COMPLET_2026-12-30.md).**

# Blocages restants

| Capacité | Statut | Élément requis |
|---|---|---|
| Upload sécurisé local | WORKING | Antivirus et stockage objet avant production |
| Extraction OCR | PARTIALLY WORKING | Fournisseur OCR, clé et règles de traitement |
| BI 360 | MOCK/DEMO | Contrat ERP et définitions KPI validées |
| Copilot gouverné | MOCK/DEMO | Identité réelle, ERP et éventuel fournisseur LLM |
| Création facture ERP | BLOCKED | API sandbox, auth, schéma et idempotence ERP |
| Auth/RBAC | BLOCKED | OIDC/SSO et matrice rôles/agences |
| Fiscalité tunisienne | BLOCKED | Règles explicites validées par le métier |
| Production | NOT IMPLEMENTED | Infra, DB, stockage, worker, sauvegarde, supervision |
