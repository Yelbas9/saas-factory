// Définition des phases et des étapes de la chaîne.
// Chaque étape "agent" = un appel Claude Code avec un rôle, une consigne, des fichiers attendus
// et éventuellement une vérification indépendante faite par l'orchestrateur.
import fs from 'node:fs';
import path from 'node:path';
import { readJSON } from './util.mjs';

const CHECK = 'npm run check';

const common = (outputs) =>
  `\n\nAvant tout : lis docs/context.md (contexte et contraintes du projet).\n` +
  `Fichiers que tu DOIS produire ou mettre à jour :\n${outputs.map((o) => `- ${o}`).join('\n')}\n` +
  `Les documents sont rédigés en français. Le code, les noms de fichiers et les commentaires sont en anglais.\n` +
  `Tu travailles sans humain : ne pose aucune question, prends la décision la plus raisonnable et note-la dans le document.`;

// ---------- Validateurs ----------
function validIdeas(ws) {
  const ideas = readJSON(path.join(ws, 'docs/ideation/ideas.json'));
  if (!Array.isArray(ideas) || ideas.length < 3) return 'docs/ideation/ideas.json doit contenir au moins 3 idées.';
  for (const k of ['name', 'pitch', 'score', 'platforms', 'pricing']) {
    if (ideas.some((i) => i[k] === undefined)) return `Chaque idée doit avoir le champ "${k}".`;
  }
  return null;
}

function validPlan(ws) {
  const plan = readJSON(path.join(ws, 'docs/plan.json'));
  if (!plan || !Array.isArray(plan.milestones) || plan.milestones.length === 0)
    return 'docs/plan.json doit contenir { "milestones": [ { "id", "title", "goal", "tasks": [] } ] }.';
  if (plan.milestones.length > 8) return 'Maximum 8 jalons dans docs/plan.json (regroupe).';
  return null;
}

function validDeploy(ws) {
  const d = readJSON(path.join(ws, 'deploy.json'));
  if (!d || !['ready', 'needs_user'].includes(d.status)) return 'deploy.json doit avoir "status": "ready" ou "needs_user".';
  if (d.status === 'ready' && !d.preview) return 'deploy.json : "preview" manquant.';
  return null;
}

// ---------- Étapes fixes ----------
export function baseSteps() {
  return [
    // ===== Phase 1 : Idéation =====
    {
      id: 'ideation-signals', phase: 'Idéation', title: 'Recherche de besoins réels', role: 'market-scout',
      outputs: ['docs/ideation/01-signaux.md'],
      prompt:
        `Mission : trouver des besoins réels et des douleurs PAYANTES, avec des preuves.\n` +
        `Utilise WebSearch/WebFetch : forums, Reddit, avis négatifs de logiciels existants (G2, Capterra, App Store, Trustpilot), ` +
        `groupes francophones, Product Hunt, Indie Hackers, offres d'emploi qui révèlent des tâches manuelles.\n` +
        `Cherche 15 signaux minimum, au moins 5 côté francophone et 5 côté international. Pour chacun : la douleur, qui la vit, ` +
        `la preuve (URL), ce que les gens paient déjà aujourd'hui, la fréquence d'usage (quotidien/hebdo/ponctuel).` +
        common(['docs/ideation/01-signaux.md']),
    },
    {
      id: 'ideation-concepts', phase: 'Idéation', title: 'Brainstorming des concepts', role: 'ideator',
      outputs: ['docs/ideation/02-concepts.md'],
      prompt:
        `Lis docs/ideation/01-signaux.md. Propose 10 concepts de SaaS niche qui répondent aux signaux les plus forts.\n` +
        `Pour chacun : nom provisoire, promesse en une phrase, cible précise, plateforme(s) idéale(s) (web / mobile iOS-Android / desktop) ` +
        `avec justification (usage quotidien en mobilité → mobile ; travail de bureau → web ; besoin d'accès système/hors-ligne lourd → desktop), ` +
        `fonctionnalité "wow" du MVP, modèle de revenu (abonnement / achat unique / freemium), faisabilité à coût d'infrastructure nul.` +
        common(['docs/ideation/02-concepts.md']),
    },
    {
      id: 'ideation-critique', phase: 'Idéation', title: 'Avocat du diable', role: 'devils-advocate',
      outputs: ['docs/ideation/03-critique.md'],
      prompt:
        `Lis 01-signaux.md et 02-concepts.md (docs/ideation/). Attaque chaque concept sans complaisance : concurrence réelle (cherche-la sur le web, ` +
        `avec URL), difficulté d'acquisition des premiers clients, risques juridiques (RGPD, données de santé, finance, droits d'auteur), ` +
        `faisabilité technique gratuite, charge de support pour un développeur solo, dépendance à une plateforme tierce.\n` +
        `Conclus pour chacun : "garder", "pivoter (comment)" ou "abandonner".` +
        common(['docs/ideation/03-critique.md']),
    },
    {
      id: 'ideation-business', phase: 'Idéation', title: 'Monétisation et acquisition', role: 'business-analyst',
      outputs: ['docs/ideation/04-business.md'],
      prompt:
        `Lis les fichiers de docs/ideation/. Pour les concepts non abandonnés : prix de référence des concurrents (sources), prix proposé, ` +
        `canaux d'acquisition concrets et gratuits (SEO, communautés, App Store Search, partenariats, contenu), ` +
        `délai réaliste avant le premier euro, revenu mensuel plausible à 6 mois (fourchette, hypothèses explicites).` +
        common(['docs/ideation/04-business.md']),
    },
    {
      id: 'ideation-ranking', phase: 'Idéation', title: 'Classement final', role: 'judge',
      outputs: ['docs/ideation/ideas.json', 'docs/ideation/05-shortlist.md'],
      validator: { type: 'ideas' },
      prompt:
        `Lis tous les fichiers de docs/ideation/. Note chaque concept restant avec la grille de ton rôle et garde les 5 meilleurs.\n` +
        `Écris docs/ideation/ideas.json : un tableau trié du plus prometteur au moins prometteur, chaque élément :\n` +
        `{ "rank": 1, "name": "...", "pitch": "une phrase", "target": "...", "platforms": ["web","ios","android","desktop"], ` +
        `"pricing": "ex: 9 €/mois ou 29 € une fois", "score": 0-100, "why": "une ligne", "risk": "une ligne", ` +
        `"effort": "S|M|L", "evidence": ["url", "..."] }\n` +
        `Écris aussi docs/ideation/05-shortlist.md : le même classement en TRÈS court (5 lignes max par idée), ` +
        `en rappelant que les scores sont des estimations, pas des données de marché.` +
        common(['docs/ideation/ideas.json', 'docs/ideation/05-shortlist.md']),
    },
    { id: 'gate-choice', phase: 'Idéation', title: 'Ton choix d\'idée', kind: 'gate', gate: 'choice' },

    // ===== Phase 2 : Cadrage =====
    {
      id: 'prd', phase: 'Cadrage', title: 'Cahier des charges produit', role: 'product-manager',
      outputs: ['docs/10-prd.md'],
      prompt:
        `L'idée retenue est décrite dans docs/context.md (section "Idée choisie"). Rédige le PRD complet du MVP : persona, problème, ` +
        `proposition de valeur, périmètre MVP STRICT (ce qui est dedans / dehors), parcours utilisateur, user stories avec critères d'acceptation ` +
        `vérifiables, offre gratuite vs payante (paywall clair, essai gratuit si pertinent), onboarding, emails transactionnels, ` +
        `i18n FR/EN, métriques de succès, contraintes RGPD.` +
        common(['docs/10-prd.md']),
    },
    {
      id: 'architecture', phase: 'Cadrage', title: 'Architecture et choix techniques', role: 'architect',
      outputs: ['docs/11-architecture.md', 'docs/plan.json'],
      validator: { type: 'plan' },
      prompt:
        `Lis docs/10-prd.md. Choisis les plateformes et la stack selon le guide de ton rôle, en justifiant chaque choix (ADR). ` +
        `Définis : structure du dépôt (monorepo si web + mobile), modèle de données, politiques RLS Supabase si backend, ` +
        `authentification, paiements (Stripe Checkout / abonnements, ou achats intégrés RevenueCat/StoreKit pour le mobile), ` +
        `hébergement gratuit, variables d'environnement, stratégie de tests.\n` +
        `Écris docs/plan.json : { "milestones": [ { "id": "m1", "title": "...", "goal": "...", "tasks": ["..."], "acceptance": ["..."] } ] } ` +
        `— entre 3 et 8 jalons, chacun livrable et testable, du socle vers les fonctionnalités, la monétisation en dernier jalon fonctionnel.` +
        common(['docs/11-architecture.md', 'docs/plan.json']),
    },
    {
      id: 'design', phase: 'Cadrage', title: 'Direction artistique et UX', role: 'ux-designer',
      outputs: ['docs/12-design.md', 'docs/design-tokens.json'],
      prompt:
        `Lis docs/10-prd.md et docs/11-architecture.md. Consulte les références de ton rôle sur le web avant de décider. ` +
        `Produis : positionnement visuel, palette (avec ratios de contraste vérifiés), typographies, échelle d'espacement, rayons, ombres, ` +
        `composants clés et leurs états, description écran par écran (structure, hiérarchie, états vide/chargement/erreur), ` +
        `micro-interactions, textes UX FR/EN, landing page (sections, accroche, preuve, CTA, FAQ, tarifs).\n` +
        `docs/design-tokens.json contient les tokens (couleurs clair/sombre, typo, espacements, rayons) réutilisables par le code.` +
        common(['docs/12-design.md', 'docs/design-tokens.json']),
    },
    {
      id: 'scaffold', phase: 'Cadrage', title: 'Socle technique du projet', role: 'developer',
      outputs: ['package.json', 'README.md', '.env.example'],
      verify: CHECK,
      maxTurns: 120,
      prompt:
        `Lis docs/11-architecture.md et docs/12-design.md. Crée le socle du projet selon l'architecture : outils, TypeScript strict, ` +
        `lint, format, tests unitaires, tests e2e (Playwright pour le web), tokens de design branchés, i18n FR/EN, structure des dossiers, ` +
        `fichier .env.example (aucun secret réel), .gitignore.\n` +
        `CONTRAT OBLIGATOIRE : le package.json racine expose "check" qui enchaîne lint + typecheck + tests unitaires + build, ` +
        `et doit réussir (exit 0). L'orchestrateur exécutera "npm run check" lui-même après toi.` +
        common(['package.json', 'README.md', '.env.example']),
    },
    { id: 'expand-milestones', phase: 'Développement', title: 'Planification des jalons', kind: 'expand' },

    // ===== Phase 4 : Qualité =====
    {
      id: 'qa', phase: 'Qualité', title: 'Tests de bout en bout et revue visuelle', role: 'qa-tester',
      outputs: ['docs/qa/report.md'],
      verify: CHECK,
      maxTurns: 120,
      prompt:
        `Teste le produit comme un utilisateur exigeant. Écris et exécute des tests e2e couvrant chaque user story du PRD. ` +
        `Prends des captures d'écran (desktop 1440px et mobile 390px, thèmes clair et sombre) dans docs/qa/screenshots/, ` +
        `OUVRE-LES avec l'outil Read et critique-les par rapport à docs/12-design.md. Lance un audit d'accessibilité (axe). ` +
        `Corrige toi-même les bugs trouvés. Liste dans le rapport ce qui reste à améliorer, classé par gravité.` +
        common(['docs/qa/report.md']),
    },
    {
      id: 'polish', phase: 'Qualité', title: 'Finitions visuelles', role: 'developer',
      outputs: ['docs/qa/polish.md'],
      verify: CHECK,
      maxTurns: 120,
      prompt:
        `Lis docs/qa/report.md et docs/12-design.md, regarde les captures de docs/qa/screenshots/. ` +
        `Applique toutes les améliorations visuelles et UX restantes : alignements, hiérarchie typographique, espacements, états, ` +
        `animations sobres, responsive, mode sombre, performances perçues (squelettes de chargement). ` +
        `Refais des captures et vérifie le résultat. Résume les changements dans docs/qa/polish.md.` +
        common(['docs/qa/polish.md']),
    },
    {
      id: 'security', phase: 'Qualité', title: 'Audit sécurité', role: 'security-auditor',
      outputs: ['docs/security.md'],
      verify: CHECK,
      prompt:
        `Audite tout le dépôt et corrige ce qui est bloquant. Rapport dans docs/security.md (trouvé / corrigé / restant).` +
        common(['docs/security.md']),
    },
    {
      id: 'legal', phase: 'Qualité', title: 'Pages légales (brouillons)', role: 'legal-writer',
      outputs: ['docs/legal-todo.md'],
      verify: CHECK,
      prompt:
        `Rédige et intègre dans le produit (FR et EN) : mentions légales, CGU/CGV, politique de confidentialité, ` +
        `politique cookies + bandeau de consentement uniquement si des traceurs non essentiels existent. ` +
        `Utilise les infos "Éditeur" de docs/context.md ; si une info manque, mets un repère [À COMPLÉTER] visible. ` +
        `Liste dans docs/legal-todo.md tout ce que le propriétaire doit vérifier ou compléter lui-même.` +
        common(['docs/legal-todo.md']),
    },
    {
      id: 'launch', phase: 'Qualité', title: 'Kit de lancement', role: 'launch-marketer',
      outputs: ['docs/launch/plan.md'],
      verify: CHECK,
      prompt:
        `Optimise le SEO technique du site (titres, meta, Open Graph, sitemap, robots, données structurées) en FR/EN. ` +
        `Rédige docs/launch/plan.md (30 premiers jours : où publier, messages prêts à copier, en FR et EN) et ` +
        `docs/launch/store-listing.md si une app mobile existe (titre, sous-titre, mots-clés, description, captures à faire).` +
        common(['docs/launch/plan.md', 'docs/launch/store-listing.md']),
    },

    // ===== Phase 5 : Mise en ligne =====
    {
      id: 'deploy-preview', phase: 'Mise en ligne', title: 'Déploiement de prévisualisation', role: 'devops',
      outputs: ['deploy.json'],
      validator: { type: 'deploy' },
      maxTurns: 100,
      prompt:
        `Prépare et déploie une version de PRÉVISUALISATION (jamais la production) selon ton rôle. ` +
        `Écris deploy.json à la racine selon le format de ton rôle. Si un compte ou une connexion manque, ` +
        `mets "status": "needs_user" avec des instructions très précises dans "message".` +
        common(['deploy.json']),
    },
    { id: 'gate-approval', phase: 'Mise en ligne', title: 'Ta validation finale', kind: 'gate', gate: 'approval' },
    { id: 'publish', phase: 'Mise en ligne', title: 'Publication en production', kind: 'publish' },
  ];
}

// ---------- Étapes générées à partir de docs/plan.json ----------
export function milestoneSteps(ws, reviewLoops = 1) {
  const plan = readJSON(path.join(ws, 'docs/plan.json'), { milestones: [] });
  const steps = [];
  for (const m of plan.milestones) {
    const mid = String(m.id || steps.length).replace(/[^a-z0-9-]/gi, '');
    steps.push({
      id: `dev-${mid}`, phase: 'Développement', title: `Jalon ${mid} : ${m.title}`, role: 'developer',
      outputs: [`docs/progress/${mid}.md`], verify: CHECK, maxTurns: 150,
      prompt:
        `Implémente le jalon "${mid}" de docs/plan.json :\n${JSON.stringify(m, null, 2)}\n` +
        `Respecte docs/10-prd.md, docs/11-architecture.md et docs/12-design.md. Écris les tests associés. ` +
        `Fais tourner "npm run check" jusqu'à ce qu'il passe. Résume ce qui est fait, les choix et les limites dans docs/progress/${mid}.md.` +
        common([`docs/progress/${mid}.md`]),
    });
    for (let loop = 1; loop <= reviewLoops; loop++) {
      steps.push({
        id: `review-${mid}-${loop}`, phase: 'Développement', title: `Revue indépendante ${mid}`, role: 'reviewer',
        outputs: [`docs/reviews/${mid}-${loop}.json`],
        validator: { type: 'json', file: `docs/reviews/${mid}-${loop}.json` },
        prompt:
          `Tu n'as pas écrit ce code. Revois le jalon "${mid}" (${m.title}) : compare le code au PRD, à l'architecture et au design, ` +
          `exécute "npm run check", lis les diffs récents (git log / git diff). Ne modifie PAS le code.\n` +
          `Écris docs/reviews/${mid}-${loop}.json : { "blocking": [ { "file": "...", "issue": "...", "fix": "..." } ], ` +
          `"improvements": [ ... ], "verdict": "ok" | "changes_required" }. "blocking" = bugs, failles, critères d'acceptation non remplis, ` +
          `UX cassée. Sois exigeant mais factuel.` +
          common([`docs/reviews/${mid}-${loop}.json`]),
      });
      steps.push({
        id: `fix-${mid}-${loop}`, phase: 'Développement', title: `Corrections ${mid}`, role: 'developer',
        outputs: [`docs/progress/${mid}.md`], verify: CHECK, maxTurns: 120,
        skipIf: { type: 'reviewOk', file: `docs/reviews/${mid}-${loop}.json` },
        prompt:
          `Corrige tous les points "blocking" de docs/reviews/${mid}-${loop}.json, puis les "improvements" utiles et peu risqués. ` +
          `"npm run check" doit passer. Mets à jour docs/progress/${mid}.md.` +
          common([`docs/progress/${mid}.md`]),
      });
    }
  }
  return steps;
}

// ---------- Étapes ajoutées si tu demandes des modifications à la validation ----------
let changeCounter = 0;
export function changeRequestSteps(feedback) {
  changeCounter++;
  const n = `${Date.now().toString(36)}${changeCounter}`;
  return [
    {
      id: `change-${n}`, phase: 'Mise en ligne', title: 'Tes demandes de modifications', role: 'developer',
      outputs: [`docs/changes/${n}.md`], verify: CHECK, maxTurns: 150,
      prompt:
        `Le propriétaire a testé la prévisualisation et demande ces modifications :\n"""\n${feedback}\n"""\n` +
        `Applique-les avec le même niveau d'exigence que le reste du projet. Vérifie visuellement (captures). ` +
        `Résume dans docs/changes/${n}.md.` +
        common([`docs/changes/${n}.md`]),
    },
    {
      id: `deploy-preview-${n}`, phase: 'Mise en ligne', title: 'Nouvelle prévisualisation', role: 'devops',
      outputs: ['deploy.json'], validator: { type: 'deploy' },
      prompt:
        `Redéploie une PRÉVISUALISATION (jamais la production) avec les dernières modifications et mets à jour deploy.json.` +
        common(['deploy.json']),
    },
    { id: `gate-approval-${n}`, phase: 'Mise en ligne', title: 'Ta validation finale', kind: 'gate', gate: 'approval' },
  ];
}

export function missingOutputs(ws, outputs = []) {
  return outputs.filter((rel) => !fs.existsSync(path.join(ws, rel)));
}

export function runValidator(v, ws) {
  if (!v) return null;
  if (v.type === 'ideas') return validIdeas(ws);
  if (v.type === 'plan') return validPlan(ws);
  if (v.type === 'deploy') return validDeploy(ws);
  if (v.type === 'json') return readJSON(path.join(ws, v.file)) ? null : `${v.file} absent ou JSON invalide.`;
  return null;
}

export function shouldSkip(cond, ws) {
  if (!cond) return false;
  if (cond.type === 'reviewOk') {
    const r = readJSON(path.join(ws, cond.file), {});
    return !(r.blocking && r.blocking.length) && r.verdict !== 'changes_required';
  }
  return false;
}
