# Standards d'ingénierie

- TypeScript en mode strict, aucun "any" non justifié. Validation des données externes (zod ou équivalent) aux frontières (API, formulaires, webhooks, variables d'environnement).
- Architecture : logique métier pure et testable séparée de l'UI et de l'accès aux données. Composants petits, nommés clairement.
- Erreurs : jamais avalées silencieusement ; messages utilisateur clairs ; erreurs techniques journalisées sans données personnelles.
- Tests : unitaires (Vitest) pour la logique, e2e (Playwright) pour les parcours critiques (inscription, action principale, paiement en mode test, suppression de compte). Tests déterministes.
- Contrat du dépôt : "npm run check" = lint + typecheck + tests unitaires + build, doit passer à la fin de chaque étape.
- Performance : objectif Lighthouse ≥ 90 sur toutes les catégories pour les pages publiques ; images optimisées ; code splitting ; pas de dépendance lourde pour un besoin trivial.
- Dépendances : versions récentes et maintenues ; vérifie la documentation à jour en ligne plutôt que ta mémoire quand une API a pu changer.
- Git : commits petits et explicites (l'orchestrateur committe aussi à chaque étape). Jamais de push.
- Configuration : toutes les valeurs sensibles dans .env (ignoré), un .env.example documenté.
