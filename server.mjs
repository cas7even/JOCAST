import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ROOT, publicConfig, saveConfig, readConfig } from './src/config.mjs';
import { respond, createConversation, listConversations, getConversation, listMessages } from './src/core.mjs';
import { addMemory, listMemories, updateMemory, deleteMemory, searchMemory } from './src/memory.mjs';
import { synthesize, listVoices } from './src/voice.mjs';
import { analyzeFile, analyzeSite, listAnalyses, getAnalysis, compareAnalyses } from './src/analysis.mjs';
import * as vault from './src/vault.mjs';
import { ProviderError, transcribe } from './src/providers.mjs';
import * as commercial from './src/commercial.mjs';

const PORT = Number(process.env.JOCAST_PORT || 3210);
const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = 70 * 1024 * 1024; // uploads em base64

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function fail(res, status, message, extra = {}) {
  sendJson(res, status, { error: message, ...extra });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Envio muito grande (máx. 70 MB).'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('JSON inválido.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return fail(res, 403, 'Acesso negado.');
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return fail(res, 404, 'Não encontrado.');
    const ext = path.extname(file).toLowerCase();
    const mime =
      {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.ico': 'image/x-icon',
        '.woff2': 'font/woff2',
      }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch {
    fail(res, 404, 'Não encontrado.');
  }
}

const routes = [
  ['GET', /^\/api\/health$/, async () => ({ ok: true, name: 'JOCAST', version: '0.1.0', time: new Date().toISOString() })],

  ['GET', /^\/api\/state$/, async () => ({
    config: publicConfig(),
    conversations: listConversations(),
    dashboard: commercial.dashboard(),
    analyses: listAnalyses(8),
  })],

  ['POST', /^\/api\/config$/, async ({ body }) => {
    if (!body || typeof body !== 'object') throw Object.assign(new Error('Corpo inválido.'), { status: 400 });
    saveConfig(body);
    return publicConfig();
  }],

  ['POST', /^\/api\/env$/, async ({ body }) => {
    const allowed = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY'];
    const envFile = path.join(ROOT, '.env');
    const existing = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
    const lines = existing.split(/\r?\n/);
    const map = new Map();
    for (const line of lines) {
      const m = line.match(/^([A-Z0-9_]+)\s*=/);
      if (m) map.set(m[1], line);
    }
    for (const key of allowed) {
      const value = typeof body[key] === 'string' ? body[key].trim() : '';
      if (!value) continue;
      if (!/^[A-Za-z0-9_\-.:]+$/.test(value)) throw Object.assign(new Error(`Valor inválido para ${key}.`), { status: 400 });
      map.set(key, `${key}=${value}`);
      process.env[key] = value;
    }
    for (const key of allowed) {
      if (body[`clear_${key}`]) {
        map.delete(key);
        delete process.env[key];
      }
    }
    const kept = lines.filter((line) => !/^([A-Z0-9_]+)\s*=/.test(line));
    fs.writeFileSync(envFile, [...kept.filter((l, i) => l.trim() || i === 0), ...map.values()].join('\n') + '\n', 'utf8');
    return publicConfig().providers;
  }],

  /* ------- Conversa ------- */
  ['POST', /^\/api\/chat$/, async ({ body }) => {
    if (!body.message) throw Object.assign(new Error('Mensagem vazia.'), { status: 400 });
    return respond({ conversationId: body.conversationId, message: body.message, images: body.images ?? [] });
  }],

  ['GET', /^\/api\/conversations$/, async () => listConversations()],
  ['POST', /^\/api\/conversations$/, async ({ body }) => createConversation(body.title)],
  ['GET', /^\/api\/conversations\/([\w-]+)$/, async ({ params }) => {
    const conversation = getConversation(params[0]);
    if (!conversation) throw Object.assign(new Error('Conversa não encontrada.'), { status: 404 });
    return { conversation, messages: listMessages(conversation.id) };
  }],

  /* ------- Memória ------- */
  ['GET', /^\/api\/memories$/, async ({ query }) => listMemories({ kind: query.get('kind') || undefined })],
  ['POST', /^\/api\/memories$/, async ({ body }) => addMemory(body)],
  ['POST', /^\/api\/memories\/search$/, async ({ body }) => searchMemory(body.query ?? '')],
  ['PATCH', /^\/api\/memories\/([\w-]+)$/, async ({ params, body }) => updateMemory(params[0], body)],
  ['DELETE', /^\/api\/memories\/([\w-]+)$/, async ({ params }) => {
    deleteMemory(params[0]);
    return { removed: true };
  }],

  /* ------- Voz ------- */
  ['POST', /^\/api\/voice$/, async ({ body }) => {
    if (!body.text) throw Object.assign(new Error('Texto vazio.'), { status: 400 });
    const audio = await synthesize(body.text, { voice: body.voice, rate: body.rate });
    return { base64: audio.buffer.toString('base64'), mime: audio.mime, voice: audio.voice };
  }],
  ['GET', /^\/api\/voices$/, async () => listVoices('pt-BR')],
  ['POST', /^\/api\/transcribe$/, async ({ body }) => {
    if (!body.base64) throw Object.assign(new Error('Áudio vazio.'), { status: 400 });
    return transcribe({ base64: body.base64, mime: body.mime || 'audio/wav', language: body.language || 'pt' });
  }],

  /* ------- Análise ------- */
  ['POST', /^\/api\/analysis\/file$/, async ({ body }) => analyzeFile(body)],
  ['POST', /^\/api\/analysis\/site$/, async ({ body }) => analyzeSite(body)],
  ['GET', /^\/api\/analyses$/, async ({ query }) => listAnalyses(Number(query.get('limit')) || 50)],
  ['GET', /^\/api\/analyses\/compare$/, async ({ query }) => compareAnalyses(query.get('a'), query.get('b'))],
  ['GET', /^\/api\/analyses\/([\w-]+)$/, async ({ params }) => {
    const analysis = getAnalysis(params[0]);
    if (!analysis) throw Object.assign(new Error('Análise não encontrada.'), { status: 404 });
    return analysis;
  }],

  /* ------- Obsidian ------- */
  ['GET', /^\/api\/vault\/status$/, async () => vault.vaultStatus()],
  ['POST', /^\/api\/vault\/index$/, async () => vault.indexVault({ force: true })],
  ['GET', /^\/api\/vault\/search$/, async ({ query }) => vault.searchNotes(query.get('q') ?? '', Number(query.get('limit')) || 8)],
  ['GET', /^\/api\/vault\/recent$/, async ({ query }) => vault.recentNotes(Number(query.get('limit')) || 12)],
  ['GET', /^\/api\/vault\/note$/, async ({ query }) => vault.readNote(query.get('path'))],
  ['POST', /^\/api\/vault\/note$/, async ({ body }) => vault.saveNote(body)],
  ['POST', /^\/api\/vault\/analysis$/, async ({ body }) => vault.saveAnalysisToVault(body.analysisId)],
  ['POST', /^\/api\/vault\/answer$/, async ({ body }) => vault.saveAnswerToVault(body)],
  ['POST', /^\/api\/vault\/conversation$/, async ({ body }) => vault.saveConversationToVault(body.conversationId)],
  ['POST', /^\/api\/vault\/template$/, async ({ body }) => vault.generateCommercialTemplate(body)],
  ['POST', /^\/api\/vault\/config$/, async ({ body }) => {
    if (body.path !== undefined) vault.setVaultPath(body.path);
    const patch = {};
    if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
    if (body.context !== undefined) patch.context = Boolean(body.context);
    if (body.folder) patch.folder = String(body.folder);
    if (Object.keys(patch).length) saveConfig({ vault: patch });
    vault.ensureVaultWatcher();
    return vault.vaultStatus();
  }],

  /* ------- Comercial ------- */
  ['GET', /^\/api\/dashboard$/, async () => commercial.dashboard()],

  ['GET', /^\/api\/opportunities$/, async () => commercial.listOpportunities()],
  ['POST', /^\/api\/opportunities$/, async ({ body }) => commercial.createOpportunity(body)],
  ['PATCH', /^\/api\/opportunities\/([\w-]+)$/, async ({ params, body }) => commercial.updateOpportunity(params[0], body)],
  ['DELETE', /^\/api\/opportunities\/([\w-]+)$/, async ({ params }) => commercial.deleteOpportunity(params[0])],

  ['GET', /^\/api\/leads$/, async () => commercial.listLeads()],
  ['POST', /^\/api\/leads$/, async ({ body }) => commercial.createLead(body)],
  ['PATCH', /^\/api\/leads\/([\w-]+)$/, async ({ params, body }) => commercial.updateLead(params[0], body)],
  ['DELETE', /^\/api\/leads\/([\w-]+)$/, async ({ params }) => commercial.deleteLead(params[0])],

  ['GET', /^\/api\/proposals$/, async () => commercial.listProposals()],
  ['POST', /^\/api\/proposals$/, async ({ body }) => commercial.createProposal(body)],
  ['PATCH', /^\/api\/proposals\/([\w-]+)$/, async ({ params, body }) => commercial.updateProposal(params[0], body)],
  ['DELETE', /^\/api\/proposals\/([\w-]+)$/, async ({ params }) => commercial.deleteProposal(params[0])],

  ['GET', /^\/api\/transactions$/, async () => commercial.listTransactions()],
  ['POST', /^\/api\/transactions$/, async ({ body }) => commercial.createTransaction(body)],
  ['DELETE', /^\/api\/transactions\/([\w-]+)$/, async ({ params }) => commercial.deleteTransaction(params[0])],

  ['GET', /^\/api\/goals$/, async () => commercial.listGoals()],
  ['POST', /^\/api\/goals$/, async ({ body }) => commercial.createGoal(body)],
  ['PATCH', /^\/api\/goals\/([\w-]+)$/, async ({ params, body }) => commercial.updateGoal(params[0], body)],
  ['DELETE', /^\/api\/goals\/([\w-]+)$/, async ({ params }) => commercial.deleteGoal(params[0])],
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type',
    });
    return res.end();
  }

  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  for (const [method, pattern, handler] of routes) {
    if (method !== req.method) continue;
    const match = pathname.match(pattern);
    if (!match) continue;
    try {
      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : {};
      const result = await handler({ params: match.slice(1), body, query: url.searchParams });
      return sendJson(res, 200, result ?? { ok: true });
    } catch (error) {
      const status =
        error.status || (error instanceof ProviderError ? error.status : pathname.startsWith('/api/vault/') ? 400 : 500);
      if (status >= 500) console.error(`[api] ${req.method} ${pathname}:`, error);
      return fail(res, status, error.message || 'Erro interno.', { code: error.code });
    }
  }

  return fail(res, 404, 'Rota não encontrada.');
});

server.listen(PORT, '127.0.0.1', () => {
  const cfg = readConfig();
  const providers = publicConfig().providers.filter((p) => p.configured).map((p) => p.name);
  console.log(`JOCAST rodando em http://127.0.0.1:${PORT}`);
  console.log(`Cérebro: ${cfg.roles.brain} | Provedores com chave: ${providers.length ? providers.join(', ') : 'nenhum'}`);
  if (!providers.length) console.log('Aviso: nenhuma chave configurada. Copie .env.example para .env e preencha.');
  try {
    const status = vault.vaultStatus();
    if (status.configured) {
      const result = vault.indexVault();
      if (result.added || result.updated || result.removed) {
        console.log(`Cofre: ${result.notes} nota(s) · +${result.added} ~${result.updated} -${result.removed}`);
      }
      const watching = vault.ensureVaultWatcher();
      console.log(`Cofre: ${status.path} · ${watching ? 'índice em tempo real ativo' : 'indexação manual'}`);
    }
  } catch (error) {
    console.warn(`Cofre: não indexado (${error.message})`);
  }
});
