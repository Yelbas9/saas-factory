// Configuration : valeurs par défaut fusionnées avec factory.config.json (modifiable dans le tableau de bord).
import path from 'node:path';
import { ROOT, readJSON, writeJSON } from './util.mjs';

export const CONFIG_FILE = path.join(ROOT, 'factory.config.json');

export const DEFAULTS = {
  // Infos légales utilisées par l'agent juridique (mentions légales, CGV). À remplir par toi.
  owner: {
    name: '',
    company: '',
    siret: '',
    email: '',
    address: '',
    country: 'France',
  },
  markets: 'International (anglais) + francophone (français). Interface bilingue FR/EN par défaut.',
  claude: {
    bin: 'claude',
    // bypassPermissions = aucune question pendant le travail (nécessaire pour tourner sans toi).
    // "auto" = mode auto de Claude Code (classifieur), si ton plan le permet.
    permissionMode: 'bypassPermissions',
    defaultModel: 'sonnet',
    fallbackModel: 'sonnet',
    extraArgs: [],
  },
  // Modèle par rôle. Sur Pro, "sonnet" partout est le plus économe ; "opus" consomme beaucoup plus de quota.
  models: {
    'market-scout': 'sonnet',
    ideator: 'sonnet',
    'devils-advocate': 'sonnet',
    'business-analyst': 'sonnet',
    judge: 'sonnet',
    'product-manager': 'sonnet',
    architect: 'sonnet',
    'ux-designer': 'sonnet',
    developer: 'sonnet',
    reviewer: 'sonnet',
    'qa-tester': 'sonnet',
    'security-auditor': 'sonnet',
    'legal-writer': 'sonnet',
    'launch-marketer': 'sonnet',
    devops: 'sonnet',
  },
  limits: {
    // L'usine ne démarre pas de nouvelle étape au-delà de ces seuils (en % de ta fenêtre).
    maxFiveHourPct: 100,
    maxWeeklyPct: 90,
    // Après une limite atteinte : reprise automatique à la réinitialisation.
    autoResumeAfterLimit: true,
    // Si l'heure de réinitialisation est inconnue : on réessaie toutes les N minutes.
    retryMinutes: 30,
  },
  steps: {
    maxTurnsDefault: 80,
    maxFixAttempts: 3,
    reviewLoops: 2,
  },
  notifications: { macos: true },
  server: { port: 4747 },
};

function deepMerge(a, b) {
  if (Array.isArray(a) || Array.isArray(b) || typeof a !== 'object' || typeof b !== 'object' || !a || !b) {
    return b === undefined ? a : b;
  }
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = deepMerge(a[k], b[k]);
  return out;
}

export function loadConfig() {
  const user = readJSON(CONFIG_FILE, {});
  const cfg = deepMerge(DEFAULTS, user);
  if (process.env.FACTORY_CLAUDE_BIN) cfg.claude.bin = process.env.FACTORY_CLAUDE_BIN;
  return cfg;
}

export function saveConfig(partial) {
  const current = readJSON(CONFIG_FILE, {});
  writeJSON(CONFIG_FILE, deepMerge(current, partial));
  return loadConfig();
}
