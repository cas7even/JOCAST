import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.mjs';

const PORT = 3299;
const DATA = path.join(ROOT, 'data', `smoke-${Date.now()}`);
fs.mkdirSync(DATA, { recursive: true });

const server = spawn(process.execPath, ['server.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env,
    JOCAST_PORT: String(PORT),
    JOCAST_DATA: DATA,
    GEMINI_API_KEY: '',
    GROQ_API_KEY: '',
    OPENROUTER_API_KEY: '',
  },
  stdio: 'ignore',
  windowsHide: true,
});

const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(method, pathname, body) {
  const res = await fetch(base + pathname, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  let up = false;
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) {
        up = true;
        break;
      }
    } catch {
      /* subindo */
    }
    await sleep(250);
  }
  check('servidor sobe', up);
  if (!up) return;

  const health = await call('GET', '/api/health');
  check('health', health.data.name === 'JOCAST');

  const state = await call('GET', '/api/state');
  check('state traz config', Array.isArray(state.data.config?.providers));
  check('state traz funil', Array.isArray(state.data.dashboard?.funil) && state.data.dashboard.funil.length === 6);
  const profileSaved = await call('POST', '/api/config', {
    profile: { name: 'Victor', business: 'design de identidade visual', tone: 'direto' },
  });
  check('salva perfil do negócio', profileSaved.data.profile?.name === 'Victor' && profileSaved.data.profile?.tone === 'direto');

  const goal = await call('POST', '/api/goals', { title: 'Meta teste', metric: 'vendas', target: 4, current: 2, unit: 'un' });
  check('cria meta', goal.status === 200 && goal.data.current === 2 && goal.data.target === 4);
  const patchedGoal = await call('PATCH', `/api/goals/${goal.data.id}`, { current: 4 });
  check('atualiza meta', patchedGoal.data.current === 4);

  const lead = await call('POST', '/api/leads', { name: 'Lead teste', status: 'interessado' });
  check('cria lead', lead.status === 200 && lead.data.status === 'interessado');
  await call('PATCH', `/api/leads/${lead.data.id}`, { status: 'proposta' });
  const dash = await call('GET', '/api/dashboard');
  const propostaStage = dash.data.funil.find((f) => f.status === 'proposta');
  check('funil reflete estágio', propostaStage?.count === 1);

  const tx = await call('POST', '/api/transactions', { kind: 'receita', amount: 1500, description: 'teste' });
  check('lança receita', tx.data.amount === 1500);
  const dash2 = await call('GET', '/api/dashboard');
  check('receita entra no total', dash2.data.totais.receitas === 1500 && dash2.data.totais.lucro === 1500);

  const proposal = await call('POST', '/api/proposals', { title: 'Proposta teste', amount: 900, status: 'enviada' });
  check('cria proposta', proposal.status === 200);
  const dash3 = await call('GET', '/api/dashboard');
  check('pipeline soma proposta', dash3.data.totais.pipeline === 900);

  const memory = await call('POST', '/api/memories', {
    kind: 'preferencia',
    key: 'estilo de resposta',
    value: 'curta e direta',
    importance: 4,
  });
  check('cria memória', memory.status === 200);
  const search = await call('POST', '/api/memories/search', { query: 'resposta' });
  check('busca memória', search.data.length >= 1 && search.data.some((m) => m.id === memory.data.id));

  const noKeyChat = await call('POST', '/api/chat', { message: 'oi' });
  check('chat sem chave falha claro', noKeyChat.status === 400 && /chave/i.test(noKeyChat.data.error));

  const noKeyAnalysis = await call('POST', '/api/analysis/site', { url: 'https://example.com' });
  check('análise sem chave falha claro', noKeyAnalysis.status === 400 && /GEMINI_API_KEY/.test(noKeyAnalysis.data.error));

  /* Obsidian */
  const vaultDir = path.join(DATA, 'vault');
  fs.mkdirSync(path.join(vaultDir, 'Clientes'), { recursive: true });
  fs.writeFileSync(
    path.join(vaultDir, 'Clientes', 'ACME.md'),
    '---\ntags: [cliente, proposta]\n---\n# ACME\n\nReunião marcada. Proposta de identidade visual por 2500 reais.\n',
  );
  fs.writeFileSync(path.join(vaultDir, 'Ideias.md'), '# Ideias\n\n- Criar pacote de manutenção mensal para clientes.\n');
  const vaultCfg = await call('POST', '/api/vault/config', { path: vaultDir });
  check('configura cofre', vaultCfg.status === 200 && vaultCfg.data.configured === true);
  const vaultIndex = await call('POST', '/api/vault/index', {});
  check('indexa cofre', vaultIndex.status === 200 && vaultIndex.data.notes === 2);
  const vaultSearch = await call('GET', '/api/vault/search?q=proposta');
  check('busca no cofre', vaultSearch.status === 200 && vaultSearch.data.some((n) => n.title === 'ACME'));
  const vaultNote = await call('GET', `/api/vault/note?path=${encodeURIComponent('Clientes/ACME.md')}`);
  check('lê nota', vaultNote.status === 200 && vaultNote.data.content.includes('2500'));
  const vaultSave = await call('POST', '/api/vault/note', {
    title: 'Nota de teste',
    content: 'Conteúdo de teste do JOCAST.',
    folder: 'JOCAST/Testes',
    tags: ['teste'],
  });
  check('cria nota', vaultSave.status === 200 && fs.existsSync(path.join(vaultDir, 'JOCAST', 'Testes', 'Nota de teste.md')));
  const vaultAnswer = await call('POST', '/api/vault/answer', { text: 'Resposta para salvar.' });
  check('salva resposta', vaultAnswer.status === 200 && vaultAnswer.data.path.startsWith('JOCAST/Respostas/'));

  const watchStatus = await call('GET', '/api/vault/status');
  check('cofre observado em tempo real', watchStatus.data.watching === true);
  const notesBefore = watchStatus.data.notes;
  fs.writeFileSync(path.join(vaultDir, 'Auto.md'), '# Auto\n\nNota criada fora do app.\n');
  let watchedNotes = null;
  for (let i = 0; i < 12; i += 1) {
    await sleep(300);
    const status = await call('GET', '/api/vault/status');
    if (status.data.notes > notesBefore) {
      watchedNotes = status.data.notes;
      break;
    }
  }
  check('watcher indexa nota nova', watchedNotes !== null);

  const template = await call('POST', '/api/vault/template', {
    type: 'proposta',
    leadId: lead.data.id,
    notes: 'Rascunho de teste.',
  });
  check('gera modelo comercial', template.status === 200 && template.data.path.startsWith('JOCAST/Comercial/Propostas/'));
  const templateRead = await call('GET', `/api/vault/note?path=${encodeURIComponent(template.data.path)}`);
  check(
    'modelo usa dados reais do lead',
    templateRead.data.content?.includes('Lead teste') && templateRead.data.content.includes('Rascunho de teste'),
  );
  const badTemplate = await call('POST', '/api/vault/template', { type: 'inventado' });
  check('rejeita modelo inválido', badTemplate.status === 400);

  const pathEscape = await call('GET', '/api/vault/note?path=../../etc/passwd');
  check('bloqueia path fora do cofre', pathEscape.status >= 400);

  const badRoute = await call('GET', '/api/nao-existe');
  check('rota inexistente 404', badRoute.status === 404);

  // limpeza dentro do banco de teste
  await call('DELETE', `/api/goals/${goal.data.id}`);
  await call('DELETE', `/api/leads/${lead.data.id}`);
  await call('DELETE', `/api/transactions/${tx.data.id}`);
  await call('DELETE', `/api/proposals/${proposal.data.id}`);
  await call('DELETE', `/api/memories/${memory.data.id}`);
  check('exclusões funcionam', (await call('GET', '/api/goals')).data.length === 0);

  console.log(`\n${passed} passaram, ${failed} falharam`);
  process.exitCode = failed ? 1 : 0;
}

main()
  .catch((error) => {
    console.error('smoke falhou:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    server.kill();
    await sleep(400);
    try {
      fs.rmSync(DATA, { recursive: true, force: true });
    } catch {
      /* arquivo travado no Windows */
    }
  });
