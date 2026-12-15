#!/usr/bin/env node
// Processus de travail d'un run : exécute les étapes une par une, gère pause, limites d'usage, vérifications et reprises.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FACTORY, ensureDir, readJSON, appendLog, git, now, sleep } from './lib/util.mjs';
import { loadConfig } from './lib/config.mjs';
import { runClaude, killCurrentClaude, readUsage } from './lib/claude.mjs';
import { milestoneSteps, changeRequestSteps, missingOutputs, runValidator, shouldSkip } from './lib/pipeline.mjs';
import {
  loadState, saveState, readControl, clearControl, runDir, wsDir, setRunnerPid, runnerPid, writeContext,
} from './lib/runs.mjs';
import { notify } from './lib/notify.mjs';

const id = process.argv[2];
if (!id) {
  console.error('usage: node factory/run.mjs <runId>');
  process.exit(1);
}
if (runnerPid(id) && runnerPid(id) !== process.pid) {
  console.error('Un processus tourne déjà pour ce run.');
  process.exit(0);
}
setRunnerPid(id, process.pid);

const cfg = loadConfig();
const RD = runDir(id);
const WS = wsDir(id);
const log = (m) => appendLog(RD, m);
// Marge après l'heure de réinitialisation annoncée avant de relancer.
const LIMIT_BUFFER_MS = Number(process.env.FACTORY_LIMIT_BUFFER_MS ?? 120000);

let hardPause = false;
let currentProc = null;

function stopEverything() {
  hardPause = true;
  killCurrentClaude('SIGTERM');
  if (currentProc) {
    try {
      process.kill(-currentProc.pid, 'SIGTERM');
    } catch {}
  }
}
process.on('SIGTERM', stopEverything);
process.on('SIGINT', stopEverything);

// ---------- Prompts système par rôle ----------
const STANDARDS = {
  'market-scout': ['ideation'],
  ideator: ['ideation'],
  'devils-advocate': ['ideation'],
  'business-analyst': ['ideation'],
  judge: ['ideation'],
  'product-manager': ['ux-ui'],
  architect: ['stack-guide', 'engineering', 'security'],
  'ux-designer': ['ux-ui'],
  developer: ['engineering', 'ux-ui', 'stack-guide'],
  reviewer: ['engineering', 'ux-ui', 'security'],
  'qa-tester': ['engineering', 'ux-ui'],
  'security-auditor': ['security', 'engineering'],
  'legal-writer': [],
  'launch-marketer': ['ux-ui'],
  devops: ['deployment', 'security'],
};

function systemFileFor(role) {
  const out = path.join(RD, 'prompts', `${role}.md`);
  ensureDir(path.dirname(out));
  const parts = [fs.readFileSync(path.join(FACTORY, 'standards', 'base.md'), 'utf8')];
  parts.push(fs.readFileSync(path.join(FACTORY, 'agents', `${role}.md`), 'utf8'));
  for (const s of STANDARDS[role] || []) parts.push(fs.readFileSync(path.join(FACTORY, 'standards', `${s}.md`), 'utf8'));
  fs.writeFileSync(out, parts.join('\n\n---\n\n'));
  return out;
}

// Règles de refus : filet de sécurité (le rôle l'interdit déjà). Les règles Bash ne bloquent que les commandes écrites ainsi.
const DISALLOWED = [
  'Bash(git push *)',
  'Bash(netlify deploy --prod *)',
  'Bash(netlify deploy * --prod *)',
  'Bash(npx netlify deploy --prod *)',
  'Bash(npx netlify deploy * --prod *)',
  'Bash(npx netlify-cli deploy --prod *)',
  'Bash(npx netlify-cli deploy * --prod *)',
  'Bash(eas submit *)',
  'Bash(npx eas submit *)',
  'Bash(npx eas-cli submit *)',
  'Bash(supabase projects delete *)',
  'Bash(npx supabase projects delete *)',
  'Bash(sudo *)',
  'Bash(rm -rf / *)',
  'Bash(rm -rf ~ *)',
  'Bash(rm -rf ~/ *)',
];

// ---------- Commande shell interruptible (vérifications) ----------
function runShell(command, cwd, timeoutMs = 25 * 60 * 1000) {
  return new Promise((resolve) => {
    const p = spawn('/bin/bash', ['-lc', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    currentProc = p;
    let out = '';
    const add = (d) => {
      out += d.toString();
      if (out.length > 200000) out = out.slice(-100000);
    };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    const t = setTimeout(() => {
      try {
        process.kill(-p.pid, 'SIGKILL');
      } catch {}
      out += '\n[timeout]';
    }, timeoutMs);
    p.on('close', (code) => {
      clearTimeout(t);
      currentProc = null;
      resolve({ code: code ?? 1, out: out.slice(-12000) });
    });
    p.on('error', (e) => {
      clearTimeout(t);
      currentProc = null;
      resolve({ code: 1, out: String(e) });
    });
  });
}

// ---------- État ----------
let state = loadState(id);
const save = () => saveState(state);

function finish(status, message = '') {
  state.status = status;
  state.message = message;
  save();
  setRunnerPid(id, null);
  log(`Statut → ${status}${message ? ` : ${message}` : ''}`);
  process.exit(0);
}

function pauseRequested() {
  return hardPause || readControl(id).pause;
}

function pauseNow() {
  clearControl(id, ['pause']);
  finish('paused', 'En pause. Clique sur « Reprendre » quand tu veux.');
}

// Attente interruptible (limite d'usage) : on vérifie la pause toutes les 15 s.
async function waitUntil(ts, reason) {
  state.status = 'waiting_limit';
  state.waitUntil = new Date(ts).toISOString();
  state.message = reason;
  save();
  log(`Attente jusqu'à ${new Date(ts).toLocaleString('fr-FR')} : ${reason}`);
  while (Date.now() < ts) {
    if (pauseRequested()) return false;
    await sleep(Math.max(200, Math.min(15000, ts - Date.now())));
  }
  state.waitUntil = null;
  state.status = 'running';
  save();
  return true;
}

// Garde-fou avant chaque étape : seuils configurés sur la fenêtre 5 h et la fenêtre hebdomadaire.
async function usageGuard() {
  const u = readUsage();
  const checks = [
    ['five_hour', cfg.limits.maxFiveHourPct, 'Seuil de la fenêtre de 5 h atteint'],
    ['seven_day', cfg.limits.maxWeeklyPct, 'Seuil hebdomadaire atteint'],
  ];
  for (const [k, max, label] of checks) {
    const w = u[k];
    if (!w || w.pct == null || !w.resetsAt) continue;
    const reset = new Date(w.resetsAt).getTime();
    if (reset <= Date.now()) continue;
    if (w.pct >= max || w.status === 'rejected') {
      if (!cfg.limits.autoResumeAfterLimit) finish('paused', `${label} (${w.pct}%). Reprise manuelle.`);
      notify(RD, 'Limite atteinte', `${label}. Reprise prévue ${new Date(reset).toLocaleString('fr-FR')}.`, cfg);
      const ok = await waitUntil(reset + LIMIT_BUFFER_MS, `${label} (${w.pct}%).`);
      if (!ok) pauseNow();
    }
  }
}

function insertAfter(index, steps) {
  const fresh = steps.filter((s) => !state.steps.some((x) => x.id === s.id));
  state.steps.splice(index + 1, 0, ...fresh.map((s) => ({ ...s, status: 'pending', attempts: 0 })));
}

// ---------- Exécution d'une étape agent ----------
async function runAgentStep(step) {
  if (shouldSkip(step.skipIf, WS)) {
    step.status = 'skipped';
    step.note = 'Rien de bloquant à corriger.';
    return true;
  }
  const systemFile = systemFileFor(step.role);
  const maxAttempts = cfg.steps.maxFixAttempts;
  let feedback = step.lastFailure || null;

  while (true) {
    if (pauseRequested()) pauseNow();
    await usageGuard();

    const resuming = step.status === 'interrupted' && step.sessionId;
    const reminder = step.outputs?.length
      ? `\n\nRappel — fichiers attendus à la fin :\n${step.outputs.map((o) => `- ${o}`).join('\n')}` +
        (step.verify ? `\nEt « ${step.verify} » doit réussir.` : '')
      : '';
    let prompt;
    if (resuming) {
      prompt =
        `Tu as été interrompu (pause ou limite d'usage). Vérifie l'état actuel des fichiers (git status, git diff) ` +
        `et termine la tâche initiale.` + (feedback ? `\n\nProblème à corriger :\n${feedback}` : '') + reminder;
    } else if (feedback && step.sessionId) {
      prompt = `La vérification automatique a échoué. Corrige puis termine la tâche :\n${feedback}` + reminder;
    } else {
      prompt = step.prompt;
    }

    step.status = 'running';
    step.startedAt = step.startedAt || now();
    step.attempts = (step.attempts || 0) + (resuming ? 0 : 1);
    state.status = 'running';
    state.message = `${step.title} (essai ${step.attempts}/${maxAttempts})`;
    save();
    log(`▶ ${step.id} — ${step.title} [${step.role}]${resuming ? ' (reprise)' : ''}`);

    const r = await runClaude({
      bin: cfg.claude.bin,
      cwd: WS,
      prompt,
      systemFile,
      resume: resuming || (feedback && step.sessionId) ? step.sessionId : undefined,
      model: cfg.models[step.role] || cfg.claude.defaultModel,
      fallbackModel: cfg.claude.fallbackModel,
      maxTurns: step.maxTurns || cfg.steps.maxTurnsDefault,
      permissionMode: cfg.claude.permissionMode,
      disallowed: DISALLOWED,
      extraArgs: cfg.claude.extraArgs,
      logFile: path.join(RD, 'logs', `${step.id}.log`),
      name: `factory-${id}-${step.id}`,
      // Enregistré tout de suite : si le Mac s'éteint pendant l'étape, on reprend cette session.
      onSession: (sid) => {
        step.sessionId = sid;
        save();
      },
    });

    state.totals.claudeCalls++;
    state.totals.costUsd = Math.round((state.totals.costUsd + (r.costUsd || 0)) * 100) / 100;
    state.totals.turns += r.turns || 0;
    if (r.sessionId) step.sessionId = r.sessionId;

    if (r.spawnError) {
      step.status = 'failed';
      save();
      finish('needs_user', `Impossible de lancer « ${cfg.claude.bin} » (${r.spawnError}). Lance « npm run doctor ».`);
    }

    if (hardPause || (r.killed && readControl(id).pause)) {
      step.status = 'interrupted';
      save();
      pauseNow();
    }

    if (r.limitHit) {
      step.status = 'interrupted';
      save();
      const reset = r.resetsAt ? new Date(r.resetsAt).getTime() : Date.now() + cfg.limits.retryMinutes * 60000;
      notify(RD, 'Limite d\'usage atteinte', `Reprise automatique vers ${new Date(reset).toLocaleTimeString('fr-FR')}.`, cfg);
      if (!cfg.limits.autoResumeAfterLimit) finish('paused', 'Limite d\'usage atteinte. Reprends quand tu veux.');
      const ok = await waitUntil(reset + LIMIT_BUFFER_MS, 'Limite d\'usage Claude atteinte.');
      if (!ok) pauseNow();
      continue; // reprend la même session
    }

    // --- Vérifications indépendantes ---
    const problems = [];
    if (r.isError && r.subtype !== 'error_max_turns') problems.push(`Claude a terminé en erreur : ${r.subtype} ${r.result?.slice(0, 500)}`);
    if (r.subtype === 'error_max_turns') problems.push(`Nombre maximal de tours atteint avant la fin de la tâche.`);
    const missing = missingOutputs(WS, step.outputs);
    if (missing.length) problems.push(`Fichiers attendus absents : ${missing.join(', ')}`);
    const v = runValidator(step.validator, WS);
    if (v) problems.push(v);
    if (!problems.length && step.verify) {
      state.message = `${step.title} : vérification « ${step.verify} »`;
      save();
      log(`  vérification : ${step.verify}`);
      const c = await runShell(step.verify, WS);
      if (hardPause) {
        step.status = 'interrupted';
        save();
        pauseNow();
      }
      if (c.code !== 0) problems.push(`« ${step.verify} » échoue (code ${c.code}). Fin de la sortie :\n${c.out.slice(-6000)}`);
    }

    if (!problems.length) {
      step.status = 'done';
      step.endedAt = now();
      step.lastFailure = null;
      git.commit(WS, `factory: ${step.id} — ${step.title}`);
      step.commit = git.head(WS);
      save();
      log(`✔ ${step.id}`);
      return true;
    }

    feedback = problems.join('\n\n');
    step.lastFailure = feedback;
    log(`✖ ${step.id} : ${feedback.slice(0, 400)}`);
    if (step.attempts >= maxAttempts) {
      step.status = 'failed';
      git.commit(WS, `factory: ${step.id} (échec, travail partiel)`);
      save();
      notify(RD, 'Besoin de toi', `L'étape « ${step.title} » échoue après ${maxAttempts} essais.`, cfg);
      finish('needs_user', `L'étape « ${step.title} » échoue après ${maxAttempts} essais. Regarde le journal, puis « Réessayer » ou « Passer l'étape ».`);
    }
    step.status = 'retry';
    save();
  }
}

// ---------- Publication (après ta validation uniquement) ----------
async function publish(step) {
  const d = readJSON(path.join(WS, 'deploy.json'), {});
  const cmds = d.prod?.commands || [];
  if (!cmds.length) {
    step.status = 'done';
    step.note = 'Aucune commande de production fournie dans deploy.json.';
    return;
  }
  const outputs = [];
  for (const cmd of cmds) {
    state.message = `Publication : ${cmd}`;
    save();
    log(`  prod : ${cmd}`);
    const r = await runShell(cmd, WS);
    outputs.push({ cmd, code: r.code, out: r.out.slice(-3000) });
    if (r.code !== 0) {
      state.publishOutputs = outputs;
      step.status = 'failed';
      save();
      notify(RD, 'Publication échouée', cmd, cfg);
      finish('needs_user', `La commande de publication a échoué : ${cmd}. Voir le détail dans le tableau de bord.`);
    }
  }
  state.publishOutputs = outputs;
  step.status = 'done';
  git.commit(WS, 'factory: publication en production');
}

// ---------- Boucle principale ----------
async function main() {
  const ctl = readControl(id);

  // Commandes envoyées par le tableau de bord pendant que le processus était arrêté.
  if (ctl.choice != null && !state.chosenIdea) {
    const ideas = readJSON(path.join(WS, 'docs/ideation/ideas.json'), []);
    const idea = ideas[Number(ctl.choice)];
    if (idea) {
      state.chosenIdea = idea;
      state.name = idea.name;
      writeContext(state);
      git.commit(WS, `factory: idée choisie — ${idea.name}`);
      log(`Idée choisie : ${idea.name}`);
    }
    clearControl(id, ['choice']);
  }
  if (ctl.approval) {
    const gate = state.steps.find((s) => s.kind === 'gate' && s.gate === 'approval' && s.status !== 'done');
    if (gate) state.approvals[gate.id] = ctl.approval;
    clearControl(id, ['approval']);
  }
  if (ctl.skip) {
    const failed = state.steps.find((s) => s.status === 'failed');
    if (failed) {
      failed.status = 'skipped';
      failed.note = 'Passée à ta demande.';
    }
    clearControl(id, ['skip']);
  }
  clearControl(id, ['pause']);
  for (const s of state.steps) if (s.status === 'failed') {
    s.status = 'pending';
    s.attempts = 0;
  }
  // Une étape encore « running » au démarrage : le processus précédent est mort (Mac éteint, plantage).
  for (const s of state.steps) if (s.status === 'running') {
    s.status = s.sessionId ? 'interrupted' : 'pending';
    log(`Reprise de ${s.id} après un arrêt inattendu.`);
  }
  if (state.status === 'waiting_limit' && state.waitUntil && new Date(state.waitUntil) > new Date()) {
    const ok = await waitUntil(new Date(state.waitUntil).getTime(), state.message);
    if (!ok) pauseNow();
  }
  state.status = 'running';
  state.message = '';
  save();
  log('Processus démarré.');

  for (let i = 0; i < state.steps.length; i++) {
    const step = state.steps[i];
    if (['done', 'skipped'].includes(step.status)) continue;
    if (pauseRequested()) pauseNow();

    if (step.kind === 'gate' && step.gate === 'choice') {
      if (state.chosenIdea) {
        step.status = 'done';
        save();
        continue;
      }
      notify(RD, 'Idées prêtes', 'Le classement des idées de SaaS est prêt. Choisis-en une.', cfg);
      finish('awaiting_choice', 'Les idées sont prêtes : choisis celle à construire.');
    }

    if (step.kind === 'gate' && step.gate === 'approval') {
      const a = state.approvals[step.id];
      if (a?.decision === 'approve') {
        step.status = 'done';
        save();
        continue;
      }
      if (a?.decision === 'changes') {
        step.status = 'done';
        step.note = 'Modifications demandées.';
        insertAfter(i, changeRequestSteps(a.feedback || ''));
        save();
        continue;
      }
      notify(RD, 'Prête à valider', 'La prévisualisation est en ligne. Teste-la et valide.', cfg);
      finish('awaiting_approval', 'La prévisualisation est prête : teste-la, puis valide ou demande des modifications.');
    }

    if (step.kind === 'expand') {
      insertAfter(i, milestoneSteps(WS, cfg.steps.reviewLoops));
      step.status = 'done';
      save();
      log(`Jalons ajoutés au plan.`);
      continue;
    }

    if (step.kind === 'publish') {
      await publish(step);
      save();
      continue;
    }

    await runAgentStep(step);

    // deploy.json peut demander une action humaine (compte manquant, connexion CLI…).
    if (step.role === 'devops') {
      const d = readJSON(path.join(WS, 'deploy.json'), {});
      if (d.status === 'needs_user') {
        step.status = 'pending';
        step.attempts = 0;
        save();
        notify(RD, 'Action requise', 'Une connexion ou un compte manque pour déployer.', cfg);
        finish('needs_user', d.message || 'Action requise pour le déploiement (voir deploy.json).');
      }
    }
    save();
  }

  notify(RD, 'Terminé', `${state.name || 'La SaaS'} est publiée.`, cfg);
  finish('done', 'Publié.');
}

main().catch((e) => {
  log(`Erreur interne : ${e.stack || e}`);
  finish('needs_user', `Erreur interne de l'usine : ${e.message}`);
});
