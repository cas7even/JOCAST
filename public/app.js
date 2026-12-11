/* ============ JOCAST — app ============ */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const state = {
  config: null,
  conversationId: null,
  voiceOn: localStorage.getItem('jocast.voice') !== 'off',
  recording: false,
  recorder: null,
  busy: false,
  dashboard: null,
  selectedAnalysis: null,
  compareSelection: [],
  vault: null,
  leads: [],
  proposals: [],
  transactions: [],
  goals: [],
  opportunities: [],
};

/* ---------- utilidades ---------- */
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erro HTTP ${res.status}`);
  return data;
}

let toastTimer;
function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('err', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

function setState(name, label) {
  for (const cls of [...document.body.classList]) {
    if (cls.startsWith('state-')) document.body.classList.remove(cls);
  }
  document.body.classList.add(`state-${name}`);
  $('#statusText').textContent = label;
}

function money(n) {
  return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

/* ---------- markdown leve ---------- */
function renderLite(text) {
  const blocks = esc(text).split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
      }
      if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    })
    .join('');
}
function inline(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
}

/* ---------- partículas ---------- */
function spawnParticles() {
  const wrap = $('#particles');
  if (!wrap || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 64; i += 1) {
    const dot = document.createElement('i');
    dot.style.left = `${4 + Math.random() * 92}%`;
    dot.style.top = `${22 + Math.random() * 52}%`;
    dot.style.setProperty('--dx', `${(Math.random() - 0.5) * 110}px`);
    dot.style.setProperty('--dy', `${-40 - Math.random() * 90}px`);
    dot.style.animationDuration = `${8 + Math.random() * 12}s`;
    dot.style.animationDelay = `${-Math.random() * 16}s`;
    dot.style.opacity = 0;
    dot.style.width = `${1 + Math.random() * 1.6}px`;
    dot.style.height = dot.style.width;
    if (Math.random() > 0.72) dot.style.background = '#f5d0fe';
    frag.appendChild(dot);
  }
  wrap.appendChild(frag);
}

/* textura de pelo: linhas estáticas em volta das íris (barato, sem animação) */
function spawnFur() {
  const layer = $('#furLayer');
  if (!layer) return;
  const NS = 'http://www.w3.org/2000/svg';
  const eyes = [
    [288, 176, 240, 118],
    [712, 176, 240, 118],
  ];
  for (const [cx, cy, rx, ry] of eyes) {
    for (let i = 0; i < 280; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const spread = 0.9 + Math.random() * 0.42;
      const x = cx + Math.cos(angle) * rx * spread;
      const y = cy + Math.sin(angle) * ry * spread * 0.72;
      if (y < 20 || y > 330) continue;
      if (Math.abs(x - 500) < 62) continue;
      const len = 2 + Math.random() * 8;
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', x.toFixed(1));
      line.setAttribute('y1', y.toFixed(1));
      line.setAttribute('x2', (x + Math.cos(angle) * len).toFixed(1));
      line.setAttribute('y2', (y + Math.sin(angle) * len).toFixed(1));
      line.setAttribute('stroke', i % 6 === 0 ? '#e9d5ff' : i % 3 === 0 ? '#a855f7' : '#6d28d9');
      line.setAttribute('stroke-width', (0.35 + Math.random() * 0.9).toFixed(2));
      line.setAttribute('opacity', (0.04 + Math.random() * 0.2).toFixed(2));
      layer.appendChild(line);
    }
  }
}

/* ---------- navegação ---------- */
function showPage(name) {
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  if (name === 'commercial') refreshCommercial();
  if (name === 'analysis') refreshAnalyses();
  if (name === 'notes') {
    refreshVault();
    loadTemplateLeads();
  }
}

/* ---------- respostas ---------- */
const responses = () => $('#responses');

function clearResponses() {
  responses().innerHTML = '';
}

function appendMessage(role, text, meta) {
  const empty = $('#responsesEmpty');
  if (empty) empty.remove();
  const el = document.createElement('div');
  el.className = role === 'user' ? 'msg msg-user' : 'msg msg-bot';
  if (role === 'user') {
    el.textContent = text;
  } else if (role === 'error') {
    el.className = 'msg msg-error';
    el.innerHTML = text;
  } else {
    el.innerHTML = `<div class="msg-body">${renderLite(text)}</div>`;
    const foot = document.createElement('div');
    foot.className = 'msg-foot';
    const metaEl = document.createElement('span');
    metaEl.className = 'msg-meta';
    metaEl.textContent = meta ? `${meta.provider ?? ''}${meta.model ? ` · ${meta.model}` : ''}` : '';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'msg-save';
    save.textContent = 'salvar no Obsidian';
    save.title = 'Salvar esta resposta como nota';
    foot.append(metaEl, save);
    el.appendChild(foot);
  }
  responses().appendChild(el);
  responses().scrollTop = responses().scrollHeight;
}

function showThinking(label = 'pensando…') {
  $('#thinkingRow').hidden = false;
  $('#thinkingLabel').textContent = label;
}
function hideThinking() {
  $('#thinkingRow').hidden = true;
}

/* ---------- conversa ---------- */
async function loadConversation(id) {
  try {
    const data = await api(`/api/conversations/${id}`);
    state.conversationId = data.conversation.id;
    clearResponses();
    for (const m of data.messages) {
      if (m.role === 'user') appendMessage('user', m.content);
      else {
        let meta = null;
        try {
          meta = m.meta ? JSON.parse(m.meta) : null;
        } catch {
          meta = null;
        }
        appendMessage('assistant', m.content, meta);
      }
    }
  } catch (e) {
    toast(e.message, true);
  }
}

async function newChat() {
  state.conversationId = null;
  clearResponses();
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.id = 'responsesEmpty';
  empty.innerHTML = '<span class="empty-eye">◠ ◡</span><p>Fale ou escreva. As respostas do JOCAST aparecem aqui.</p>';
  responses().appendChild(empty);
  $('#userBubble').hidden = true;
}

async function send(text) {
  const clean = String(text || '').trim();
  if (!clean || state.busy) return;
  if (!state.config?.providers.some((p) => p.configured)) {
    toast('Configure uma chave de API para conversar.', true);
    $('#keysModal').showModal();
    return;
  }
  state.busy = true;
  $('#userBubble').hidden = false;
  $('#userBubble').textContent = clean;
  appendMessage('user', clean);
  setState('thinking', 'pensando');
  showThinking('pensando…');
  try {
    const reply = await api('/api/chat', {
      method: 'POST',
      body: { conversationId: state.conversationId, message: clean },
    });
    state.conversationId = reply.conversationId;
    appendMessage('assistant', reply.text, { provider: reply.provider, model: reply.model });
    setState('responding', 'respondendo');
    hideThinking();
    if (state.voiceOn) speak(reply.text);
    setTimeout(() => {
      if (!state.recording) setState('inactive', 'inativo');
    }, 2600);
  } catch (error) {
    appendMessage('error', `<strong>Não deu:</strong> ${esc(error.message)}`);
    setState('error', 'erro');
    hideThinking();
    setTimeout(() => setState('inactive', 'inativo'), 5000);
  } finally {
    state.busy = false;
  }
}

async function speak(text) {
  try {
    const clean = text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_#`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1200);
    if (!clean) return;
    const data = await api('/api/voice', { method: 'POST', body: { text: clean } });
    const audio = new Audio(`data:${data.mime};base64,${data.base64}`);
    audio.volume = 1;
    await audio.play().catch(() => {});
  } catch (error) {
    console.warn('TTS falhou:', error.message);
  }
}

/* ---------- gravação WAV ---------- */
function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function startRecording() {
  if (state.recording || state.busy) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    processor.onaudioprocess = (event) => {
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    };
    const silent = ctx.createGain();
    silent.gain.value = 0;
    source.connect(processor);
    processor.connect(silent);
    silent.connect(ctx.destination);

    state.recorder = {
      ctx,
      stream,
      processor,
      chunks,
      timer: setTimeout(() => stopRecording(true), 60000),
    };
    state.recording = true;
    $('#micBtn').setAttribute('aria-pressed', 'true');
    $('#micHint').textContent = 'gravando… clique para parar (máx. 60s)';
    setState('listening', 'ouvindo');
  } catch (error) {
    toast(`Microfone indisponível: ${error.message}`, true);
    setState('error', 'erro');
    setTimeout(() => setState('inactive', 'inativo'), 3000);
  }
}

async function stopRecording(auto = false) {
  if (!state.recording || !state.recorder) return;
  const rec = state.recorder;
  state.recording = false;
  state.recorder = null;
  clearTimeout(rec.timer);
  try {
    rec.processor.disconnect();
    rec.stream.getTracks().forEach((t) => t.stop());
    const sampleRate = rec.ctx.sampleRate;
    await rec.ctx.close();
    const total = rec.chunks.reduce((s, c) => s + c.length, 0);
    if (total < sampleRate * 0.35) {
      toast('Gravou muito pouco. Tente de novo.', true);
      setState('inactive', 'inativo');
      $('#micBtn').setAttribute('aria-pressed', 'false');
      $('#micHint').textContent = 'segure para falar · clique para gravar';
      return;
    }
    const merged = new Float32Array(total);
    let offset = 0;
    for (const chunk of rec.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const wav = encodeWav(merged, sampleRate);
    $('#micHint').textContent = 'transcrevendo…';
    setState('thinking', 'transcrevendo');
    showThinking('transcrevendo o áudio…');
    const data = await api('/api/transcribe', {
      method: 'POST',
      body: { base64: await blobToBase64(wav), mime: 'audio/wav' },
    });
    hideThinking();
    if (!data.text) {
      toast('Não entendi a fala. Tente de novo mais perto do microfone.', true);
      setState('inactive', 'inativo');
      return;
    }
    appendMessage('user', data.text);
    await send(data.text);
  } catch (error) {
    hideThinking();
    toast(error.message, true);
    setState('error', 'erro');
    setTimeout(() => setState('inactive', 'inativo'), 4000);
  } finally {
    $('#micBtn').setAttribute('aria-pressed', 'false');
    $('#micHint').textContent = 'segure para falar · clique para gravar';
  }
}

/* ---------- metas (painel) ---------- */
function renderGoals(dash) {
  state.dashboard = dash;
  $('#goalPercent').innerHTML = `${dash.metaMedia}<span>%</span>`;

  const hist = Array.isArray(dash.historico) ? dash.historico : [];
  const points = hist.length === 0 ? [{ percent: dash.metaMedia }] : hist;
  const series = points.length === 1 ? [points[0], points[0]] : points;
  const max = Math.max(10, ...series.map((p) => p.percent));
  const step = 424 / (series.length - 1);
  const coords = series.map((p, i) => [8 + i * step, 112 - (p.percent / max) * 92]);
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  $('#sparkPath').setAttribute('d', line);
  $('#sparkArea').setAttribute('d', `${line} L432 130 L8 130 Z`);
  const sparkEmpty = $('#sparkEmpty');
  if (sparkEmpty) sparkEmpty.hidden = Array.isArray(dash.metas) && dash.metas.length > 0;

  const dots = $('#sparkDots');
  dots.innerHTML = '';
  coords.forEach(([x, y], i) => {
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', x.toFixed(1));
    dot.setAttribute('cy', y.toFixed(1));
    dot.setAttribute('r', i === coords.length - 1 ? '4.2' : '3');
    dot.setAttribute('class', i === coords.length - 1 ? 'spark-dot last' : 'spark-dot');
    dots.appendChild(dot);
  });

  const delta = $('#goalDelta');
  if (hist.length >= 2) {
    const diff = Number(hist[hist.length - 1].percent) - Number(hist[hist.length - 2].percent);
    const rounded = Math.round(diff * 10) / 10;
    delta.textContent = `${rounded > 0 ? '▲ +' : rounded < 0 ? '▼ ' : '• '}${rounded === 0 ? '0' : Math.abs(rounded)}%`;
    delta.className = `goal-delta ${rounded > 0 ? 'positive' : rounded < 0 ? 'negative' : ''}`;
    delta.hidden = false;
  } else {
    delta.textContent = '';
    delta.hidden = true;
  }
}

/* ---------- chaves ---------- */
function renderProviders(providers) {
  const bar = $('#providerBar');
  const configured = providers.filter((p) => p.configured);
  if (configured.length) {
    bar.hidden = true;
    document.body.classList.remove('has-provider');
  } else {
    bar.hidden = false;
    document.body.classList.add('has-provider');
    $('#providerBarText').textContent = 'Nenhum provedor configurado. Sem chave, o JOCAST não conversa nem analisa.';
  }
}

/* ---------- análise ---------- */
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function setSelectedFile(file) {
  state.selectedAnalysis = file;
  $('#dropTitle').textContent = file ? file.name : 'Arraste um arquivo ou clique';
  $('#dropSub').textContent = file ? `${(file.size / 1024 / 1024).toFixed(2)} MB` : 'imagem, vídeo, PDF, áudio, .docx, texto';
  $('#analyzeBtn').disabled = !file && !$('#siteUrl').value.trim();
}

function renderAnalysis(result) {
  const a = result.analysis;
  const c = 2 * Math.PI * 40;
  const offset = c * (1 - Math.min(10, Math.max(0, a.notaGeral)) / 10);
  const positives = a.positivos.length ? `<ul>${a.positivos.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '<p class="hint">Nada relevante identificado.</p>';
  const problems = a.problemas.length
    ? a.problemas.map((p) => `<div class="problem"><strong>${esc(p.problema)}</strong>${p.porque ? `<span>${esc(p.porque)}</span>` : ''}</div>`).join('')
    : '<p class="hint">Nenhum problema crítico identificado.</p>';
  const improvements = a.melhorias.length ? `<ul>${a.melhorias.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '';
  const suggestions = a.sugestoes.length ? `<ul>${a.sugestoes.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '';
  const next = a.proximosPassos.length ? `<ul>${a.proximosPassos.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '';

  $('#resultEmpty').hidden = true;
  const content = $('#resultContent');
  content.hidden = false;
  content.innerHTML = `
    <div class="result-top">
      <div class="rating-ring">
        <svg viewBox="0 0 92 92">
          <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#22d3ee"/><stop offset="1" stop-color="#a78bfa"/></linearGradient></defs>
          <circle class="track" cx="46" cy="46" r="40"/>
          <circle class="bar" cx="46" cy="46" r="40" stroke-dasharray="${c}" stroke-dashoffset="${c}"/>
        </svg>
        <div class="num">${a.notaGeral}<small>/10</small></div>
      </div>
      <div class="result-title">
        <h2>${esc(a.resumo || result.fileName)}</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <span class="verdict-badge ${a.prontoParaCliente ? 'yes' : 'no'}">${a.prontoParaCliente ? '✓ pronto para cliente' : '✕ ainda não pronto'}</span>
          ${a.nivel ? `<span class="nivel-pill">${esc(a.nivel)}</span>` : ''}
          ${result.id ? `<button class="ghost-btn" type="button" data-save-analysis="${result.id}" style="padding:3px 10px;font-size:11px">salvar no Obsidian</button>` : ''}
        </div>
      </div>
    </div>
    ${a.veredito ? `<div class="result-section"><h3>Veredito</h3><p>${esc(a.veredito)}</p></div>` : ''}
    <div class="result-section"><h3>Pontos positivos</h3>${positives}</div>
    <div class="result-section"><h3>Problemas</h3>${problems}</div>
    ${improvements ? `<div class="result-section"><h3>Melhorias obrigatórias</h3>${improvements}</div>` : ''}
    ${suggestions ? `<div class="result-section"><h3>Sugestões práticas</h3>${suggestions}</div>` : ''}
    ${next ? `<div class="result-section"><h3>Próximos passos</h3>${next}</div>` : ''}
    <p class="hint">${esc(result.fileName)} · ${formatDate(result.createdAt || new Date().toISOString())} · ${esc(result.model || 'gemini')}</p>`;

  requestAnimationFrame(() => {
    content.querySelector('.bar')?.setAttribute('stroke-dashoffset', String(offset));
  });
}

function renderComparison(data) {
  $('#resultEmpty').hidden = true;
  const content = $('#resultContent');
  content.hidden = false;
  const side = (o, label) => `
    <div class="result-section">
      <h3>${label} · nota ${o.rating}</h3>
      <ul>${o.positive.slice(0, 4).map((p) => `<li>${esc(p)}</li>`).join('') || '<li class="hint">sem positivos</li>'}</ul>
    </div>`;
  content.innerHTML = `
    <div class="result-top"><div class="result-title"><h2>Comparação de versões</h2>
      <span class="verdict-badge ${data.delta >= 0 ? 'yes' : 'no'}">${data.delta >= 0 ? '+' : ''}${data.delta} pontos</span>
    </div></div>
    ${side(data.a, 'Antes')}
    ${side(data.b, 'Depois')}`;
}

async function refreshAnalyses() {
  try {
    const list = await api('/api/analyses?limit=30');
    const ul = $('#historyList');
    ul.innerHTML = '';
    if (!list.length) {
      ul.innerHTML = '<li class="hint">Nenhuma análise ainda.</li>';
      return;
    }
    for (const item of list) {
      const li = document.createElement('li');
      li.className = 'history-item';
      li.dataset.id = item.id;
      const name = item.file || item.kind;
      li.innerHTML = `<span class="hname">${esc(name)}</span><span class="rating">${item.rating}/10</span>`;
      li.addEventListener('click', () => openAnalysis(item.id, li));
      ul.appendChild(li);
    }
  } catch (error) {
    console.warn(error.message);
  }
}

async function openAnalysis(id, li) {
  try {
    const data = await api(`/api/analyses/${id}`);
    renderAnalysis({ ...data, fileName: data.analysis.resumo || id });
    state.compareSelection = state.compareSelection.filter((x) => x !== id);
    state.compareSelection.push(id);
    if (state.compareSelection.length > 2) state.compareSelection.shift();
    $$('#historyList .history-item').forEach((el) => el.classList.toggle('selected', state.compareSelection.includes(el.dataset.id)));
    $('#compareBtn').disabled = state.compareSelection.length !== 2;
    if (state.compareSelection.length === 2) {
      const [a, b] = state.compareSelection;
      const cmp = await api(`/api/analyses/compare?a=${a}&b=${b}`);
      renderComparison(cmp);
    }
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------- comercial ---------- */
function renderFunnel(dash) {
  $('#funnel').innerHTML = dash.funil
    .map((s) => {
      const pct = Math.max(4, s.count ? Math.min(100, s.count * 18) : 2);
      return `<div class="funnel-step"><span class="fs-label">${s.label}</span><span class="fs-count">${s.count}</span><span class="fs-bar" style="width:${pct}%"></span></div>`;
    })
    .join('');
}

function renderKpis(dash) {
  const t = dash.totais;
  const c = dash.conversao;
  const items = [
    ['Leads', t.leads],
    ['Propostas', t.propostas],
    ['Pipeline aberto', money(t.pipeline)],
    ['Receitas', money(t.receitas), 'pos'],
    ['Despesas', money(t.despesas), 'neg'],
    ['Lucro', money(t.lucro), t.lucro >= 0 ? 'pos' : 'neg'],
  ];
  let html = items.map(([label, value, cls]) => `<div class="kpi"><span>${label}</span><strong class="${cls || ''}">${value}</strong></div>`).join('');
  html += `<div class="kpi"><span>Interessado → proposta</span><strong>${c.interessadoParaProposta ?? '—'}${c.interessadoParaProposta != null ? '%' : ''}</strong></div>`;
  $('#kpis').innerHTML = html;
}

async function refreshCommercial() {
  try {
    const [dash, leads, proposals, transactions, goals, opps] = await Promise.all([
      api('/api/dashboard'),
      api('/api/leads'),
      api('/api/proposals'),
      api('/api/transactions'),
      api('/api/goals'),
      api('/api/opportunities'),
    ]);
    state.dashboard = dash;
    state.leads = leads;
    state.proposals = proposals;
    state.transactions = transactions;
    state.goals = goals;
    state.opportunities = opps;
    renderFunnel(dash);
    renderKpis(dash);
    renderLeads();
    renderProposals();
    renderTransactions();
    renderGoalTable();
    renderOpportunities();
    renderGoals(dash);
  } catch (error) {
    toast(error.message, true);
  }
}

const STATUS_LABELS = {
  novo: 'Oportunidade encontrada',
  interessado: 'Cliente interessado',
  proposta: 'Proposta enviada',
  venda: 'Venda confirmada',
  recebido: 'Dinheiro recebido',
  perdido: 'Perdido',
};

function statusSelect(lead) {
  return `<select class="status-select" data-id="${lead.id}">
    ${Object.entries(STATUS_LABELS)
      .map(([v, l]) => `<option value="${v}" ${lead.status === v ? 'selected' : ''}>${l}</option>`)
      .join('')}
  </select>`;
}

function renderLeads() {
  const t = $('#leadTable');
  if (!state.leads.length) {
    t.innerHTML = '<tr><td class="empty-row">Nenhum lead. Adicione o primeiro acima.</td></tr>';
    return;
  }
  t.innerHTML = `<thead><tr><th>Nome</th><th>Empresa</th><th>Contato</th><th>Estágio</th><th></th></tr></thead><tbody>
    ${state.leads
      .map(
        (l) => `<tr>
      <td>${esc(l.name)}</td>
      <td>${esc(l.company || '—')}</td>
      <td>${esc(l.email || l.phone || l.website || '—')}</td>
      <td>${statusSelect(l)}</td>
      <td><button class="row-btn" data-del-lead="${l.id}">excluir</button></td>
    </tr>`,
      )
      .join('')}</tbody>`;
}

function renderProposals() {
  const t = $('#proposalTable');
  if (!state.proposals.length) {
    t.innerHTML = '<tr><td class="empty-row">Nenhuma proposta registrada.</td></tr>';
    return;
  }
  t.innerHTML = `<thead><tr><th>Título</th><th>Valor</th><th>Status</th><th>Criada</th><th></th></tr></thead><tbody>
    ${state.proposals
      .map(
        (p) => `<tr>
      <td>${esc(p.title)}</td>
      <td>${p.amount != null ? money(p.amount) : '—'}</td>
      <td><select class="status-select" data-proposal="${p.id}">
        ${['rascunho', 'enviada', 'negociacao', 'aceita', 'recusada']
          .map((s) => `<option value="${s}" ${p.status === s ? 'selected' : ''}>${s}</option>`)
          .join('')}
      </select></td>
      <td>${formatDate(p.created_at)}</td>
      <td><button class="row-btn" data-del-proposal="${p.id}">excluir</button></td>
    </tr>`,
      )
      .join('')}</tbody>`;
}

function renderTransactions() {
  const t = $('#txTable');
  if (!state.transactions.length) {
    t.innerHTML = '<tr><td class="empty-row">Nenhum lançamento.</td></tr>';
    return;
  }
  t.innerHTML = `<thead><tr><th>Data</th><th>Tipo</th><th>Descrição</th><th>Valor</th><th></th></tr></thead><tbody>
    ${state.transactions
      .map(
        (x) => `<tr>
      <td>${formatDate(x.occurred_at)}</td>
      <td>${x.kind}</td>
      <td>${esc(x.description || '—')}</td>
      <td class="${x.kind === 'receita' ? 'amount-pos' : 'amount-neg'}">${x.kind === 'receita' ? '+' : '−'} ${money(x.amount)}</td>
      <td><button class="row-btn" data-del-tx="${x.id}">excluir</button></td>
    </tr>`,
      )
      .join('')}</tbody>`;
}

function renderGoalTable() {
  const t = $('#goalTable');
  if (!state.goals.length) {
    t.innerHTML = '<tr><td class="empty-row">Nenhuma meta.</td></tr>';
    return;
  }
  t.innerHTML = `<thead><tr><th>Meta</th><th>Progresso</th><th>Atual</th><th>Alvo</th><th></th></tr></thead><tbody>
    ${state.goals
      .map((g) => {
        const pct = g.target > 0 ? Math.min(100, Math.round((g.current / g.target) * 100)) : 0;
        return `<tr>
        <td>${esc(g.title)}<br><span class="hint">${esc(g.metric)}</span></td>
        <td><div class="gl-track" style="min-width:90px"><div class="gl-fill" style="width:${pct}%"></div></div></td>
        <td>${g.current}${g.unit ? ` ${esc(g.unit)}` : ''}</td>
        <td>${g.target}${g.unit ? ` ${esc(g.unit)}` : ''} (${pct}%)</td>
        <td><button class="row-btn" data-del-goal="${g.id}">excluir</button></td>
      </tr>`;
      })
      .join('')}</tbody>`;
}

function renderOpportunities() {
  const t = $('#oppTable');
  if (!state.opportunities.length) {
    t.innerHTML = '<tr><td class="empty-row">Nenhuma oportunidade.</td></tr>';
    return;
  }
  t.innerHTML = `<thead><tr><th>Oportunidade</th><th>Resumo</th><th>Status</th><th></th></tr></thead><tbody>
    ${state.opportunities
      .map(
        (o) => `<tr>
      <td>${esc(o.title)}</td>
      <td>${esc(o.summary || '—')}</td>
      <td>${esc(o.status)}</td>
      <td><button class="row-btn" data-del-opp="${o.id}">excluir</button></td>
    </tr>`,
      )
      .join('')}</tbody>`;
}

/* ---------- memória ---------- */
async function loadMemories() {
  try {
    const list = await api('/api/memories');
    const ul = $('#memoryList');
    $('#memoryCount').textContent = `${list.length} registro(s)`;
    ul.innerHTML = '';
    if (!list.length) {
      ul.innerHTML = '<li class="hint">Nada salvo ainda. O JOCAST também aprende preferências e correções automaticamente.</li>';
      return;
    }
    for (const m of list) {
      const li = document.createElement('li');
      li.className = 'memory-item';
      li.innerHTML = `<span class="mi-kind">${esc(m.kind)}</span>
        <div class="mi-body"><strong>${esc(m.key)}</strong><span>${esc(m.value)}</span></div>
        <button class="row-btn" data-del-memory="${m.id}">excluir</button>`;
      ul.appendChild(li);
    }
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------- Obsidian ---------- */
async function refreshVault() {
  try {
    let status = await api('/api/vault/status');
    state.vault = status;
    if (status.configured && status.notes === 0 && !status.lastIndexed) {
      await api('/api/vault/index', { method: 'POST', body: {} });
      status = await api('/api/vault/status');
      state.vault = status;
    }
    renderVaultStatus(status);
    if (!status.configured) {
      $('#noteResults').innerHTML = '<li class="hint">Abra o Obsidian uma vez ou informe a pasta do cofre abaixo.</li>';
      return;
    }
    const recent = await api('/api/vault/recent?limit=12');
    renderNoteList(recent);
  } catch (error) {
    toast(error.message, true);
  }
}

function renderVaultStatus(status) {
  $('#vaultDot').className = status.configured ? 'dot' : 'dot warn';
  $('#vaultState').textContent = status.configured
    ? status.enabled
      ? 'cofre conectado'
      : 'cofre desativado'
    : 'nenhum cofre encontrado';
  $('#vaultPath').textContent = status.path || 'Informe a pasta do cofre abaixo.';
  $('#vaultCount').textContent = `${status.notes} nota(s) indexada(s)`;
  $('#vaultIndexed').textContent = status.lastIndexed ? `atualizado ${formatDate(status.lastIndexed)}` : 'nunca indexado';
  $('#vaultContextToggle').checked = Boolean(status.context);
  $('#vaultContextToggle').disabled = !status.configured;
  $('#vaultIndexBtn').disabled = !status.configured;
  $('#vaultNewBtn').disabled = !status.configured;
  $('#vaultPathInput').value = status.path || '';
  const watch = $('#vaultWatch');
  if (watch) {
    watch.hidden = !(status.configured && status.watching);
    watch.textContent = status.watching ? 'tempo real' : 'manual';
  }
}

function renderNoteList(list) {
  const ul = $('#noteResults');
  ul.innerHTML = '';
  if (!list.length) {
    ul.innerHTML = '<li class="hint">Nenhuma nota encontrada.</li>';
    return;
  }
  for (const note of list) {
    const li = document.createElement('li');
    li.className = 'note-item';
    li.innerHTML = `<span class="ntitle">${esc(note.title)}</span>
      <span class="nmeta">${esc(note.folder || 'raiz')}${note.updatedAt ? ` · ${formatDate(note.updatedAt)}` : ''}</span>
      ${note.excerpt ? `<span class="nexcerpt">${esc(note.excerpt)}</span>` : ''}`;
    li.addEventListener('click', () => openNote(note.path, li));
    ul.appendChild(li);
  }
}

async function openNote(notePath, li) {
  try {
    const note = await api(`/api/vault/note?path=${encodeURIComponent(notePath)}`);
    $$('#noteResults .note-item').forEach((el) => el.classList.toggle('active', el === li));
    const title = notePath.split('/').pop().replace(/\.md$/i, '');
    const abs = state.vault?.path ? `${state.vault.path}\\${notePath.replace(/\//g, '\\')}` : '';
    $('#notePreview').innerHTML = `
      <div class="note-preview-head">
        <h2>${esc(title)}</h2>
        ${abs ? `<a class="ghost-btn" href="obsidian://open?path=${encodeURIComponent(abs)}" target="_blank" rel="noopener">abrir no Obsidian</a>` : ''}
      </div>
      <p class="hint" style="margin-top:-6px">${esc(note.path)} · ${formatDate(note.updatedAt)}</p>
      <pre class="note-content">${esc(note.content)}</pre>`;
  } catch (error) {
    toast(error.message, true);
  }
}

async function searchVault() {
  const q = $('#vaultSearchInput').value.trim();
  try {
    if (!q) {
      renderNoteList(await api('/api/vault/recent?limit=12'));
      return;
    }
    renderNoteList(await api(`/api/vault/search?q=${encodeURIComponent(q)}&limit=10`));
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------- perfil do negócio ---------- */
function fillProfileForm() {
  const form = $('#profileForm');
  if (!form) return;
  const profile = state.config?.profile ?? {};
  for (const field of ['name', 'region', 'business', 'offer', 'audience', 'differentiator', 'goals', 'tone', 'notes']) {
    const input = form.elements[field];
    if (input) input.value = profile[field] ?? '';
  }
}

/* ---------- modelos comerciais ---------- */
async function loadTemplateLeads() {
  const select = $('#templateLead');
  if (!select) return;
  try {
    const leads = await api('/api/leads');
    const current = select.value;
    select.innerHTML = '<option value="">Sem lead</option>';
    for (const lead of leads) {
      const opt = document.createElement('option');
      opt.value = lead.id;
      opt.textContent = lead.company ? `${lead.name} — ${lead.company}` : lead.name;
      select.appendChild(opt);
    }
    if (current) select.value = current;
  } catch {
    /* silencioso: a página ainda funciona sem leads */
  }
}

/* ---------- init ---------- */
async function init() {
  spawnParticles();
  spawnFur();
  $('#voiceToggle').setAttribute('aria-pressed', state.voiceOn ? 'true' : 'false');
  if (location.protocol === 'file:') {
    toast('Abra pelo servidor: npm start e acesse http://127.0.0.1:3210', true);
  }

  try {
    const data = await api('/api/state');
    state.config = data.config;
    renderProviders(data.config.providers);
    renderGoals(data.dashboard);
    refreshAnalyses();
    if (data.conversations.length) loadConversation(data.conversations[0].id);
  } catch (error) {
    toast(`Servidor indisponível: ${error.message}`, true);
  }

  /* navegação */
  $$('.nav-btn').forEach((btn) => btn.addEventListener('click', () => showPage(btn.dataset.page)));

  /* conversa */
  $('#sendBtn').addEventListener('click', () => {
    const input = $('#textInput');
    const text = input.value;
    input.value = '';
    send(text);
  });
  $('#textInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const text = e.currentTarget.value;
      e.currentTarget.value = '';
      send(text);
    }
  });
  $('#newChatBtn').addEventListener('click', newChat);
  $('#saveChatBtn').addEventListener('click', async () => {
    if (!state.conversationId) {
      toast('Ainda não há conversa para salvar.', true);
      return;
    }
    const btn = $('#saveChatBtn');
    btn.disabled = true;
    try {
      const saved = await api('/api/vault/conversation', {
        method: 'POST',
        body: { conversationId: state.conversationId },
      });
      toast(`Conversa salva em ${saved.path}`);
      if (state.vault) refreshVault();
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });
  /* perfil */
  const profileModal = $('#profileModal');
  $('#profileBtn').addEventListener('click', () => {
    fillProfileForm();
    profileModal.showModal();
  });
  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const profile = {};
    for (const field of ['name', 'region', 'business', 'offer', 'audience', 'differentiator', 'goals', 'tone', 'notes']) {
      profile[field] = String(form.get(field) || '').trim();
    }
    try {
      state.config = await api('/api/config', { method: 'POST', body: { profile } });
      profileModal.close();
      toast('Perfil salvo. A persona foi calibrada.');
    } catch (error) {
      toast(error.message, true);
    }
  });

  /* gerenciar metas -> Comercial */
  $('#manageGoals').addEventListener('click', () => {
    showPage('commercial');
    document.querySelector('.tab[data-tab="goals"]')?.click();
  });

  /* modelos comerciais */
  $('#templateBtn').addEventListener('click', async () => {
    const btn = $('#templateBtn');
    btn.disabled = true;
    try {
      const saved = await api('/api/vault/template', {
        method: 'POST',
        body: {
          type: $('#templateType').value,
          leadId: $('#templateLead').value || null,
          notes: $('#templateNotes').value.trim(),
        },
      });
      toast(`Nota gerada em ${saved.path}`);
      await refreshVault();
      await openNote(saved.path);
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $('#micBtn').addEventListener('click', () => (state.recording ? stopRecording() : startRecording()));

  /* voz */
  $('#voiceToggle').addEventListener('click', () => {
    state.voiceOn = !state.voiceOn;
    localStorage.setItem('jocast.voice', state.voiceOn ? 'on' : 'off');
    $('#voiceToggle').setAttribute('aria-pressed', state.voiceOn ? 'true' : 'false');
    toast(state.voiceOn ? 'Respostas faladas ativadas.' : 'Respostas faladas desativadas.');
  });

  /* chaves */
  const modal = $('#keysModal');
  $('#keysBtn').addEventListener('click', () => modal.showModal());
  $('#openKeys').addEventListener('click', () => modal.showModal());
  $('#keysForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {};
    for (const input of $('#keysForm').querySelectorAll('input')) {
      if (input.value.trim()) body[input.name] = input.value.trim();
    }
    try {
      const providers = await api('/api/env', { method: 'POST', body });
      state.config.providers = providers;
      renderProviders(providers);
      toast('Chaves salvas no .env. Já podem ser usadas.');
      modal.close();
      $('#keysForm').reset();
    } catch (error) {
      toast(error.message, true);
    }
  });

  /* memória */
  const memModal = $('#memoryModal');
  $('#memoryBtn').addEventListener('click', async () => {
    memModal.showModal();
    await loadMemories();
  });
  $('#closeMemory').addEventListener('click', () => memModal.close());
  $('#memoryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api('/api/memories', {
        method: 'POST',
        body: {
          kind: form.get('kind'),
          importance: Number(form.get('importance')),
          key: form.get('key'),
          value: form.get('value'),
          source: 'manual',
        },
      });
      e.currentTarget.reset();
      await loadMemories();
      toast('Memória salva.');
    } catch (error) {
      toast(error.message, true);
    }
  });
  $('#memoryList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-memory]');
    if (!btn) return;
    try {
      await api(`/api/memories/${btn.dataset.delMemory}`, { method: 'DELETE' });
      await loadMemories();
      toast('Memória removida.');
    } catch (error) {
      toast(error.message, true);
    }
  });

  /* Obsidian */
  $('#vaultIndexBtn').addEventListener('click', async () => {
    const btn = $('#vaultIndexBtn');
    btn.disabled = true;
    btn.textContent = 'Indexando…';
    try {
      const result = await api('/api/vault/index', { method: 'POST', body: {} });
      toast(`${result.notes} nota(s): ${result.added} novas, ${result.updated} atualizadas.`);
      await refreshVault();
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.textContent = 'Indexar agora';
      btn.disabled = false;
    }
  });
  $('#vaultSearchBtn').addEventListener('click', searchVault);
  $('#vaultSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') searchVault();
  });
  $('#vaultContextToggle').addEventListener('change', async (e) => {
    try {
      const status = await api('/api/vault/config', { method: 'POST', body: { context: e.currentTarget.checked } });
      state.vault = status;
      toast(status.context ? 'Notas entram como contexto nas respostas.' : 'Notas não serão enviadas como contexto.');
    } catch (error) {
      toast(error.message, true);
    }
  });
  $('#vaultPathBtn').addEventListener('click', async () => {
    const dir = $('#vaultPathInput').value.trim();
    try {
      await api('/api/vault/config', { method: 'POST', body: { path: dir } });
      const result = await api('/api/vault/index', { method: 'POST', body: {} });
      toast(`Cofre conectado: ${result.notes} nota(s).`);
      await refreshVault();
    } catch (error) {
      toast(error.message, true);
    }
  });

  const noteModal = $('#noteModal');
  $('#vaultNewBtn').addEventListener('click', () => noteModal.showModal());
  $('#noteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const saved = await api('/api/vault/note', {
        method: 'POST',
        body: {
          title: form.get('title'),
          folder: form.get('folder'),
          tags: String(form.get('tags') || '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          content: form.get('content'),
        },
      });
      noteModal.close();
      e.currentTarget.reset();
      await refreshVault();
      toast(`Nota criada: ${saved.path}`);
    } catch (error) {
      toast(error.message, true);
    }
  });

  $('#responses').addEventListener('click', async (e) => {
    const btn = e.target.closest('.msg-save');
    if (!btn) return;
    const body = btn.closest('.msg')?.querySelector('.msg-body')?.innerText?.trim();
    if (!body) return;
    btn.disabled = true;
    try {
      const saved = await api('/api/vault/answer', { method: 'POST', body: { text: body } });
      toast(`Resposta salva em ${saved.path}`);
      if (state.vault) refreshVault();
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-save-analysis]');
    if (!btn) return;
    btn.disabled = true;
    try {
      const saved = await api('/api/vault/analysis', { method: 'POST', body: { analysisId: btn.dataset.saveAnalysis } });
      toast(`Análise salva em ${saved.path}`);
      if (state.vault) refreshVault();
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  /* metas */
  const goalModal = $('#goalModal');
  $('#addGoalBtn').addEventListener('click', () => goalModal.showModal());
  $('#quickGoalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api('/api/goals', {
        method: 'POST',
        body: {
          title: form.get('title'),
          metric: form.get('metric'),
          target: Number(form.get('target')),
          current: Number(form.get('current')) || 0,
          unit: form.get('unit'),
          period: form.get('period'),
        },
      });
      goalModal.close();
      e.currentTarget.reset();
      await refreshCommercial();
      toast('Meta criada.');
    } catch (error) {
      toast(error.message, true);
    }
  });

  /* análise */
  const dropzone = $('#dropzone');
  const fileInput = $('#fileInput');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') fileInput.click();
  });
  fileInput.addEventListener('change', () => setSelectedFile(fileInput.files[0] || null));
  ['dragenter', 'dragover'].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.add('drag');
    }),
  );
  ['dragleave', 'drop'].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag');
    }),
  );
  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files[0];
    if (file) {
      fileInput.files = e.dataTransfer.files;
      setSelectedFile(file);
    }
  });
  $('#siteUrl').addEventListener('input', () => {
    $('#analyzeBtn').disabled = !state.selectedAnalysis && !$('#siteUrl').value.trim();
  });
  $('#siteBtn').addEventListener('click', () => {
    const url = $('#siteUrl').value.trim();
    if (!url) return toast('Cole um link de site.', true);
    runSiteAnalysis(url);
  });
  $('#analyzeBtn').addEventListener('click', () => {
    if (state.selectedAnalysis) runFileAnalysis(state.selectedAnalysis);
    else if ($('#siteUrl').value.trim()) runSiteAnalysis($('#siteUrl').value.trim());
  });
  $('#compareBtn').addEventListener('click', async () => {
    if (state.compareSelection.length !== 2) return;
    const [a, b] = state.compareSelection;
    try {
      renderComparison(await api(`/api/analyses/compare?a=${a}&b=${b}`));
    } catch (error) {
      toast(error.message, true);
    }
  });

  /* comercial */
  $$('#commercialTabs .tab').forEach((tab) =>
    tab.addEventListener('click', () => {
      $$('#commercialTabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
      $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab.dataset.tab}`));
    }),
  );
  bindCommercial();
}

async function runFileAnalysis(file) {
  if (!state.config?.providers.find((p) => p.name === 'gemini')?.configured) {
    toast('Análise precisa da chave do Gemini.', true);
    $('#keysModal').showModal();
    return;
  }
  if (file.size > 30 * 1024 * 1024) return toast('Arquivo acima de 30 MB.', true);
  const btn = $('#analyzeBtn');
  btn.disabled = true;
  btn.textContent = 'Analisando…';
  $('#resultEmpty').hidden = false;
  $('#resultEmpty').innerHTML = '<div class="result-empty-mark">◠ ◡</div><p>Lendo e avaliando…</p>';
  $('#resultContent').hidden = true;
  try {
    const result = await api('/api/analysis/file', {
      method: 'POST',
      body: { name: file.name, mime: file.type, base64: await fileToBase64(file), prompt: $('#analysisPrompt').value.trim() },
    });
    renderAnalysis({ ...result, createdAt: new Date().toISOString() });
    toast('Análise concluída.');
    refreshAnalyses();
  } catch (error) {
    $('#resultEmpty').innerHTML = `<div class="result-empty-mark">✕</div><p>${esc(error.message)}</p>`;
    toast(error.message, true);
  } finally {
    btn.textContent = 'Analisar';
    btn.disabled = !state.selectedAnalysis && !$('#siteUrl').value.trim();
  }
}

async function runSiteAnalysis(url) {
  if (!state.config?.providers.find((p) => p.name === 'gemini')?.configured) {
    toast('Análise precisa da chave do Gemini.', true);
    $('#keysModal').showModal();
    return;
  }
  const btn = $('#siteBtn');
  btn.disabled = true;
  btn.textContent = 'Analisando…';
  try {
    const result = await api('/api/analysis/site', {
      method: 'POST',
      body: { url, prompt: $('#analysisPrompt').value.trim() },
    });
    renderAnalysis({ ...result, createdAt: new Date().toISOString() });
    toast('Análise do site concluída.');
    refreshAnalyses();
  } catch (error) {
    toast(error.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Analisar link';
  }
}

function bindCommercial() {
  const post = (formId, path, mapper) =>
    $(formId).addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      try {
        await api(path, { method: 'POST', body: mapper(form) });
        e.currentTarget.reset();
        await refreshCommercial();
        toast('Registrado.');
      } catch (error) {
        toast(error.message, true);
      }
    });

  post('#leadForm', '/api/leads', (f) => Object.fromEntries(f.entries()));
  post('#proposalForm', '/api/proposals', (f) => ({ ...Object.fromEntries(f.entries()), amount: f.get('amount') ? Number(f.get('amount')) : null }));
  post('#txForm', '/api/transactions', (f) => ({ ...Object.fromEntries(f.entries()), amount: Number(f.get('amount')) }));
  post('#goalForm', '/api/goals', (f) => ({
    ...Object.fromEntries(f.entries()),
    target: Number(f.get('target')),
    current: Number(f.get('current')) || 0,
  }));
  post('#oppForm', '/api/opportunities', (f) => Object.fromEntries(f.entries()));

  document.addEventListener('change', async (e) => {
    const lead = e.target.closest('[data-id]');
    if (lead && lead.classList.contains('status-select')) {
      try {
        await api(`/api/leads/${lead.dataset.id}`, { method: 'PATCH', body: { status: lead.value } });
        await refreshCommercial();
        toast('Estágio atualizado.');
      } catch (error) {
        toast(error.message, true);
      }
    }
    const proposal = e.target.closest('[data-proposal]');
    if (proposal) {
      try {
        await api(`/api/proposals/${proposal.dataset.proposal}`, { method: 'PATCH', body: { status: proposal.value } });
        await refreshCommercial();
        toast('Proposta atualizada.');
      } catch (error) {
        toast(error.message, true);
      }
    }
  });

  document.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-lead],[data-del-proposal],[data-del-tx],[data-del-goal],[data-del-opp]');
    if (!del) return;
    if (!confirm('Excluir este registro?')) return;
    const map = {
      'data-del-lead': '/api/leads',
      'data-del-proposal': '/api/proposals',
      'data-del-tx': '/api/transactions',
      'data-del-goal': '/api/goals',
      'data-del-opp': '/api/opportunities',
    };
    for (const [attr, base] of Object.entries(map)) {
      const id = del.getAttribute(attr);
      if (!id) continue;
      try {
        await api(`${base}/${id}`, { method: 'DELETE' });
        await refreshCommercial();
        toast('Removido.');
      } catch (error) {
        toast(error.message, true);
      }
      return;
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
