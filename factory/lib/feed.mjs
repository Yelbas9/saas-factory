// Traduit le journal brut d'une étape (voir claude.mjs) en fil d'activité lisible.
const VERBS = {
  Read: 'Lit', Write: 'Écrit', Edit: 'Modifie', MultiEdit: 'Modifie', NotebookEdit: 'Modifie',
  Grep: 'Cherche', Glob: 'Cherche', WebSearch: 'Web', WebFetch: 'Web', Bash: 'Commande',
  Task: 'Délègue', Agent: 'Délègue', Skill: 'Compétence', TodoWrite: 'Planifie',
};

// L'entrée de l'outil est du JSON tronqué à 300 caractères : on extrait le champ sans le parser.
function field(json, name) {
  const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)`).exec(json);
  return m ? m[1].replace(/\\n/g, '\n').replace(/\\(["\\])/g, '$1') : null;
}

function describe(tool, json, ws) {
  const rel = (s) => (ws ? s.split(`${ws}/`).join('') : s);
  const file = field(json, 'file_path') || field(json, 'notebook_path');
  if (file) return rel(file);
  const text = field(json, 'description') || field(json, 'query') || field(json, 'url') || field(json, 'pattern') || field(json, 'skill');
  if (text) return rel(text);
  const cmd = field(json, 'command');
  if (cmd) return rel(cmd).replace(/^cd [^&]+&&\s*/, '').split('\n')[0].slice(0, 140);
  return tool === 'TodoWrite' ? 'Met à jour sa liste de tâches' : tool;
}

export function logToFeed(raw, ws) {
  const feed = [];
  let para = [];
  const flush = () => {
    if (para.length) feed.push({ kind: 'text', text: para.join(' ').slice(0, 600) });
    para = [];
  };
  for (const line of String(raw).split('\n')) {
    const tool = /^ {2}→ (\S+) (.*)$/.exec(line);
    const session = /^===== (\S+) claude ?(\(reprise)?/.exec(line);
    const result = /^\[résultat\] (\S+) erreur=(\w+) tours=(\d+)/.exec(line);
    if (tool) {
      flush();
      const text = describe(tool[1], tool[2], ws);
      const written = tool[1] === 'Bash' && /^cat >+ ?(\S+)/.exec(text);
      if (written) feed.push({ kind: 'action', verb: 'Écrit', text: written[1] });
      else feed.push({ kind: 'action', verb: VERBS[tool[1]] || tool[1], text });
    } else if (session) {
      flush();
      feed.push({ kind: 'session', at: session[1], resumed: !!session[2] });
    } else if (result) {
      flush();
      feed.push({ kind: 'result', ok: result[2] === 'false', subtype: result[1], turns: Number(result[3]) });
    } else if (line.startsWith('[limite]') || !line.trim()) {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return feed;
}
