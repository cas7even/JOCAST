import db, { id, now } from './db.mjs';

export const LEAD_STATUSES = ['novo', 'interessado', 'proposta', 'venda', 'recebido', 'perdido'];
const LEAD_LABELS = {
  novo: 'Oportunidade encontrada',
  interessado: 'Cliente interessado',
  proposta: 'Proposta enviada',
  venda: 'Venda confirmada',
  recebido: 'Dinheiro recebido',
  perdido: 'Perdido',
};

function ensureStatus(status, allowed) {
  if (status && !allowed.includes(status)) throw new Error(`Status inválido: ${status}`);
}

/* ---------------- Oportunidades ---------------- */

export function createOpportunity({ title, summary = '', data = null, status = 'ideia' }) {
  if (!title) throw new Error('Título obrigatório.');
  const stamp = now();
  const opId = id();
  db.prepare(
    'INSERT INTO opportunities (id, title, status, summary, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(opId, title, status, summary, data ? JSON.stringify(data) : null, stamp, stamp);
  return getOpportunity(opId);
}

export function getOpportunity(opId) {
  const row = db.prepare('SELECT * FROM opportunities WHERE id = ?').get(opId);
  if (!row) return null;
  let data = null;
  try {
    data = row.data ? JSON.parse(row.data) : null;
  } catch {
    data = null;
  }
  return { ...row, data };
}

export function listOpportunities() {
  return db.prepare('SELECT * FROM opportunities ORDER BY updated_at DESC').all().map((r) => getOpportunity(r.id));
}

export function updateOpportunity(opId, patch) {
  const current = getOpportunity(opId);
  if (!current) throw new Error('Oportunidade não encontrada.');
  const next = {
    title: patch.title ?? current.title,
    status: patch.status ?? current.status,
    summary: patch.summary ?? current.summary,
    data: patch.data !== undefined ? JSON.stringify(patch.data) : current.data ? JSON.stringify(current.data) : null,
  };
  db.prepare('UPDATE opportunities SET title = ?, status = ?, summary = ?, data = ?, updated_at = ? WHERE id = ?').run(
    next.title,
    next.status,
    next.summary,
    next.data,
    now(),
    opId,
  );
  return getOpportunity(opId);
}

export function deleteOpportunity(opId) {
  db.prepare('DELETE FROM opportunities WHERE id = ?').run(opId);
  return { removed: true };
}

/* ---------------- Leads ---------------- */

export function createLead(input) {
  if (!input.name) throw new Error('Nome obrigatório.');
  ensureStatus(input.status, LEAD_STATUSES);
  const stamp = now();
  const leadId = id();
  db.prepare(
    `INSERT INTO leads (id, name, company, country, segment, website, email, phone, source, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    leadId,
    input.name,
    input.company ?? null,
    input.country ?? null,
    input.segment ?? null,
    input.website ?? null,
    input.email ?? null,
    input.phone ?? null,
    input.source ?? null,
    input.status ?? 'novo',
    input.notes ?? null,
    stamp,
    stamp,
  );
  return getLead(leadId);
}

export function getLead(leadId) {
  return db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId) ?? null;
}

export function listLeads() {
  return db.prepare('SELECT * FROM leads ORDER BY updated_at DESC').all();
}

export function updateLead(leadId, patch) {
  const current = getLead(leadId);
  if (!current) throw new Error('Lead não encontrado.');
  ensureStatus(patch.status, LEAD_STATUSES);
  const fields = ['name', 'company', 'country', 'segment', 'website', 'email', 'phone', 'source', 'status', 'notes'];
  const next = Object.fromEntries(fields.map((f) => [f, patch[f] !== undefined ? patch[f] : current[f]]));
  db.prepare(
    `UPDATE leads SET name = ?, company = ?, country = ?, segment = ?, website = ?, email = ?, phone = ?, source = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?`,
  ).run(
    next.name,
    next.company,
    next.country,
    next.segment,
    next.website,
    next.email,
    next.phone,
    next.source,
    next.status,
    next.notes,
    now(),
    leadId,
  );
  return getLead(leadId);
}

export function deleteLead(leadId) {
  db.prepare('DELETE FROM leads WHERE id = ?').run(leadId);
  return { removed: true };
}

/* ---------------- Propostas ---------------- */

export function createProposal(input) {
  if (!input.title) throw new Error('Título obrigatório.');
  const stamp = now();
  const proposalId = id();
  db.prepare(
    'INSERT INTO proposals (id, lead_id, title, amount, currency, status, sent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    proposalId,
    input.leadId ?? null,
    input.title,
    input.amount != null ? Number(input.amount) : null,
    input.currency ?? 'BRL',
    input.status ?? 'rascunho',
    input.sentAt ?? null,
    stamp,
  );
  return getProposal(proposalId);
}

export function getProposal(proposalId) {
  return db.prepare('SELECT * FROM proposals WHERE id = ?').get(proposalId) ?? null;
}

export function listProposals() {
  return db.prepare('SELECT * FROM proposals ORDER BY created_at DESC').all();
}

export function updateProposal(proposalId, patch) {
  const current = getProposal(proposalId);
  if (!current) throw new Error('Proposta não encontrada.');
  const next = {
    title: patch.title ?? current.title,
    amount: patch.amount !== undefined ? (patch.amount == null ? null : Number(patch.amount)) : current.amount,
    status: patch.status ?? current.status,
    sent_at: patch.sentAt !== undefined ? patch.sentAt : current.sent_at,
  };
  db.prepare('UPDATE proposals SET title = ?, amount = ?, status = ?, sent_at = ? WHERE id = ?').run(
    next.title,
    next.amount,
    next.status,
    next.sent_at,
    proposalId,
  );
  return getProposal(proposalId);
}

export function deleteProposal(proposalId) {
  db.prepare('DELETE FROM proposals WHERE id = ?').run(proposalId);
  return { removed: true };
}

/* ---------------- Lançamentos financeiros ---------------- */

export function createTransaction(input) {
  if (!['receita', 'despesa'].includes(input.kind)) throw new Error('Tipo deve ser receita ou despesa.');
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Valor inválido.');
  const stamp = now();
  const txId = id();
  db.prepare(
    'INSERT INTO transactions (id, kind, amount, currency, description, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(txId, input.kind, amount, input.currency ?? 'BRL', input.description ?? null, input.occurredAt ?? stamp, stamp);
  return db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
}

export function listTransactions(limit = 200) {
  return db.prepare('SELECT * FROM transactions ORDER BY occurred_at DESC LIMIT ?').all(limit);
}

export function deleteTransaction(txId) {
  db.prepare('DELETE FROM transactions WHERE id = ?').run(txId);
  return { removed: true };
}

/* ---------------- Metas ---------------- */

export function createGoal(input) {
  if (!input.title || !input.metric) throw new Error('Título e métrica são obrigatórios.');
  const target = Number(input.target);
  if (!Number.isFinite(target) || target <= 0) throw new Error('Alvo inválido.');
  const stamp = now();
  const goalId = id();
  db.prepare(
    'INSERT INTO goals (id, title, metric, target, current, unit, period, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(goalId, input.title, input.metric, target, Number(input.current) || 0, input.unit ?? null, input.period ?? null, stamp, stamp);
  return getGoal(goalId);
}

export function getGoal(goalId) {
  return db.prepare('SELECT * FROM goals WHERE id = ?').get(goalId) ?? null;
}

export function listGoals() {
  return db.prepare('SELECT * FROM goals ORDER BY created_at ASC').all();
}

export function updateGoal(goalId, patch) {
  const current = getGoal(goalId);
  if (!current) throw new Error('Meta não encontrada.');
  const next = {
    title: patch.title ?? current.title,
    metric: patch.metric ?? current.metric,
    target: patch.target != null ? Number(patch.target) : current.target,
    current: patch.current != null ? Number(patch.current) : current.current,
    unit: patch.unit ?? current.unit,
    period: patch.period ?? current.period,
  };
  db.prepare('UPDATE goals SET title = ?, metric = ?, target = ?, current = ?, unit = ?, period = ?, updated_at = ? WHERE id = ?').run(
    next.title,
    next.metric,
    next.target,
    next.current,
    next.unit,
    next.period,
    now(),
    goalId,
  );
  return getGoal(goalId);
}

export function deleteGoal(goalId) {
  db.prepare('DELETE FROM goals WHERE id = ?').run(goalId);
  return { removed: true };
}

/* ---------------- Painel comercial (só dados reais) ---------------- */

export function dashboard() {
  const leads = listLeads();
  const proposals = listProposals();
  const txs = listTransactions(1000);
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0]));
  for (const lead of leads) if (byStatus[lead.status] !== undefined) byStatus[lead.status] += 1;

  const receitas = txs.filter((t) => t.kind === 'receita').reduce((s, t) => s + t.amount, 0);
  const despesas = txs.filter((t) => t.kind === 'despesa').reduce((s, t) => s + t.amount, 0);
  const pipeline = proposals
    .filter((p) => ['rascunho', 'enviada', 'negociacao'].includes(p.status))
    .reduce((s, p) => s + (p.amount ?? 0), 0);

  const conversion = (from, to) => (byStatus[from] > 0 ? Math.round((byStatus[to] / byStatus[from]) * 100) : null);

  const goals = listGoals().map((g) => ({
    id: g.id,
    title: g.title,
    metric: g.metric,
    target: g.target,
    current: g.current,
    unit: g.unit,
    percent: g.target > 0 ? Math.min(100, Math.round((g.current / g.target) * 100)) : 0,
    period: g.period,
  }));

  // Registra a evolução real da média das metas (1 ponto por dia).
  const average = goals.length ? Math.round(goals.reduce((s, g) => s + g.percent, 0) / goals.length) : 0;
  const stamp = now();
  db.prepare('INSERT OR REPLACE INTO goal_history (day, percent, created_at) VALUES (?, ?, ?)').run(
    stamp.slice(0, 10),
    average,
    stamp,
  );
  const history = db
    .prepare('SELECT day, percent FROM goal_history ORDER BY day DESC LIMIT 14')
    .all()
    .reverse();

  return {
    funil: LEAD_STATUSES.map((status) => ({ status, label: LEAD_LABELS[status], count: byStatus[status] })),
    totais: {
      leads: leads.length,
      propostas: proposals.length,
      receitas,
      despesas,
      lucro: receitas - despesas,
      pipeline,
    },
    conversao: {
      propostaParaVenda: conversion('proposta', 'venda'),
      interessadoParaProposta: conversion('interessado', 'proposta'),
      vendaParaRecebido: conversion('venda', 'recebido'),
    },
    metas: goals,
    metaMedia: average,
    historico: history,
    atualizadoEm: stamp,
    aviso: 'Todos os números vêm de registros manuais. Nada é estimado ou inventado.',
  };
}
