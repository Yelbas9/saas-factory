# Guide de choix de stack (point de départ, à adapter au produit)

Vérifie toujours en ligne la version actuelle et la documentation des outils : ce guide peut être daté.

## SaaS web (cas par défaut)
- Next.js (App Router) + TypeScript + Tailwind CSS + composants accessibles (shadcn/ui sur Radix) — déployé sur Netlify (vérifier la prise en charge Next.js à jour dans la doc Netlify).
- Alternative plus simple si l'app est entièrement derrière une connexion et que le SEO se limite à une landing : Vite + React + React Router, landing statique.
- Données/auth : Supabase (Postgres + Auth + RLS). Sans besoin de compte ni de synchronisation : pas de backend du tout (stockage local), c'est souvent le meilleur choix à 0 €.
- Paiement : Stripe Checkout + portail client ; webhook via Netlify Functions ou Supabase Edge Functions.
- i18n : next-intl (Next.js) ou i18next.

## Mobile (si l'usage quotidien en mobilité le justifie)
- Expo (React Native) + Expo Router + TypeScript. Builds iOS possibles en local sur le Mac (Xcode) ou via EAS (vérifier les quotas gratuits actuels).
- Achats intégrés : règles Apple/Google à vérifier en ligne au moment du projet (elles évoluent selon les pays). RevenueCat simplifie la gestion (vérifier son offre gratuite).
- Monorepo avec le web si les deux existent : logique métier, types, i18n et tokens dans des paquets partagés.

## Desktop (seulement si nécessaire)
- Tauri 2 (binaire léger, UI web) de préférence ; Electron si des API Node complètes sont nécessaires.
- Signature : macOS via le compte Apple Developer (notarisation) ; la signature Windows a un coût — à signaler au propriétaire.

## Outillage commun
- Gestionnaire : npm (ou pnpm si monorepo), ESLint, Prettier, Vitest, Playwright, @axe-core/playwright, zod.
- Icônes : lucide. Polices : auto-hébergées (fontsource) pour la performance et le RGPD.
