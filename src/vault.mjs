import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import db, { fts, now } from './db.mjs';
import { readConfig, saveConfig } from './config.mjs';
import { getLead, listProposals } from './commercial.mjs';

const MAX_NOTE_BYTES = 1_500_000;
const MAX_STORED_BODY = 20_000;
const SKIP_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules', '.smart-env']);

/* ---------------- descoberta do cofre ---------------- */

export function detectVault() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const cfgPath = path.join(appData, 'obsidian', 'obsidian.json');
  try {
    const data = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const vaults = Object.values(data.vaults ?? {});
    const chosen = vaults.find((v) => v.open) ?? vaults[0];
    return chosen?.path ? path.resolve(chosen.path) : null;
  } catch {
    return null;
  }
}

export function vaultPath() {
  const cfg = readConfig();
  if (!cfg.vault.enabled) return null;
  const configured = cfg.vault.path?.trim();
  if (configured) return path.resolve(configured);
  return detectVault();
}

export function setVaultPath(dir) {
  if (dir) {
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Pasta não encontrada: ${resolved}`);
    }
    saveConfig({ vault: { path: resolved } });
    return resolved;
  }
  saveConfig({ vault: { path: '' } });
  return detectVault();
}

/* ---------------- leitura e parsing ---------------- */

function walk(dir, out = [], depth = 0) {
  if (depth > 10) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out, depth + 1);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      out.push(full);
    }
  }
  return out;
}

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return { data: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end < 0) return { data: {}, body: text };
  const data = {};
  for (const line of text.slice(3, end).split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (match) data[match[1].toLowerCase()] = match[2].trim();
  }
  return { data, body: text.slice(end + 4) };
}

function parseTags(data, body) {
  const tags = new Set();
  const front = data.tags || data.tag || '';
  for (const item of String(front)
    .replace(/^\[|\]$/g, '')
    .split(/[,\s]+/)) {
    const clean = item.replace(/^#/, '').trim();
    if (clean) tags.add(clean);
  }
  for (const match of body.matchAll(/(^|\s)#([\p{L}\p{N}_/-]{2,})/gu)) tags.add(match[2]);
  return [...tags].slice(0, 30);
}

function parseLinks(body) {
  const links = new Set();
  for (const match of body.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) {
    const target = match[1].trim();
    if (target) links.add(target);
  }
  return [...links].slice(0, 100);
}

function noteTitle(data, body, file) {
  if (data.title) return String(data.title).replace(/^["']|["']$/g, '').slice(0, 160);
  const heading = body.match(/^#\s+(.+)$/m);
  if (heading) return heading[1].trim().slice(0, 160);
  return path.basename(file, '.md');
}

function noteFolder(root, file) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  const parts = rel.split('/');
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
}

function stripMarkdown(text) {
  return text
    .replace(/^---[\s\S]*?---/, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function excerptOf(body, query, size = 420) {
  const plain = stripMarkdown(body);
  if (!plain) return '';
  const terms = String(query)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 2)
    .slice(0, 6);
  const norm = plain
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  let index = -1;
  for (const term of terms) {
    const found = norm.indexOf(term);
    if (found >= 0 && (index < 0 || found < index)) index = found;
  }
  if (index < 0) return plain.slice(0, size) + (plain.length > size ? '…' : '');
  const start = Math.max(0, index - 120);
  return `${start > 0 ? '…' : ''}${plain.slice(start, start + size)}${plain.length > start + size ? '…' : ''}`;
}

/* ---------------- índice ---------------- */

function upsertNote(root, file, stat, force = false) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  const existing = db.prepare('SELECT mtime, size FROM vault_notes WHERE path = ?').get(rel);
  if (!force && existing && existing.mtime === Math.round(stat.mtimeMs) && existing.size === stat.size) {
    return 'skipped';
  }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return 'skipped';
  }
  const { data, body } = parseFrontmatter(text);
  const title = noteTitle(data, body, file);
  const folder = noteFolder(root, file);
  const tags = parseTags(data, body);
  const links = parseLinks(body);
  const storedBody = body.slice(0, MAX_STORED_BODY);
  const stamp = now();

  db.prepare(
    `INSERT INTO vault_notes (path, title, folder, tags, links, mtime, size, body, indexed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET
       title = excluded.title, folder = excluded.folder, tags = excluded.tags, links = excluded.links,
       mtime = excluded.mtime, size = excluded.size, body = excluded.body, indexed_at = excluded.indexed_at`,
  ).run(rel, title, folder, tags.join(', '), links.join(', '), Math.round(stat.mtimeMs), stat.size, storedBody, stamp);

  if (fts.enabled) {
    db.prepare('DELETE FROM vault_fts WHERE path = ?').run(rel);
    db.prepare('INSERT INTO vault_fts (path, title, tags, body) VALUES (?, ?, ?, ?)').run(
      rel,
      title,
      tags.join(' '),
      `${folder} ${storedBody}`,
    );
  }
  return existing ? 'updated' : 'added';
}

export function indexVault({ force = false } = {}) {
  const root = vaultPath();
  if (!root) throw new Error('Nenhum cofre do Obsidian encontrado. Abra o Obsidian ou informe a pasta do cofre.');
  if (!fs.existsSync(root)) throw new Error(`A pasta do cofre não existe: ${root}`);

  const files = walk(root);
  const seen = new Set();
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const file of files) {
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (stat.size > MAX_NOTE_BYTES) continue;
    const rel = path.relative(root, file).split(path.sep).join('/');
    seen.add(rel);
    const result = upsertNote(root, file, stat, force);
    if (result === 'added') added += 1;
    else if (result === 'updated') updated += 1;
    else skipped += 1;
  }

  let removed = 0;
  for (const row of db.prepare('SELECT path FROM vault_notes').all()) {
    if (!seen.has(row.path)) {
      db.prepare('DELETE FROM vault_notes WHERE path = ?').run(row.path);
      if (fts.enabled) db.prepare('DELETE FROM vault_fts WHERE path = ?').run(row.path);
      removed += 1;
    }
  }

  if (force) {
    if (fts.enabled) db.prepare('DELETE FROM vault_fts').run();
    for (const row of db.prepare('SELECT * FROM vault_notes').all()) {
      if (fts.enabled) {
        db.prepare('INSERT INTO vault_fts (path, title, tags, body) VALUES (?, ?, ?, ?)').run(
          row.path,
          row.title,
          row.tags,
          `${row.folder} ${row.body}`,
        );
      }
    }
  }

  const stamp = now();
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('vault_last_index', stamp);
  return { path: root, notes: seen.size, added, updated, skipped, removed, indexedAt: stamp };
}

export function vaultStatus() {
  const root = vaultPath();
  const notes = db.prepare('SELECT COUNT(*) AS n FROM vault_notes').get().n;
  const last = db.prepare("SELECT value FROM settings WHERE key = 'vault_last_index'").get()?.value ?? null;
  const cfg = readConfig();
  return {
    configured: Boolean(root),
    path: root,
    enabled: cfg.vault.enabled,
    context: cfg.vault.context,
    folder: cfg.vault.folder,
    notes,
    lastIndexed: last,
    detected: detectVault(),
    watching: Boolean(watcher && watcherRoot === root),
    lastWatchEvent,
  };
}

/* ---------------- observação em tempo real ---------------- */

let watcher = null;
let watcherRoot = null;
let watchTimer = null;
let lastWatchEvent = null;

export function stopVaultWatcher() {
  if (watchTimer) {
    clearTimeout(watchTimer);
    watchTimer = null;
  }
  if (watcher) {
    try {
      watcher.close();
    } catch {
      /* já fechado */
    }
  }
  watcher = null;
  watcherRoot = null;
}

/** Mantém um watcher no cofre; mudanças em .md disparam indexação incremental. */
export function ensureVaultWatcher() {
  const root = vaultPath();
  if (!root) {
    stopVaultWatcher();
    return false;
  }
  if (watcher && watcherRoot === root) return true;
  stopVaultWatcher();
  try {
    watcher = fs.watch(root, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const name = String(filename).split(path.sep).join('/');
      if (!name.toLowerCase().endsWith('.md')) return;
      lastWatchEvent = now();
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        try {
          indexVault();
        } catch (error) {
          console.warn('[vault] indexação automática falhou:', error.message);
        }
      }, 700);
    });
    watcher.on('error', (error) => {
      console.warn('[vault] watcher encerrado:', error.message);
      stopVaultWatcher();
    });
    watcher.unref?.();
    watcherRoot = root;
    return true;
  } catch (error) {
    console.warn('[vault] não foi possível observar o cofre:', error.message);
    watcher = null;
    watcherRoot = null;
    return false;
  }
}

/* ---------------- busca e contexto ---------------- */

function sanitizeQuery(query) {
  const terms = String(query)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g);
  if (!terms) return null;
  return [...new Set(terms)].slice(0, 8).join(' OR ');
}

export function searchNotes(query, limit = 6) {
  const match = sanitizeQuery(query);
  let rows;
  if (match && fts.enabled) {
    rows = db
      .prepare(
        `SELECT n.* FROM vault_fts f JOIN vault_notes n ON n.path = f.path
         WHERE vault_fts MATCH ? ORDER BY rank LIMIT ?`,
      )
      .all(match, limit);
  } else if (match) {
    const like = `%${String(query).trim()}%`;
    rows = db
      .prepare(
        'SELECT * FROM vault_notes WHERE title LIKE ? OR body LIKE ? OR tags LIKE ? ORDER BY indexed_at DESC LIMIT ?',
      )
      .all(like, like, like, limit);
  } else {
    rows = db.prepare('SELECT * FROM vault_notes ORDER BY indexed_at DESC LIMIT ?').all(limit);
  }
  return rows.map((row) => ({
    path: row.path,
    title: row.title,
    folder: row.folder,
    tags: row.tags ? row.tags.split(', ') : [],
    links: row.links ? row.links.split(', ') : [],
    excerpt: excerptOf(row.body, query),
    updatedAt: new Date(row.mtime).toISOString(),
  }));
}

export function vaultContextBlock(query) {
  const cfg = readConfig();
  if (!cfg.vault.enabled || !cfg.vault.context) return '';
  if (!vaultPath()) return '';
  const notes = searchNotes(query, cfg.vault.maxContextNotes || 3);
  if (!notes.length) return '';
  const lines = notes.map(
    (note) => `- [[${note.title}]] (${note.path}): ${note.excerpt.replace(/\n/g, ' ')}`,
  );
  return `## Notas do Obsidian relevantes\n${lines.join('\n')}\nUse apenas o que estiver nelas; não invente detalhes ausentes.`;
}

export function recentNotes(limit = 12) {
  return db
    .prepare('SELECT path, title, folder, mtime FROM vault_notes ORDER BY mtime DESC LIMIT ?')
    .all(limit)
    .map((row) => ({
      path: row.path,
      title: row.title,
      folder: row.folder,
      updatedAt: new Date(row.mtime).toISOString(),
    }));
}

export function readNote(relativePath) {
  const root = vaultPath();
  if (!root) throw new Error('Cofre não configurado.');
  if (!relativePath) throw new Error('Caminho da nota não informado.');
  const resolved = path.resolve(root, relativePath);
  const rootResolved = path.resolve(root);
  if (!resolved.startsWith(rootResolved + path.sep)) throw new Error('Caminho fora do cofre.');
  if (!fs.existsSync(resolved)) throw new Error('Nota não encontrada.');
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error('O caminho não é um arquivo.');
  if (stat.size > MAX_NOTE_BYTES) throw new Error('Nota muito grande para exibir.');
  return {
    path: relativePath.split(path.sep).join('/'),
    content: fs.readFileSync(resolved, 'utf8'),
    updatedAt: new Date(stat.mtimeMs).toISOString(),
  };
}

/* ---------------- escrita ---------------- */

function safeName(title, fallback = 'Nota') {
  const clean = String(title || fallback)
    .replace(/[\\/:*?"<>|#^[\]]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return clean || fallback;
}

function safeFolder(folder, fallback) {
  const chosen = String(folder || fallback || 'JOCAST')
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .map((part) => safeName(part, 'Pasta'))
    .join('/');
  return chosen || 'JOCAST';
}

export function saveNote({ title, content = '', folder, tags = [], overwrite = false }) {
  const root = vaultPath();
  if (!root) throw new Error('Nenhum cofre do Obsidian configurado.');
  const cfg = readConfig();
  const relFolder = safeFolder(folder, cfg.vault.folder);
  const dir = path.resolve(root, relFolder);
  const rootResolved = path.resolve(root);
  if (dir !== rootResolved && !dir.startsWith(rootResolved + path.sep)) throw new Error('Pasta fora do cofre.');

  fs.mkdirSync(dir, { recursive: true });
  const base = safeName(title);
  let file = path.join(dir, `${base}.md`);
  if (fs.existsSync(file) && !overwrite) {
    file = path.join(dir, `${base} ${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.md`);
  }

  const cleanTags = [...new Set(tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean))];
  const front = [
    '---',
    `created: ${now().slice(0, 10)}`,
    'source: JOCAST',
    cleanTags.length ? `tags: [${cleanTags.join(', ')}]` : 'tags: [jocast]',
    '---',
    '',
    '',
  ].join('\n');

  fs.writeFileSync(file, front + String(content).trim() + '\n', 'utf8');
  const stat = fs.statSync(file);
  upsertNote(root, file, stat, true);
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('vault_last_index', now());
  const rel = path.relative(root, file).split(path.sep).join('/');
  return { path: rel, title: path.basename(file, '.md') };
}

/* ---------------- integrações ---------------- */

export function saveAnalysisToVault(analysisId) {
  const row = db.prepare('SELECT * FROM analyses WHERE id = ?').get(analysisId);
  if (!row) throw new Error('Análise não encontrada.');
  let analysis;
  try {
    analysis = JSON.parse(row.result);
  } catch {
    analysis = { resumo: row.result };
  }
  const fileName = row.file_path ? path.basename(row.file_path) : row.mime || 'Material';
  const lines = [
    `# Análise — ${fileName}`,
    '',
    `**Nota:** ${analysis.notaGeral ?? '—'}/10 · **Nível:** ${analysis.nivel || '—'} · **Pronto para cliente:** ${analysis.prontoParaCliente ? 'sim' : 'não'}`,
    '',
    '## Resumo',
    analysis.resumo || '—',
    '',
  ];
  if (analysis.veredito) lines.push('## Veredito', analysis.veredito, '');
  if (analysis.positivos?.length) {
    lines.push('## Pontos positivos', ...analysis.positivos.map((p) => `- ${p}`), '');
  }
  if (analysis.problemas?.length) {
    lines.push(
      '## Problemas',
      ...analysis.problemas.map((p) => `- **${p.problema}**${p.porque ? ` — ${p.porque}` : ''}`),
      '',
    );
  }
  if (analysis.melhorias?.length) {
    lines.push('## Melhorias obrigatórias', ...analysis.melhorias.map((p) => `- ${p}`), '');
  }
  if (analysis.sugestoes?.length) {
    lines.push('## Sugestões práticas', ...analysis.sugestoes.map((p) => `- ${p}`), '');
  }
  if (analysis.proximosPassos?.length) {
    lines.push('## Próximos passos', ...analysis.proximosPassos.map((p) => `- ${p}`), '');
  }
  lines.push('---', `Gerado pelo JOCAST em ${now().slice(0, 10)}.`);

  return saveNote({
    title: `Análise — ${fileName}`,
    content: lines.join('\n'),
    folder: 'JOCAST/Análises',
    tags: ['jocast', 'analise', row.kind || 'material'],
  });
}

export function saveAnswerToVault({ text, question = '' }) {
  if (!text || !String(text).trim()) throw new Error('Resposta vazia.');
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const body = [question ? `> Pergunta: ${question}\n` : '', String(text).trim()].join('\n').trim();
  return saveNote({
    title: `JOCAST — ${stamp}`,
    content: `# Resposta do JOCAST\n\n${body}`,
    folder: 'JOCAST/Respostas',
    tags: ['jocast'],
  });
}

export function saveConversationToVault(conversationId) {
  if (!conversationId) throw new Error('Conversa não informada.');
  const conversation = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
  if (!conversation) throw new Error('Conversa não encontrada.');
  const messages = db
    .prepare('SELECT role, content, meta FROM messages WHERE conversation_id = ? ORDER BY created_at')
    .all(conversationId);
  if (!messages.length) throw new Error('Conversa vazia.');

  const lines = [`# ${conversation.title || 'Conversa'}`, '', `Registrada em ${now().slice(0, 10)}.`, ''];
  for (const message of messages) {
    if (message.role === 'system') continue;
    const who = message.role === 'user' ? 'Você' : 'JOCAST';
    let model = '';
    try {
      const meta = message.meta ? JSON.parse(message.meta) : null;
      if (meta?.model) model = ` (${meta.provider ? `${meta.provider} · ` : ''}${meta.model})`;
    } catch {
      /* meta antiga sem JSON */
    }
    lines.push(`## ${who}${model}`, '', String(message.content).trim(), '');
  }
  lines.push('---', 'Salvo pelo JOCAST no Obsidian.');

  return saveNote({
    title: `Conversa — ${conversation.title || new Date().toISOString().slice(0, 10)}`,
    content: lines.join('\n'),
    folder: 'JOCAST/Conversas',
    tags: ['jocast', 'conversa'],
  });
}

/* ---------------- modelos comerciais ---------------- */

const TEMPLATE_TYPES = {
  proposta: { label: 'Proposta', folder: 'JOCAST/Comercial/Propostas' },
  followup: { label: 'Follow-up', folder: 'JOCAST/Comercial/Follow-ups' },
  posvenda: { label: 'Pós-venda', folder: 'JOCAST/Comercial/Pós-venda' },
};

function filled(value, fallback) {
  const clean = String(value ?? '').trim();
  return clean || fallback;
}

function brl(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Gera um rascunho de nota comercial a partir de dados reais do lead/proposta.
 * Campos ausentes viram marcadores [entre colchetes] — nunca são inventados.
 */
export function generateCommercialTemplate({ type = 'proposta', leadId = null, notes = '' } = {}) {
  const meta = TEMPLATE_TYPES[type];
  if (!meta) throw new Error('Tipo de modelo inválido. Use proposta, followup ou posvenda.');

  const cfg = readConfig();
  const profile = cfg.profile ?? {};
  const lead = leadId ? getLead(leadId) : null;
  if (leadId && !lead) throw new Error('Lead não encontrado.');

  const company = lead ? filled(lead.company, filled(lead.name, '[empresa]')) : '[empresa]';
  const contact = lead ? filled(lead.name, '[contato]') : '[contato]';
  const who = filled(profile.name, '[seu nome]');
  const offer = filled(profile.offer, '[sua oferta]');
  const today = now().slice(0, 10);
  const extra = String(notes ?? '').trim();
  const proposal = lead
    ? listProposals().find((p) => p.lead_id === lead.id && p.amount != null)
    : null;

  const contextLines = [];
  if (lead?.segment) contextLines.push(`- Segmento: ${lead.segment}`);
  if (lead?.website) contextLines.push(`- Site: ${lead.website}`);
  if (lead?.email) contextLines.push(`- E-mail: ${lead.email}`);
  if (lead?.phone) contextLines.push(`- Telefone: ${lead.phone}`);
  if (lead?.source) contextLines.push(`- Origem: ${lead.source}`);
  if (lead?.notes) contextLines.push(`- Observações do cadastro: ${lead.notes}`);

  let title;
  let body;

  if (type === 'proposta') {
    title = `Proposta — ${company}`;
    body = [
      `# Proposta comercial — ${company}`,
      '',
      `**Cliente:** ${company}`,
      `**Contato:** ${contact}`,
      `**Preparado por:** ${who}`,
      `**Data:** ${today}`,
      `**Validade:** [definir prazo de validade]`,
      '',
      '## Contexto',
      contextLines.length ? contextLines.join('\n') : '- [descrever a necessidade confirmada com o cliente]',
      '',
      '## Objetivo',
      `[Descrever em 2–3 linhas o resultado que o cliente quer alcançar com ${offer}.]`,
      '',
      '## Escopo proposto',
      `- ${offer}`,
      '- [entregável 1 — confirmar com o cliente]',
      '- [entregável 2 — confirmar com o cliente]',
      '',
      '## Prazo',
      '[definir prazo e marcos de entrega]',
      '',
      '## Investimento',
      proposal
        ? `${brl(proposal.amount)} — valor registrado na proposta "${proposal.title}".`
        : 'R$ [definir valor] — não informar sem calcular custo e margem.',
      '',
      'Condições: [definir entrada, parcelas e forma de pagamento]',
      '',
      '## Não incluído',
      '- [listar o que fica fora do escopo para evitar expectativa errada]',
      '',
      '## Próximo passo',
      '- [propor uma ação concreta: aprovação, reunião ou início]',
      '',
      extra ? `## Observações internas\n${extra}` : '',
      '',
      '---',
      '_Rascunho gerado pelo JOCAST. Revise todos os campos entre colchetes antes de enviar._',
    ]
      .filter((line) => line !== null)
      .join('\n');
  } else if (type === 'followup') {
    title = `Follow-up — ${company}`;
    body = [
      `# Follow-up — ${company}`,
      '',
      `**Contato:** ${contact}`,
      `**Data:** ${today}`,
      '',
      '## Situação',
      contextLines.length ? contextLines.join('\n') : '- [registrar o último contato e o que ficou combinado]',
      '',
      '## Mensagem sugerida',
      '',
      `Olá, ${contact}! Tudo bem?`,
      '',
      `Retomando nossa conversa sobre ${offer}: [resumir em uma frase o que foi discutido].`,
      '',
      '[Fazer uma pergunta objetiva que ajude o cliente a decidir — sem pressão.]',
      '',
      `Fico à disposição. — ${who}`,
      '',
      '## Lembretes',
      '- [ ] Confirmar se o cliente respondeu',
      '- [ ] Registrar a resposta no cadastro do lead',
      '- [ ] Agendar próximo contato se não houver resposta',
      '',
      extra ? `## Observações internas\n${extra}` : '',
      '',
      '---',
      '_Rascunho gerado pelo JOCAST. Nada é enviado automaticamente: copie, revise e envie você mesmo._',
    ]
      .filter((line) => line !== null)
      .join('\n');
  } else {
    title = `Pós-venda — ${company}`;
    body = [
      `# Pós-venda — ${company}`,
      '',
      `**Contato:** ${contact}`,
      `**Data:** ${today}`,
      '',
      '## Entrega',
      `- Oferta contratada: ${offer}`,
      '- [registrar data de entrega e arquivos enviados]',
      '',
      '## Checklist de acompanhamento',
      '- [ ] Confirmar que o cliente recebeu e conseguiu abrir os arquivos',
      '- [ ] Perguntar o que funcionou bem',
      '- [ ] Registrar qualquer ajuste solicitado',
      '- [ ] Pedir depoimento ou autorização de portfólio (somente se o cliente estiver satisfeito)',
      '- [ ] Avaliar oportunidade de manutenção ou novo projeto',
      '',
      '## Mensagem sugerida',
      '',
      `Olá, ${contact}! Passando para confirmar se você recebeu [entregável] e se está tudo funcionando como esperado.`,
      '',
      'Se precisar de qualquer ajuste, me diga. E se fizer sentido, posso te mostrar como seria [próximo passo opcional].',
      '',
      `Obrigado pela confiança. — ${who}`,
      '',
      extra ? `## Observações internas\n${extra}` : '',
      '',
      '---',
      '_Rascunho gerado pelo JOCAST. Revise antes de enviar._',
    ]
      .filter((line) => line !== null)
      .join('\n');
  }

  const tags = ['jocast', 'comercial', type];
  if (lead?.segment) tags.push(lead.segment);
  return saveNote({
    title,
    content: body,
    folder: meta.folder,
    tags,
  });
}
