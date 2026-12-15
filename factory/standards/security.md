# Standards de sécurité

- Principe du moindre privilège partout. Côté client : uniquement des clés publiques (ex. clé anon Supabase, clé publiable Stripe).
- Supabase : RLS activé sur toutes les tables dès leur création ; politiques par utilisateur (auth.uid()) ; fonctions SECURITY DEFINER évitées ou auditées.
- Stripe : Checkout et portail client hébergés ; webhooks vérifiés par signature ; l'accès payant est décidé côté serveur à partir de l'état Stripe.
- En-têtes HTTP : Content-Security-Policy, Strict-Transport-Security, X-Content-Type-Options, Referrer-Policy, Permissions-Policy.
- Entrées : validées et échappées ; aucune requête SQL construite par concaténation.
- RGPD : minimisation, consentement uniquement si traceurs non essentiels, export et suppression de compte fonctionnels.
