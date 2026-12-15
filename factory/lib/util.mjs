// Utilitaires communs : chemins, JSON atomique, logs, git, exécution de commandes.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FACTORY = path.join(ROOT, 'factory');
export const RUNS = path.join(ROOT, 'runs');

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Écriture atomique : on écrit un fichier temporaire puis on renomme.
export function writeJSON(file, data) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function readText(file, fallback = '') {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
}

export function now() {
  return new Date().toISOString();
}

export function slugify(s) {
  return String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'saas';
}

export function newRunId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function appendLog(runDir, line) {
  ensureDir(path.join(runDir, 'logs'));
  const msg = `[${new Date().toLocaleString('fr-FR')}] ${line}\n`;
  fs.appendFileSync(path.join(runDir, 'logs', 'factory.log'), msg);
}

export function tail(file, lines = 80) {
  const t = readText(file);
  return t.split('\n').slice(-lines).join('\n');
}

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, ...opts });
  return { code: r.status ?? 1, out: (r.stdout || '') + (r.stderr || ''), error: r.error };
}

// Commande shell complète (pour les vérifications type "npm run check").
export function shell(command, cwd, timeoutMs = 20 * 60 * 1000) {
  const r = spawnSync('/bin/bash', ['-lc', command], {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 50 * 1024 * 1024,
  });
  return { code: r.status ?? 1, out: ((r.stdout || '') + (r.stderr || '')).slice(-12000) };
}

export function has(bin) {
  return sh('/bin/bash', ['-lc', `command -v ${bin}`]).code === 0;
}

export const git = {
  init(dir) {
    if (!fs.existsSync(path.join(dir, '.git'))) {
      sh('git', ['init', '-q'], { cwd: dir });
      sh('git', ['checkout', '-q', '-b', 'main'], { cwd: dir });
    }
  },
  commit(dir, message) {
    sh('git', ['add', '-A'], { cwd: dir });
    const r = sh(
      'git',
      ['-c', 'user.name=SaaS Factory', '-c', 'user.email=factory@localhost', 'commit', '-q', '--allow-empty', '-m', message],
      { cwd: dir },
    );
    return r.code === 0;
  },
  head(dir) {
    return sh('git', ['rev-parse', 'HEAD'], { cwd: dir }).out.trim();
  },
  diffStat(dir, from) {
    return sh('git', ['diff', '--stat', `${from}..HEAD`], { cwd: dir }).out.slice(-4000);
  },
};

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
