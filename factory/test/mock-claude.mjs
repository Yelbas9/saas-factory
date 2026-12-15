#!/usr/bin/env node
// Fausse CLI Claude pour tester l'orchestrateur sans consommer de quota.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
const get = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
if (argv[0] === '--version') { console.log('0.0.0 (mock)'); process.exit(0); }
const prompt = get('-p') || '';
const name = get('--name') || '';
const step = name.replace(/^factory-\d{8}-\d{6}-/, '');
const session = get('--resume') || crypto.randomUUID();
const out = (o) => process.stdout.write(JSON.stringify({ ...o, session_id: session }) + '\n');
const w = (rel, content) => { fs.mkdirSync(path.dirname(rel), { recursive: true }); fs.writeFileSync(rel, content); };
const marker = (k) => path.join(process.cwd(), '..', `.mock-${k}`);

out({ type: 'system', subtype: 'init' });
const inHour = Math.floor(Date.now() / 1000) + 3600;
out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: inHour, unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: inHour, status: 'allowed' }, seven_day: { utilization: 0.35, resetsAt: inHour, status: 'allowed' } } } });

if (process.env.MOCK_LIMIT_ONCE === step && !fs.existsSync(marker('limit'))) {
  fs.writeFileSync(marker('limit'), '1');
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', utilization: 1, resetsAt: Math.floor(Date.now() / 1000) + 2 } });
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Claude AI usage limit reached', num_turns: 1, total_cost_usd: 0.01 });
  process.exit(1);
}
if (process.env.MOCK_SLOW_STEP === step && !fs.existsSync(marker('slow'))) {
  fs.writeFileSync(marker('slow'), '1');
  await new Promise((r) => setTimeout(r, 8000));
}
if (process.env.MOCK_HANG_ONCE === step && !fs.existsSync(marker('hang'))) {
  fs.writeFileSync(marker('hang'), '1');
  await new Promise((r) => setTimeout(r, 8000));
}
if (process.env.MOCK_FAIL_CHECK_ONCE === step && !fs.existsSync(marker('failcheck'))) {
  fs.writeFileSync(marker('failcheck'), '1');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  pkg.scripts.check = 'echo "type error in src/app.ts" && exit 1';
  w('package.json', JSON.stringify(pkg, null, 2));
} else if (fs.existsSync('package.json')) {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  pkg.scripts.check = 'node -e 0';
  w('package.json', JSON.stringify(pkg, null, 2));
}

// Fichiers demandés dans la consigne
const files = [...prompt.matchAll(/^- (\S+)$/gm)].map((m) => m[1]);
for (const f of files) if (!fs.existsSync(f)) w(f, `# ${f}\nContenu simulé pour ${step}.\n`);

if (step === 'ideation-ranking') {
  w('docs/ideation/ideas.json', JSON.stringify([
    { rank: 1, name: 'DevisPro', pitch: 'Devis en 60 s pour artisans', target: 'artisans', platforms: ['web', 'ios'], pricing: '12 €/mois', score: 78, why: 'Douleur forte', risk: 'Concurrence', effort: 'M', evidence: [] },
    { rank: 2, name: 'CoachLog', pitch: 'Suivi clients pour coachs', target: 'coachs', platforms: ['ios', 'android'], pricing: '9 €/mois', score: 71, why: 'Usage quotidien', risk: 'Acquisition', effort: 'M', evidence: [] },
    { rank: 3, name: 'AssoCompta', pitch: 'Compta simple pour assos', target: 'associations', platforms: ['web'], pricing: '49 € une fois', score: 64, why: 'Peu servi', risk: 'Saisonnier', effort: 'S', evidence: [] },
  ], null, 2));
}
if (step === 'architecture') w('docs/plan.json', JSON.stringify({ milestones: [{ id: 'm1', title: 'Socle', goal: 'x', tasks: [] }, { id: 'm2', title: 'Paiement', goal: 'y', tasks: [] }] }));
if (step === 'scaffold') w('package.json', JSON.stringify({ name: 'app', scripts: { check: 'node -e 0' } }, null, 2));
if (step.startsWith('review-')) {
  const f = files[0];
  const blocking = step === 'review-m1-1' ? [{ file: 'src/a.ts', issue: 'bug', fix: 'fix' }] : [];
  w(f, JSON.stringify({ blocking, improvements: [], verdict: blocking.length ? 'changes_required' : 'ok' }));
}
if (step.startsWith('deploy-preview')) {
  w('deploy.json', JSON.stringify({ status: 'ready', message: 'ok', preview: { web: 'https://preview.example.netlify.app', mobile: null }, checklist: ['Tester l’inscription'], prod: { commands: ['echo PUBLISHED-OK'], notes: 'test' } }, null, 2));
}
out({ type: 'assistant', message: { content: [{ type: 'text', text: `Étape ${step} simulée.` }] } });
out({ type: 'result', subtype: 'success', is_error: false, result: 'OK', num_turns: 3, total_cost_usd: 0.05 });
