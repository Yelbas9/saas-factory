#!/usr/bin/env node
// Test de bout en bout avec la fausse CLI Claude, dans une copie temporaire du dossier.
// Couvre : idéation → choix → limite d'usage + reprise auto → pause immédiate + reprise → échec de vérification + correction
// → revue bloquante + corrections → demande de modifications → validation → publication.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseUsageText } from '../lib/claude.mjs';
import { logToFeed } from '../lib/feed.mjs';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'saas-factory-test-'));
for (const f of ['factory', 'package.json', 'factory.config.json']) if (fs.existsSync(path.join(SRC, f))) fs.cpSync(path.join(SRC, f), path.join(TMP, f), { recursive: true });
fs.chmodSync(path.join(TMP, 'factory/test/mock-claude.mjs'), 0o755);

const env = {
  ...process.env,
  FACTORY_CLAUDE_BIN: path.join(TMP, 'factory/test/mock-claude.mjs'),
  FACTORY_LIMIT_BUFFER_MS: '500',
  MOCK_LIMIT_ONCE: 'prd',
  MOCK_SLOW_STEP: 'design',
  MOCK_FAIL_CHECK_ONCE: 'dev-m2',
  MOCK_HANG_ONCE: 'scaffold',
};
const cli = (...a) => execFileSync(process.execPath, [path.join(TMP, 'factory/cli.mjs'), ...a], { cwd: TMP, env, encoding: 'utf8' });
const runsDir = path.join(TMP, 'runs');
const state = () => {
  const id = fs.readdirSync(runsDir).find((d) => fs.existsSync(path.join(runsDir, d, 'state.json')));
  return JSON.parse(fs.readFileSync(path.join(runsDir, id, 'state.json'), 'utf8'));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, label, timeout = 60000) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    try {
      if (pred(state())) return state();
    } catch {}
    await sleep(250);
  }
  const s = state();
  throw new Error(`Timeout : ${label} (statut ${s.status}, message ${s.message})`);
}
let pass = 0;
const ok = (cond, label) => {
  if (!cond) throw new Error('ÉCHEC : ' + label);
  pass++;
  console.log('✔', label);
};

try {
  cli('new', 'outils pour artisans');
  let s = await waitFor((s) => s.status === 'awaiting_choice', 'idées prêtes');
  ok(s.steps.filter((x) => x.phase === 'Idéation' && x.status === 'done').length === 5, '5 étapes d\'idéation faites');

  cli('choose', '1');
  s = await waitFor((s) => s.steps.find((x) => x.id === 'design')?.status === 'running', 'design en cours');
  ok(s.chosenIdea?.name === 'CoachLog', 'idée n°1 choisie (CoachLog)');
  ok(s.steps.find((x) => x.id === 'prd').status === 'done', 'PRD terminé après la limite d\'usage simulée');
  const log = fs.readFileSync(path.join(runsDir, s.id, 'logs', 'factory.log'), 'utf8');
  ok(/Attente jusqu/.test(log), 'attente de réinitialisation de limite journalisée');

  await sleep(1500); // laisse la session démarrer
  cli('pause', '--now');
  s = await waitFor((s) => s.status === 'paused', 'pause immédiate');
  ok(s.steps.find((x) => x.id === 'design').status === 'interrupted', 'étape design marquée interrompue');
  ok(!!s.steps.find((x) => x.id === 'design').sessionId, 'session conservée pour la reprise');

  cli('resume');
  // Mac éteint en pleine étape : le processus meurt sans rien enregistrer.
  s = await waitFor((s) => s.steps.find((x) => x.id === 'scaffold')?.status === 'running' && s.steps.find((x) => x.id === 'scaffold').sessionId, 'session du socle enregistrée pendant l\'étape');
  ok(true, 'session enregistrée dès le début de l\'étape');
  process.kill(Number(fs.readFileSync(path.join(runsDir, s.id, 'runner.pid'), 'utf8')), 'SIGKILL');
  await sleep(300);
  ok(!cli('status').includes('processus actif'), 'processus mort détecté malgré un état « running »');
  cli('resume');
  await waitFor((s) => s.steps.find((x) => x.id === 'scaffold')?.status === 'done', 'socle terminé après l\'arrêt');
  ok(/▶ scaffold .*\(reprise\)/.test(fs.readFileSync(path.join(runsDir, s.id, 'logs', 'factory.log'), 'utf8')), 'étape reprise dans la même session après l\'arrêt');

  s = await waitFor((s) => s.status === 'awaiting_approval', 'prévisualisation prête', 90000);
  const usage = JSON.parse(fs.readFileSync(path.join(runsDir, 'usage.json'), 'utf8'));
  ok(usage.five_hour.pct === 42 && usage.seven_day.pct === 35, 'quota 5 h et semaine lus dans unifiedWindows');
  const live = parseUsageText('Current session: 23% used · resets Nov 2 at 6:59pm (Europe/Paris)\nCurrent week (all models): 36% used · resets Nov 5 at 4pm (Europe/Paris)\n');
  ok(live.five_hour.pct === 23 && live.five_hour.resetsLabel === '2 nov. à 18 h 59' && live.seven_day.pct === 36 && live.seven_day.resetsLabel === '5 nov. à 16 h 00', 'sortie de /usage comprise');
  const feed = logToFeed(`\n===== 2026-11-02T10:00:00Z claude \n  → Read {"file_path":"/ws/src/a.ts"}\n[limite] five_hour: allowed ?%\n\nJe corrige.\n\n  → Bash {"command":"cd /ws && npm test\\nfoo","desc\n[résultat] success erreur=false tours=3 coût-estimé=$0.1\n`, '/ws');
  ok(feed.map((e) => e.kind).join() === 'session,action,text,action,result' && feed[1].text === 'src/a.ts' && feed[3].text === 'npm test', 'journal traduit en fil d\'activité lisible');
  ok(s.steps.some((x) => x.id === 'dev-m1') && s.steps.some((x) => x.id === 'dev-m2'), 'jalons générés depuis plan.json');
  ok(s.steps.find((x) => x.id === 'fix-m1-1').status === 'done', 'revue bloquante m1 → corrections exécutées');
  ok(s.steps.find((x) => x.id === 'fix-m2-1').status === 'skipped', 'revue m2 sans blocage → corrections sautées');
  ok(s.steps.find((x) => x.id === 'dev-m2').attempts === 2, 'échec de « npm run check » → 2e essai réussi');
  ok(s.steps.find((x) => x.id === 'design').status === 'done', 'design repris et terminé');

  cli('changes', 'Le bouton principal doit être plus visible');
  s = await waitFor((s) => s.status === 'awaiting_approval' && s.steps.some((x) => x.id.startsWith('change-') && x.status === 'done'), 'modifications appliquées');
  ok(true, 'demande de modifications traitée et nouvelle prévisualisation');

  cli('approve');
  s = await waitFor((s) => s.status === 'done', 'publication');
  ok(s.publishOutputs?.[0]?.out.includes('PUBLISHED-OK'), 'commande de production exécutée après validation');
  const commits = execFileSync('git', ['log', '--oneline'], { cwd: path.join(runsDir, s.id, 'workspace'), encoding: 'utf8' }).trim().split('\n');
  ok(commits.length > 15, `historique git par étape (${commits.length} commits)`);
  console.log(`\n${pass} vérifications réussies.`);
} catch (e) {
  console.error('\n' + e.message);
  try {
    const s = state();
    console.error(fs.readFileSync(path.join(runsDir, s.id, 'logs', 'factory.log'), 'utf8').slice(-3000));
  } catch {}
  process.exitCode = 1;
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
