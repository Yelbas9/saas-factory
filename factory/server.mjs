#!/usr/bin/env node
// Tableau de bord local : http://localhost:4747 (accessible uniquement depuis ton Mac).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { FACTORY, readJSON, tail, sh } from './lib/util.mjs';
import { loadConfig, saveConfig } from './lib/config.mjs';
import { readUsage, parseUsageText } from './lib/claude.mjs';
import { logToFeed } from './lib/feed.mjs';
import {
  listRuns, loadState, createRun, startRunner, requestPause, resume, writeControl, clearControl, readControl, runDir, wsDir, runnerPid, activeRun,
} from './lib/runs.mjs';

const cfg = loadConfig();
const PORT = Number(process.env.PORT || cfg.server.port);
const USAGE_REFRESH_MS = 2 * 60 * 1000;

// Quota en direct : « claude -p /usage » est une commande locale, sans appel au modèle.
let liveUsage = {};
let usageCheckedAt = 0;
function refreshLiveUsage() {
  if (Date.now() - usageCheckedAt < USAGE_REFRESH_MS) return;
  usageCheckedAt = Date.now();
  const p = spawn(cfg.claude.bin, ['-p', '/usage', '--no-session-persistence'], { cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.on('error', () => {});
  p.on('close', () => {
    const parsed = parseUsageText(out);
    if (Object.keys(parsed).length) liveUsage = { ...parsed, measuredAt: new Date().toISOString() };
  });
}

const DOC_LABELS = {
  'docs/10-prd.md': 'Cahier des charges',
  'docs/11-architecture.md': 'Architecture',
  'docs/12-design.md': 'Direction artistique',
  'docs/ideation/05-shortlist.md': 'Classement des idées',
  'docs/ideation/01-signaux.md': 'Besoins repérés',
  'docs/ideation/02-concepts.md': 'Concepts',
  'docs/ideation/03-critique.md': 'Avocat du diable',
  'docs/ideation/04-business.md': 'Monétisation',
};
const DOC_HIDDEN = new Set(['docs/context.md', 'docs/design-tokens.json', 'docs/plan.json', 'docs/ideation/ideas.json']);

function listDocs(ws) {
  const dir = path.join(ws, 'docs');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true })
    .map((f) => path.posix.join('docs', String(f)))
    .filter((f) => /\.(md|json)$/.test(f) && !DOC_HIDDEN.has(f))
    .sort()
    .map((p) => {
      const base = path.basename(p).replace(/\.(md|json)$/, '');
      const label = DOC_LABELS[p] || (p.startsWith('docs/reviews/') ? `Revue ${base}` : p.startsWith('docs/progress/') ? `Avancement ${base}` : base);
      return { path: p, label };
    });
}

function projectInfo(ws) {
  const commits = sh('git', ['log', '-8', '--format=%h%x09%aI%x09%s'], { cwd: ws }).out.trim().split('\n').filter((l) => l.includes('\t')).map((l) => {
    const [hash, at, subject] = l.split('\t');
    return { hash, at, subject: subject.replace(/^factory: /, '').replace(/^[\w-]+ — /, '') };
  });
  const changed = sh('git', ['status', '--porcelain'], { cwd: ws }).out.split('\n').filter(Boolean).map((l) => l.slice(3));
  return { path: ws, commits, changed, docs: listDocs(ws) };
}

function currentActivity(id, s, ws) {
  const cur = s.steps.find((x) => ['running', 'retry', 'interrupted', 'failed'].includes(x.status));
  const step = cur || [...s.steps].reverse().find((x) => x.role && x.status === 'done');
  if (!step) return null;
  const file = path.join(runDir(id), 'logs', `${step.id}.log`);
  if (!fs.existsSync(file)) return { stepId: step.id, lastAt: null, feed: [] };
  return { stepId: step.id, lastAt: fs.statSync(file).mtime.toISOString(), feed: logToFeed(tail(file, 300), ws).slice(-40) };
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      try {
        resolve(JSON.parse(b || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

function snapshot(id) {
  const runs = listRuns().map((r) => ({
    id: r.id, name: r.name, status: r.status, createdAt: r.createdAt, alive: !!runnerPid(r.id),
  }));
  const sel = id || runs[0]?.id;
  let run = null;
  if (sel) {
    const s = loadState(sel);
    if (s) {
      const ws = wsDir(sel);
      run = {
        ...s,
        steps: s.steps.map(({ prompt, ...rest }) => rest),
        alive: !!runnerPid(sel),
        ideas: readJSON(path.join(ws, 'docs/ideation/ideas.json'), null),
        deploy: readJSON(path.join(ws, 'deploy.json'), null),
        log: tail(path.join(runDir(sel), 'logs', 'factory.log'), 200),
        notifications: readJSON(path.join(runDir(sel), 'notifications.json'), []).slice(-5),
        workspace: ws,
        pausePending: readControl(sel).pause || null,
        activity: currentActivity(sel, s, ws),
        project: projectInfo(ws),
        milestones: (readJSON(path.join(ws, 'docs/plan.json'), {})?.milestones || []).map(({ id: mid, title }) => ({ id: mid, title })),
      };
    }
  }
  refreshLiveUsage();
  return { runs, run, usage: { ...readUsage(), ...liveUsage }, config: loadConfig(), active: activeRun()?.id || null };
}

// Seuls ces réglages peuvent être modifiés depuis le tableau de bord (jamais claude.bin ni extraArgs).
const PERMISSION_MODES = ['bypassPermissions', 'auto', 'acceptEdits'];
function safeConfigPatch(c = {}) {
  const out = {};
  if (c.limits && typeof c.limits === 'object') {
    out.limits = {};
    for (const k of ['maxFiveHourPct', 'maxWeeklyPct']) {
      const n = Number(c.limits[k]);
      if (Number.isFinite(n)) out.limits[k] = Math.min(100, Math.max(0, n));
    }
    if (typeof c.limits.autoResumeAfterLimit === 'boolean') out.limits.autoResumeAfterLimit = c.limits.autoResumeAfterLimit;
  }
  if (PERMISSION_MODES.includes(c.claude?.permissionMode)) out.claude = { permissionMode: c.claude.permissionMode };
  if (c.owner && typeof c.owner === 'object') {
    out.owner = {};
    for (const k of ['name', 'company', 'siret', 'email', 'address']) {
      if (typeof c.owner[k] === 'string') out.owner[k] = c.owner[k].slice(0, 500);
    }
  }
  return out;
}

const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ID_RE = /^[\w-]+$/;

const server = http.createServer(async (req, res) => {
  // Anti « DNS rebinding » : un site web ne doit pas pouvoir parler au tableau de bord.
  if (!ALLOWED_HOSTS.has(req.headers.host)) return send(res, 403, { error: 'interdit' });
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const qid = url.searchParams.get('id');
  if (qid !== null && !ID_RE.test(qid)) return send(res, 400, { error: 'id invalide' });
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, fs.readFileSync(path.join(FACTORY, 'ui', 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return send(res, 200, snapshot(url.searchParams.get('id')));
    }
    if (req.method === 'GET' && url.pathname === '/api/step-log') {
      const id = url.searchParams.get('id');
      const step = String(url.searchParams.get('step') || '').replace(/[^a-z0-9-]/gi, '');
      const raw = tail(path.join(runDir(id), 'logs', `${step}.log`), 2000);
      if (url.searchParams.get('format') === 'feed') return send(res, 200, logToFeed(raw, wsDir(id)));
      return send(res, 200, raw, 'text/plain; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/doc') {
      const id = url.searchParams.get('id');
      const rel = path.normalize(String(url.searchParams.get('path') || '')).replace(/^(\.\.[/\\])+/, '');
      if (!rel.startsWith('docs') && rel !== 'deploy.json') return send(res, 403, { error: 'interdit' });
      const file = path.join(wsDir(id), rel);
      if (!file.startsWith(wsDir(id) + path.sep)) return send(res, 403, { error: 'interdit' });
      return send(res, 200, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '(fichier absent)', 'text/plain; charset=utf-8');
    }

    if (req.method === 'POST') {
      // Protection : seules les requêtes du tableau de bord (en-tête personnalisé) sont acceptées.
      if (req.headers['x-factory'] !== '1') return send(res, 403, { error: 'interdit' });
      const b = await readBody(req);
      const id = b.id;
      if (id !== undefined && !ID_RE.test(String(id))) return send(res, 400, { error: 'id invalide' });
      switch (url.pathname) {
        case '/api/new': {
          const a = activeRun();
          if (a) return send(res, 409, { error: `Un projet tourne déjà (${a.name || a.id}). Mets-le en pause d'abord.` });
          const s = createRun({ theme: String(b.theme || '').slice(0, 2000) });
          startRunner(s.id);
          return send(res, 200, { id: s.id });
        }
        case '/api/pause':
          requestPause(id, b.mode === 'hard' ? 'hard' : 'soft');
          return send(res, 200, { ok: true });
        case '/api/cancel-pause':
          clearControl(id, ['pause']);
          return send(res, 200, { ok: true });
        case '/api/open': {
          if (!/^[\w-]+$/.test(String(id)) || !loadState(id)) return send(res, 404, { error: 'projet introuvable' });
          const args = b.target === 'vscode' ? ['-a', 'Visual Studio Code', wsDir(id)] : [wsDir(id)];
          spawn('open', args, { stdio: 'ignore', detached: true }).unref();
          return send(res, 200, { ok: true });
        }
        case '/api/resume':
          resume(id);
          return send(res, 200, { ok: true });
        case '/api/skip':
          writeControl(id, { skip: true });
          resume(id);
          return send(res, 200, { ok: true });
        case '/api/choose':
          writeControl(id, { choice: Number(b.index) });
          resume(id);
          return send(res, 200, { ok: true });
        case '/api/approve':
          writeControl(id, { approval: { decision: 'approve' } });
          resume(id);
          return send(res, 200, { ok: true });
        case '/api/changes':
          writeControl(id, { approval: { decision: 'changes', feedback: String(b.feedback || '').slice(0, 5000) } });
          resume(id);
          return send(res, 200, { ok: true });
        case '/api/config':
          return send(res, 200, saveConfig(safeConfigPatch(b.config)));
      }
    }
    send(res, 404, { error: 'introuvable' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`;
  console.log(`SaaS Factory → ${url}  (Ctrl+C pour fermer le tableau de bord ; le travail en cours continue)`);
  if (process.platform === 'darwin' && !process.env.NO_OPEN) spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
});
