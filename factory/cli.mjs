#!/usr/bin/env node
// Commandes en ligne : npm run factory -- <commande>
import path from 'node:path';
import { sh, has, readJSON, tail } from './lib/util.mjs';
import { loadConfig } from './lib/config.mjs';
import { readUsage, runClaude } from './lib/claude.mjs';
import {
  listRuns, loadState, createRun, startRunner, requestPause, resume, writeControl, runDir, wsDir, runnerPid,
} from './lib/runs.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith('--')));
const args = rest.filter((a) => !a.startsWith('--'));

function latestId(explicit) {
  if (explicit) return explicit;
  const r = listRuns()[0];
  if (!r) {
    console.error('Aucun projet. Lance : npm run factory -- new');
    process.exit(1);
  }
  return r.id;
}

function printStatus(id) {
  const s = loadState(id);
  const done = s.steps.filter((x) => ['done', 'skipped'].includes(x.status)).length;
  console.log(`\n${s.name || '(idée non choisie)'} — ${s.id}`);
  console.log(`Statut : ${s.status}${runnerPid(id) ? ' (processus actif)' : ''}`);
  if (s.message) console.log(`Message : ${s.message}`);
  console.log(`Progression : ${done}/${s.steps.length} étapes · ${s.totals.claudeCalls} appels Claude`);
  const cur = s.steps.find((x) => !['done', 'skipped'].includes(x.status));
  if (cur) console.log(`Étape en cours : [${cur.phase}] ${cur.title} (${cur.status})`);
  if (s.status === 'awaiting_choice') {
    const ideas = readJSON(path.join(wsDir(id), 'docs/ideation/ideas.json'), []);
    console.log('\nIdées classées :');
    ideas.forEach((i, n) => console.log(`  ${n}. [${i.score}] ${i.name} — ${i.pitch} (${(i.platforms || []).join('+')}, ${i.pricing})`));
    console.log('\nChoisir : npm run factory -- choose <numéro>');
  }
  if (s.status === 'awaiting_approval') {
    const d = readJSON(path.join(wsDir(id), 'deploy.json'), {});
    console.log('\nPrévisualisation :', JSON.stringify(d.preview, null, 2));
    console.log('Commandes de publication :', (d.prod?.commands || []).join(' && '));
    console.log('Valider : npm run factory -- approve   |   Modifier : npm run factory -- changes "ton retour"');
  }
}

async function doctor() {
  const cfg = loadConfig();
  const ok = (b, label, hint = '') => console.log(`${b ? '✅' : '❌'} ${label}${!b && hint ? `\n   → ${hint}` : ''}`);
  console.log('\nDiagnostic SaaS Factory\n');
  const major = Number(process.versions.node.split('.')[0]);
  ok(major >= 18, `Node.js ${process.versions.node}`, 'Installe Node 18 ou plus récent.');
  ok(has('git'), 'git', 'Installe les outils de développement Xcode : xcode-select --install');
  const v = sh(cfg.claude.bin, ['--version']);
  ok(v.code === 0, `CLI Claude Code (${cfg.claude.bin}) ${v.code === 0 ? v.out.trim() : ''}`,
    "La CLI n'est pas dans le PATH. Installe-la (voir https://code.claude.com/docs/en/setup) puis lance « claude » une fois pour te connecter avec ton compte Pro.");
  ok(process.platform === 'darwin', `Système : ${process.platform}`, 'Prévu pour macOS (fonctionne ailleurs sans notifications).');
  ok(has('caffeinate'), 'caffeinate (empêche la mise en veille pendant le travail)');
  ok(has('xcodebuild'), 'Xcode (builds iOS)', 'Nécessaire seulement pour les apps iOS : installe Xcode depuis l\'App Store.');
  console.log('\nConnexions à faire UNE FOIS dans un terminal (les agents te le redemanderont si besoin) :');
  console.log('  npx netlify-cli login        # hébergement web');
  console.log('  npx supabase login           # base de données (si le projet en a besoin)');
  console.log('  npx eas-cli login            # apps mobiles Expo (compte Expo gratuit)');
  console.log('  Clés Stripe de TEST         → à mettre dans secrets.env (copie de secrets.env.example)');
  console.log('\nInfos légales (mentions légales/CGV) → à remplir dans factory.config.json, section "owner".');

  if (flags.has('--live')) {
    console.log('\nTest réel de Claude (consomme un tout petit peu de quota)…');
    const r = await runClaude({
      bin: cfg.claude.bin, cwd: process.cwd(), prompt: 'Réponds uniquement : OK', maxTurns: 1,
      logFile: path.join(process.cwd(), 'runs', 'doctor.log'), model: cfg.claude.defaultModel,
    });
    ok(!r.isError && /OK/.test(r.result), `Réponse de Claude : ${r.result?.slice(0, 80) || r.spawnError || 'rien'}`);
    const u = readUsage();
    console.log('Limites détectées :', Object.keys(u).length ? JSON.stringify(u, null, 2) : 'aucun événement de limite reçu (normal tant que tu es loin des seuils).');
  }
}

switch (cmd) {
  case 'new': {
    const theme = args.join(' ');
    const s = createRun({ theme });
    startRunner(s.id);
    console.log(`Projet ${s.id} lancé. Suivi : npm run factory -- status`);
    break;
  }
  case 'status':
    printStatus(latestId(args[0]));
    break;
  case 'list':
    for (const r of listRuns()) console.log(`${r.id}  ${r.status.padEnd(18)} ${r.name || ''}`);
    break;
  case 'pause': {
    const id = latestId(args[0]);
    requestPause(id, flags.has('--now') ? 'hard' : 'soft');
    console.log(flags.has('--now') ? 'Pause immédiate demandée.' : "Pause demandée : elle prendra effet à la fin de l'étape en cours.");
    break;
  }
  case 'resume':
  case 'retry':
    resume(latestId(args[0]));
    console.log('Reprise lancée.');
    break;
  case 'skip': {
    const id = latestId(args[0]);
    writeControl(id, { skip: true });
    resume(id);
    console.log("Étape en échec passée, reprise lancée.");
    break;
  }
  case 'choose': {
    const id = latestId(args[1]);
    writeControl(id, { choice: Number(args[0] || 0) });
    resume(id);
    console.log('Choix enregistré, la construction démarre.');
    break;
  }
  case 'approve': {
    const id = latestId(args[0]);
    writeControl(id, { approval: { decision: 'approve' } });
    resume(id);
    console.log('Validé : publication en cours.');
    break;
  }
  case 'changes': {
    const id = latestId();
    writeControl(id, { approval: { decision: 'changes', feedback: args.join(' ') } });
    resume(id);
    console.log('Modifications demandées, les agents s\'en occupent.');
    break;
  }
  case 'log':
    console.log(tail(path.join(runDir(latestId(args[0])), 'logs', 'factory.log'), 60));
    break;
  case 'usage':
    console.log(JSON.stringify(readUsage(), null, 2));
    break;
  case 'doctor':
    await doctor();
    break;
  default:
    console.log(`Commandes :
  new ["thème optionnel"]   lancer une nouvelle SaaS
  status | list | log       suivre
  pause [--now]             pause (fin d'étape, ou immédiate)
  resume | retry | skip     reprendre / réessayer / passer l'étape en échec
  choose <n>                choisir l'idée n°n
  approve                   valider et publier
  changes "retour"          demander des modifications
  usage                     dernières limites connues
  doctor [--live]           diagnostic`);
}
