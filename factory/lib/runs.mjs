// Gestion des "runs" (une SaaS = un run) : création, état, commandes, lancement du processus de travail.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { RUNS, FACTORY, ROOT, ensureDir, readJSON, writeJSON, newRunId, now, git, has, sh, appendLog } from './util.mjs';
import { baseSteps } from './pipeline.mjs';
import { loadConfig } from './config.mjs';

export const runDir = (id) => path.join(RUNS, id);
export const wsDir = (id) => path.join(RUNS, id, 'workspace');
const stateFile = (id) => path.join(runDir(id), 'state.json');
const controlFile = (id) => path.join(runDir(id), 'control.json');
const pidFile = (id) => path.join(runDir(id), 'runner.pid');

export function listRuns() {
  ensureDir(RUNS);
  return fs
    .readdirSync(RUNS)
    .filter((d) => fs.existsSync(stateFile(d)))
    .sort()
    .reverse()
    .map((id) => loadState(id));
}

export function loadState(id) {
  return readJSON(stateFile(id));
}

export function saveState(state) {
  state.updatedAt = now();
  writeJSON(stateFile(state.id), state);
}

export function readControl(id) {
  return readJSON(controlFile(id), {});
}

export function writeControl(id, patch) {
  const c = readControl(id);
  writeJSON(controlFile(id), { ...c, ...patch, at: now() });
}

export function clearControl(id, keys) {
  const c = readControl(id);
  for (const k of keys) delete c[k];
  writeJSON(controlFile(id), c);
}

export function runnerPid(id) {
  const pid = Number(fs.existsSync(pidFile(id)) ? fs.readFileSync(pidFile(id), 'utf8') : 0);
  if (!pid) return null;
  // Après un redémarrage, le même numéro peut appartenir à un autre programme : on vérifie lequel c'est.
  return sh('ps', ['-p', String(pid), '-o', 'command=']).out.includes('run.mjs') ? pid : null;
}

export function setRunnerPid(id, pid) {
  if (pid) fs.writeFileSync(pidFile(id), String(pid));
  else fs.rmSync(pidFile(id), { force: true });
}

export function activeRun() {
  return listRuns().find((r) => runnerPid(r.id));
}

export function contextMarkdown(state, cfg) {
  const o = cfg.owner;
  const idea = state.chosenIdea;
  return `# Contexte du projet (généré par SaaS Factory — ne pas supprimer)

## Objectif
Créer une SaaS niche, rentable (abonnement ou achat unique), d'un niveau de qualité professionnel, exploitée par un développeur solo.
${state.theme ? `\n## Thème ou contrainte donnés par le propriétaire\n${state.theme}\n` : ''}
## Marchés
${cfg.markets}

## Contraintes de coût : 0 € d'infrastructure au lancement
- Web : hébergement Netlify (offre gratuite). Backend : Supabase (offre gratuite : 2 projets actifs par organisation, 500 Mo de base, mise en pause après 7 jours d'inactivité). Préférer une architecture sans backend quand c'est possible.
- Paiements : Stripe (pas d'abonnement mensuel, commission par transaction) ou achats intégrés pour le mobile.
- Aucun service payant sans accord explicite du propriétaire.

## Moyens disponibles
- Un Mac (builds iOS possibles avec Xcode), compte Apple Developer, compte Google Play Console, comptes Netlify et Supabase.
- Secrets éventuels (clés de test Stripe, etc.) : ${path.join(ROOT, 'secrets.env')} — à copier dans un .env local ignoré par git. Ne jamais afficher, committer ou envoyer un secret.
- Projets déjà présents sur les comptes connectés (Netlify, Supabase, Expo, Stripe) : n'y touche JAMAIS (ni données, ni modification, ni déploiement, ni pause, ni suppression). Tu peux seulement les lister. Travaille uniquement sur les projets créés pour ce SaaS. Seul le projet Supabase « autoparebriseplus » peut rester de côté : il est déjà inactif, ne le supprime pas et ne le réactive pas.

## Éditeur (pour les pages légales)
- Nom : ${o.name || '[À COMPLÉTER]'}
- Entreprise : ${o.company || '[À COMPLÉTER]'}
- SIRET : ${o.siret || '[À COMPLÉTER]'}
- Email : ${o.email || '[À COMPLÉTER]'}
- Adresse : ${o.address || '[À COMPLÉTER]'}
- Pays : ${o.country}

## Idée choisie
${idea ? '```json\n' + JSON.stringify(idea, null, 2) + '\n```' : "Pas encore choisie (phase d'idéation)."}
`;
}

export function writeContext(state) {
  const cfg = loadConfig();
  const ws = wsDir(state.id);
  ensureDir(path.join(ws, 'docs'));
  fs.writeFileSync(path.join(ws, 'docs', 'context.md'), contextMarkdown(state, cfg));
}

export function createRun({ theme = '' } = {}) {
  const id = newRunId();
  const ws = ensureDir(wsDir(id));
  ensureDir(path.join(ws, 'docs', 'ideation'));
  // Règles de qualité permanentes du projet généré (lues automatiquement par Claude Code).
  fs.copyFileSync(path.join(FACTORY, 'templates', 'CLAUDE.md'), path.join(ws, 'CLAUDE.md'));
  fs.writeFileSync(path.join(ws, '.gitignore'), 'node_modules/\n.env\n.env.*\n!.env.example\ndist/\nbuild/\n.next/\n.expo/\n.netlify/\ncoverage/\nplaywright-report/\ntest-results/\n.DS_Store\n');
  const state = {
    id,
    createdAt: now(),
    theme,
    name: null,
    status: 'queued',
    message: '',
    chosenIdea: null,
    approvals: {},
    steps: baseSteps().map((s) => ({ ...s, status: 'pending', attempts: 0 })),
    totals: { costUsd: 0, turns: 0, claudeCalls: 0 },
  };
  saveState(state);
  writeContext(state);
  git.init(ws);
  git.commit(ws, 'chore: initialisation SaaS Factory');
  appendLog(runDir(id), `Run créé${theme ? ` (thème : ${theme})` : ''}.`);
  return state;
}

// Lance le processus de travail en arrière-plan (il survit à la fermeture du tableau de bord).
export function startRunner(id) {
  if (runnerPid(id)) return runnerPid(id);
  const other = activeRun();
  if (other && other.id !== id) throw new Error(`Un autre projet tourne déjà (${other.id}). Mets-le en pause d'abord.`);
  const script = path.join(FACTORY, 'run.mjs');
  const useCaffeinate = process.platform === 'darwin' && has('caffeinate');
  const cmd = useCaffeinate ? 'caffeinate' : process.execPath;
  const args = useCaffeinate ? ['-i', process.execPath, script, id] : [script, id];
  ensureDir(path.join(runDir(id), 'logs'));
  const out = fs.openSync(path.join(runDir(id), 'logs', 'runner.out'), 'a');
  const child = spawn(cmd, args, { cwd: ROOT, detached: true, stdio: ['ignore', out, out], env: process.env });
  child.unref();
  return child.pid;
}

export function requestPause(id, mode = 'soft') {
  writeControl(id, { pause: mode });
  const pid = runnerPid(id);
  if (mode === 'hard' && pid) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
  }
  if (!pid) {
    const s = loadState(id);
    if (s && ['running', 'queued', 'waiting_limit'].includes(s.status)) {
      s.status = 'paused';
      s.message = 'En pause.';
      saveState(s);
    }
    clearControl(id, ['pause']);
  }
  return !!pid;
}

export function resume(id) {
  clearControl(id, ['pause']);
  return startRunner(id);
}
