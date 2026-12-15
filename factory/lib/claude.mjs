// Lance Claude Code en mode non interactif (claude -p) et lit le flux stream-json :
// - capture l'identifiant de session (pour reprendre après une pause),
// - capture les événements de limite d'usage (rate_limit_event : statut, utilisation, réinitialisation),
// - permet d'arrêter proprement le processus (pause immédiate).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ensureDir, RUNS, readJSON, writeJSON, now } from './util.mjs';

export const USAGE_FILE = path.join(RUNS, 'usage.json');

const LIMIT_TEXT = /(usage limit|limit reached|rate[ _-]?limit|hit your limit|out of (extra )?usage|weekly limit|session limit)/i;

let currentChild = null;

export function killCurrentClaude(signal = 'SIGTERM') {
  if (!currentChild) return false;
  try {
    process.kill(-currentChild.pid, signal); // tout le groupe de processus
  } catch {
    try {
      currentChild.kill(signal);
    } catch {}
  }
  return true;
}

function normPct(u) {
  if (typeof u !== 'number' || Number.isNaN(u)) return null;
  // Le type officiel ne précise pas l'échelle : on accepte 0-1 ou 0-100.
  return u <= 1 ? Math.round(u * 1000) / 10 : Math.round(u * 10) / 10;
}

function normReset(r) {
  if (!r) return null;
  if (typeof r === 'number') return new Date(r < 1e12 ? r * 1000 : r).toISOString();
  const d = new Date(r);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function recordRateLimit(info) {
  const usage = readJSON(USAGE_FILE, {});
  const type = info.rateLimitType || 'unknown';
  const entry = (w) => ({ status: w.status, pct: normPct(w.utilization), resetsAt: normReset(w.resetsAt), at: now() });
  usage[type] = entry(info);
  // Les pourcentages arrivent dans unifiedWindows (5 h et semaine), pas à la racine de l'événement.
  for (const [k, w] of Object.entries(info.unifiedWindows || {})) usage[k] = entry(w);
  usage.updatedAt = now();
  writeJSON(USAGE_FILE, usage);
  return usage[type];
}

export function readUsage() {
  return readJSON(USAGE_FILE, {});
}

const MONTHS = { jan: 'janv.', feb: 'févr.', mar: 'mars', apr: 'avr.', may: 'mai', jun: 'juin', jul: 'juil.', aug: 'août', sep: 'sept.', oct: 'oct.', nov: 'nov.', dec: 'déc.' };

function frenchReset(text) {
  const m = /^(\w{3})\w* (\d+)(?:,? \d{4})? at (\d+)(?::(\d+))?\s*(am|pm)/i.exec(text.trim());
  if (!m) return text.trim();
  const h = (Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0);
  return `${m[2]} ${MONTHS[m[1].toLowerCase()] || m[1]} à ${h} h ${m[4] || '00'}`;
}

// Lit la sortie de « claude -p /usage » : « Current session: 23% used · resets Nov 2 at 6:59pm (Europe/Paris) ».
export function parseUsageText(text) {
  const read = (label) => {
    const m = new RegExp(`${label}[^:\\n]*:\\s*(\\d+(?:\\.\\d+)?)% used(?:\\s*·\\s*resets ([^\\n(]+))?`, 'i').exec(text);
    return m ? { pct: Number(m[1]), resetsLabel: m[2] ? frenchReset(m[2]) : null } : null;
  };
  const out = {};
  const five = read('Current session');
  const week = read('Current week');
  if (five) out.five_hour = five;
  if (week) out.seven_day = week;
  return out;
}

/**
 * @param {object} o
 * @param {string} o.bin            binaire claude
 * @param {string} o.cwd            dossier de travail
 * @param {string} o.prompt         consigne de l'étape
 * @param {string} [o.systemFile]   fichier ajouté au prompt système (rôle + standards)
 * @param {string} [o.model]
 * @param {string} [o.fallbackModel]
 * @param {number} [o.maxTurns]
 * @param {string} [o.resume]       id de session à reprendre
 * @param {string} [o.permissionMode]
 * @param {string[]} [o.disallowed]
 * @param {string[]} [o.extraArgs]
 * @param {string} o.logFile        journal brut de l'étape
 * @param {string} [o.name]
 * @param {(id: string) => void} [o.onSession] appelé dès que l'id de session est connu
 */
export function runClaude(o) {
  ensureDir(path.dirname(o.logFile));
  const args = ['-p', o.prompt, '--output-format', 'stream-json', '--verbose'];
  if (o.resume) args.push('--resume', o.resume);
  if (o.systemFile && !o.resume) args.push('--append-system-prompt-file', o.systemFile);
  if (o.model) args.push('--model', o.model);
  if (o.fallbackModel && o.fallbackModel !== o.model) args.push('--fallback-model', o.fallbackModel);
  if (o.maxTurns) args.push('--max-turns', String(o.maxTurns));
  if (o.permissionMode) args.push('--permission-mode', o.permissionMode);
  if (o.name) args.push('--name', o.name);
  if (o.disallowed?.length) args.push('--disallowedTools', ...o.disallowed);
  if (o.extraArgs?.length) args.push(...o.extraArgs);

  const log = fs.createWriteStream(o.logFile, { flags: 'a' });
  log.write(`\n===== ${now()} claude ${o.resume ? '(reprise ' + o.resume + ')' : ''}\n`);

  return new Promise((resolve) => {
    const res = {
      code: null,
      sessionId: o.resume || null,
      result: '',
      isError: false,
      subtype: null,
      costUsd: 0,
      turns: 0,
      limitHit: false,
      resetsAt: null,
      killed: false,
      spawnError: null,
    };

    let child;
    try {
      child = spawn(o.bin, args, {
        cwd: o.cwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, FORCE_COLOR: '0' },
      });
    } catch (e) {
      res.spawnError = String(e);
      return resolve(res);
    }
    currentChild = child;

    let buf = '';
    const handleLine = (line) => {
      if (!line.trim()) return;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        log.write(line + '\n');
        if (LIMIT_TEXT.test(line)) res.limitHit = true;
        return;
      }
      if (ev.session_id && ev.session_id !== res.sessionId) {
        res.sessionId = ev.session_id;
        o.onSession?.(ev.session_id);
      }
      if (ev.type === 'rate_limit_event' && ev.rate_limit_info) {
        const r = recordRateLimit(ev.rate_limit_info);
        log.write(`[limite] ${ev.rate_limit_info.rateLimitType}: ${ev.rate_limit_info.status} ${r.pct ?? '?'}%\n`);
        if (ev.rate_limit_info.status === 'rejected') {
          res.limitHit = true;
          res.resetsAt = r.resetsAt;
        }
        return;
      }
      if (ev.type === 'assistant' && ev.message?.content) {
        for (const c of ev.message.content) {
          if (c.type === 'text') log.write(`\n${c.text}\n`);
          if (c.type === 'tool_use') log.write(`  → ${c.name} ${JSON.stringify(c.input).slice(0, 300)}\n`);
        }
        return;
      }
      if (ev.type === 'result') {
        res.result = ev.result || (ev.errors || []).join('\n');
        res.isError = !!ev.is_error;
        res.subtype = ev.subtype;
        res.costUsd = ev.total_cost_usd || 0;
        res.turns = ev.num_turns || 0;
        if (res.isError && LIMIT_TEXT.test(res.result)) res.limitHit = true;
        log.write(`\n[résultat] ${ev.subtype} erreur=${res.isError} tours=${res.turns} coût-estimé=$${res.costUsd}\n`);
      }
    };

    child.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.stderr.on('data', (d) => {
      const t = d.toString();
      log.write(t);
      if (LIMIT_TEXT.test(t)) res.limitHit = true;
    });
    child.on('error', (e) => {
      res.spawnError = String(e);
    });
    child.on('close', (code, signal) => {
      if (buf) handleLine(buf);
      currentChild = null;
      res.code = code;
      res.killed = !!signal;
      log.end();
      resolve(res);
    });
  });
}
