# Standards de mise en ligne

- Toujours une prévisualisation avant la production. La production n'est lancée que par l'orchestrateur après validation humaine.
- Les CLI sont utilisées via npx pour éviter les installations globales : npx netlify-cli, npx supabase, npx eas-cli.
- Aucune commande interactive : si une connexion est requise, écris status "needs_user" dans deploy.json avec la commande exacte que le propriétaire doit lancer une fois.
- Aucune ressource payante créée sans accord.
- netlify.toml : commande de build, dossier publié, redirections, en-têtes de sécurité, cache des assets.
