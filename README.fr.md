# SaaS Factory

Une chaîne d'agents Claude Code qui part de zéro (recherche de besoins réels) et va jusqu'à la mise en ligne d'une SaaS : site web, app mobile ou logiciel desktop selon ce qui sert le mieux le produit.

Tu interviens **deux fois** :
1. **Choisir l'idée** parmi un classement très court (du plus prometteur au moins prometteur).
2. **Valider** la prévisualisation. La production n'est publiée qu'après ton clic.

Tout le reste tourne seul, avec un bouton **Pause** et une reprise automatique autour de tes limites d'usage Claude.

---

## Installation (une seule fois, environ 10 minutes)

Dans le terminal de VS Code, ouvert sur ce dossier :

```bash
npm run doctor
```

Puis, selon ce que le diagnostic signale :

1. **CLI Claude Code dans le terminal.** L'extension VS Code n'installe pas forcément la commande `claude` dans le terminal. Si `doctor` affiche ❌, installe-la (https://code.claude.com/docs/en/setup) et lance `claude` une fois pour te connecter avec ton compte Pro.
2. **Connexions aux services**, à faire une seule fois :
   ```bash
   npx netlify-cli login
   npx supabase login
   npx eas-cli login      # seulement pour les apps mobiles (compte Expo gratuit)
   ```
3. **Clés de test Stripe** : copie `secrets.env.example` en `secrets.env` et remplis-le. Utilise des clés de TEST uniquement.
4. **Tes infos légales** (nom, SIRET, email, adresse) : dans le tableau de bord → Réglages, ou dans `factory.config.json`.
5. Optionnel : `npm run doctor -- --live` fait un vrai petit appel à Claude pour vérifier que tout fonctionne. Cela consomme un peu de quota.

## Utilisation

- **Double-clique `Lancer SaaS Factory.command`** dans le Finder. Tu peux aussi lancer `npm start` dans VS Code. Le tableau de bord s'ouvre sur http://localhost:4747.
- Clique sur **Créer une SaaS**. Tu peux donner un thème ou une contrainte, mais ce n'est pas obligatoire.
- Tu reçois une notification macOS quand les idées sont prêtes, quand une limite est atteinte, quand il faut une action de ta part, et quand la prévisualisation est en ligne.
- Le travail continue même si tu fermes le tableau de bord ou VS Code.
- **Capot fermé** : le Mac dort et le travail se fige, puis repart tout seul à l'ouverture. Rien à faire.
- **Mac éteint ou redémarré** : le processus meurt. Le tableau de bord affiche « Arrêtée » et un bouton **Reprendre**, qui repart dans la même session Claude.
- Le tableau de bord montre l'activité en direct, le plan complet, le dossier du projet, les documents produits et ton quota réel (lu toutes les 2 minutes avec `claude -p /usage`, sans consommer de quota).

| Bouton | Effet |
|---|---|
| Pause en fin d'étape | Laisse finir l'étape en cours, ce qui peut prendre des heures. Un bandeau le signale et permet d'annuler. |
| Arrêter maintenant | Coupe tout de suite. L'étape reprendra dans la même session Claude, là où elle en était. |
| Reprendre | Relance là où ça s'était arrêté. |
| Réessayer / Passer l'étape | Quand une étape échoue 3 fois de suite. |

Il existe aussi des commandes en ligne (`npm run factory -- status`, `pause --now`, `resume`, `choose 0`, `approve`…) et des tâches VS Code (Cmd+Shift+P → « Run Task » → « SaaS Factory »).

## Comment ça marche

```
Idéation         chercheur de marché → idéateur → avocat du diable → analyste business → jury
                 → TON CHOIX
Cadrage          product manager (PRD) → architecte (stack, plan en jalons) → designer UX/UI → socle technique
Développement    pour chaque jalon : développeur → relecteur indépendant → corrections
Qualité          QA (tests e2e, captures, accessibilité) → finitions visuelles → sécurité → pages légales → kit de lancement
Mise en ligne    DevOps (prévisualisation) → TA VALIDATION (ou demande de modifs) → publication
```

- Chaque étape est un appel à `claude -p` avec un rôle (`factory/agents/`) et des standards de qualité (`factory/standards/`). Tes skills et ta configuration Claude Code habituelles restent chargées.
- **Vérification indépendante** : après chaque étape, l'orchestrateur vérifie lui-même que les fichiers attendus existent et que `npm run check` (lint, typage, tests, build) passe. Sinon il renvoie l'erreur à l'agent, jusqu'à 3 essais.
- **Commit git après chaque étape** dans `runs/<id>/workspace/`. C'est le code source de ta SaaS.
- **Limites d'usage** : Claude Code émet des événements de limite (fenêtre de 5 h et semaine) pendant le travail. L'usine les enregistre. Quand une limite est atteinte ou qu'un seuil est dépassé (Réglages), elle se met en attente puis repart toute seule à la réinitialisation.

## Ce qu'il faut savoir (limites honnêtes)

- **Quota Pro** : une SaaS complète demande beaucoup d'appels. Avec les restes de quota d'un abonnement Pro, compte plutôt plusieurs jours à plusieurs semaines qu'une soirée. C'est une estimation : je n'ai pas de mesure réelle.
- **Facturation du mode automatisé** : aujourd'hui, `claude -p` consomme les limites de ton abonnement (page d'aide Anthropic, mise à jour du 7 octobre 2026). Anthropic a déjà annoncé puis suspendu un changement sur ce point : vérifie de temps en temps.
- **Permissions** : par défaut, les agents tournent en `bypassPermissions`, sans demander d'autorisation, sinon rien ne pourrait tourner sans toi. Des règles interdisent `git push`, le déploiement en production, les suppressions de projets distants et `sudo`. Ces règles ne bloquent que les commandes écrites exactement ainsi : c'est un filet de sécurité, pas une garantie. Les agents travaillent dans `runs/<id>/workspace/`. L'option `auto` existe dans les Réglages si ton plan la propose.
- **Le « coût API estimé »** affiché est l'équivalent au tarif API, calculé par Claude Code. Il n'est pas facturé sur ton abonnement.
- **Supabase gratuit** : 2 projets actifs maximum par organisation, et un projet est mis en pause après 7 jours sans activité. Les agents préfèrent une architecture sans backend quand c'est possible.
- **Stores** : la publication sur l'App Store et Google Play passe par une revue humaine d'Apple et de Google, qui peuvent refuser l'app. La première configuration des fiches et des certificats peut te demander quelques clics.
- **Paiements réels** : l'usine travaille en mode test Stripe. Passer en mode réel (activation du compte, clés live) reste à faire par toi.
- **Pages légales** : ce sont des brouillons générés automatiquement, à faire vérifier par un professionnel. Les points à compléter sont listés dans `docs/legal-todo.md`.
- **Idées** : le classement repose sur des recherches web et des estimations argumentées, pas sur des données de marché. Ton jugement reste décisif.

## Personnaliser

- `factory.config.json` : seuils de quota, modèle par rôle (`"opus"` pour les rôles critiques si ton quota le permet), nombre d'essais, infos légales.
- `factory/agents/*.md` : le « métier » de chaque agent.
- `factory/standards/*.md` : règles UX/UI, ingénierie, sécurité, choix de stack.
- `npm test` : test complet de l'orchestrateur avec une fausse CLI Claude (aucun quota consommé).
