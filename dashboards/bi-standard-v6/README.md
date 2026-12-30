# AI-NÉGOCE — Data Analyse / BI Standard V6 (React)

Conversion du fichier fourni `AI_NEGOCE_BI_Standard_V6.html` vers des composants React 19. Le nom V6 reprend celui du fichier source (dont le titre HTML historique mentionnait V4). Les agrégats et formules du prototype ont été repris, sans iframe, injection HTML ou rendu de l'ancien script DOM.

## Démarrage

Node.js 22 recommandé. Depuis ce dossier :

```bash
npm install
npm run dev
```

Ouvrir l'adresse locale affichée par Vite. Pour une distribution statique, `npm run build` crée `dist/`.

## Fichiers

- `src/App.jsx` : composants React, navigation, recherche, formulaires A/B, KPI, graphiques SVG interactifs, explorateur, tableaux, détails, import/export.
- `src/model.js` : modèle des données et calculs des 65 KPI, fonctions de regroupement, validation et rapprochement CSV d'origine.
- `src/styles.css` : styles du prototype V6 et adaptations React.
- `src/main.jsx` : point d'entrée React.
- `tests/model.test.js` : tests des calculs et du parseur.

14 pages : synthèse, ventes, clients, articles, marges, commandes/devis, recouvrement, encaissements, achats, fournisseurs, stocks, qualité, couverture, catalogue.

L'import local exige les six CSV d'origine correspondant aux agrégats fournis. Les données importées restent dans la mémoire du navigateur. L'export CSV respecte les filtres des tableaux. Le bouton PDF utilise l'impression navigateur. Le bouton Actualiser recalcule les données présentes ; il ne contacte aucun serveur. Les comparaisons sont enregistrées dans le navigateur uniquement sur demande. Les données d'achat et de fournisseurs (8 commandes et 4 fournisseurs) restent entièrement synthétiques. Les données manquantes sont affichées N/D. Aucun calcul ne doit être présenté comme homologué par LAI.

## Intégration au dépôt AI-NEGOCE

Branche cible : `feature/ai-negoce-complete-demo`.

Ce code est une version React **autonome** du prototype, pas un remplacement directement compatible avec le BI connecté. Tu peux ajouter ce dossier en tant que `dashboards/bi-standard-v6/` pour le tester indépendamment et reprendre les composants/Styles dans `dashboards/bi-360/src/`.

Ne remplace pas brutalement `dashboards/bi-360/src/App.tsx` dans l'application connectée : elle utilise un bridge de session commun, les permissions par tenant/agence et les snapshots API. L'intégration finale nécessite de brancher les composants V6 à ce contrat, de désactiver les agrégats embarqués et les imports locaux sur la route BI gouvernée, et de tester les interactions des trois plateformes. Aucun changement GitHub n'est réalisé avec cette livraison.

## Contrôles réalisés

- `npm test` : 7/7 tests réussis (14 pages, 65 KPI, CA A/B, totaux par devise, calculs et dimensions de tous les modules, achats/OTIF, N/D, validation CSV).
- Syntaxe JSX vérifiée avec TypeScript transpileModule, sans diagnostic syntaxique.
- Le build Vite complet et la recette navigateur n'ont pas été exécutés dans l'environnement de livraison (dépendances React/Vite non installées). Les six fichiers CSV d'origine ne sont pas fournis, donc l'import complet n'a pas fait l'objet d'un test positif bout en bout.
