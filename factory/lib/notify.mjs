// Notifications : macOS (osascript) + historique lu par le tableau de bord.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readJSON, writeJSON, now, has } from './util.mjs';

let canNotify = null;

export function notify(runDir, title, message, cfg) {
  const file = path.join(runDir, 'notifications.json');
  const list = readJSON(file, []);
  list.push({ at: now(), title, message });
  writeJSON(file, list.slice(-50));

  if (cfg?.notifications?.macos === false) return;
  if (canNotify === null) canNotify = process.platform === 'darwin' && has('osascript');
  if (!canNotify) return;
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').slice(0, 200);
  try {
    spawn('osascript', ['-e', `display notification "${esc(message)}" with title "SaaS Factory" subtitle "${esc(title)}" sound name "Glass"`], {
      stdio: 'ignore',
      detached: true,
    }).unref();
  } catch {}
}
