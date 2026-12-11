import db, { fts, id, now } from './db.mjs';

const MAX_IMPORTANCE = 5;

function insertFts(memoryId, kind, key, value) {
  if (!fts.enabled) return;
  db.prepare('INSERT INTO memories_fts (memory_id, body) VALUES (?, ?)').run(
    memoryId,
    `${kind} ${key} ${value}`,
  );
}

export function addMemory({ kind = 'fato', key, value, importance = 3, source = 'manual' }) {
  if (!key || !value) throw new Error('Memória exige key e value.');
  const stamp = now();
  const memoryId = id();
  const safeImportance = Math.min(MAX_IMPORTANCE, Math.max(1, Number(importance) || 3));
  db.prepare(
    `INSERT INTO memories (id, kind, key, value, importance, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(memoryId, kind, key, value, safeImportance, source, stamp, stamp);
  insertFts(memoryId, kind, key, value);
  return getMemory(memoryId);
}

export function getMemory(memoryId) {
  return db.prepare('SELECT * FROM memories WHERE id = ?').get(memoryId);
}

export function updateMemory(memoryId, patch) {
  const current = getMemory(memoryId);
  if (!current) throw new Error('Memória não encontrada.');
  const next = {
    kind: patch.kind ?? current.kind,
    key: patch.key ?? current.key,
    value: patch.value ?? current.value,
    importance: patch.importance ?? current.importance,
  };
  db.prepare(
    'UPDATE memories SET kind = ?, key = ?, value = ?, importance = ?, updated_at = ? WHERE id = ?',
  ).run(next.kind, next.key, next.value, next.importance, now(), memoryId);
  if (fts.enabled) {
    db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(memoryId);
    insertFts(memoryId, next.kind, next.key, next.value);
  }
  return getMemory(memoryId);
}

export function deleteMemory(memoryId) {
  if (fts.enabled) db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(memoryId);
  db.prepare('DELETE FROM memories WHERE id = ?').run(memoryId);
}

export function listMemories({ kind, limit = 100 } = {}) {
  if (kind) {
    return db
      .prepare('SELECT * FROM memories WHERE kind = ? ORDER BY importance DESC, updated_at DESC LIMIT ?')
      .all(kind, limit);
  }
  return db
    .prepare('SELECT * FROM memories ORDER BY importance DESC, updated_at DESC LIMIT ?')
    .all(limit);
}

function sanitizeQuery(query) {
  const terms = String(query)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g);
  if (!terms) return null;
  return [...new Set(terms)].slice(0, 8).join(' OR ');
}

/** Busca memórias relevantes. Sempre inclui regras e preferências de alta importância. */
export function searchMemory(query, limit = 8) {
  const pinned = db
    .prepare(
      `SELECT * FROM memories
       WHERE kind IN ('regra', 'preferencia') AND importance >= 4
       ORDER BY importance DESC, updated_at DESC LIMIT 5`,
    )
    .all();

  const match = sanitizeQuery(query);
  let hits = [];
  if (match) {
    if (fts.enabled) {
      hits = db
        .prepare(
          `SELECT m.* FROM memories_fts f
           JOIN memories m ON m.id = f.memory_id
           WHERE memories_fts MATCH ?
           ORDER BY m.importance DESC, rank
           LIMIT ?`,
        )
        .all(match, limit);
    } else {
      const like = `%${String(query).trim()}%`;
      hits = db
        .prepare(
          `SELECT * FROM memories
           WHERE key LIKE ? OR value LIKE ?
           ORDER BY importance DESC, updated_at DESC LIMIT ?`,
        )
        .all(like, like, limit);
    }
  }

  const seen = new Set();
  const merged = [];
  for (const item of [...pinned, ...hits]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged.slice(0, limit + pinned.length);
}

export function memoryContextBlock(query) {
  const memories = searchMemory(query);
  if (!memories.length) return '';
  const lines = memories.map((m) => {
    const prefix = { regra: 'REGRA', preferencia: 'PREFERÊNCIA', erro: 'ERRO APRENDIDO' }[m.kind] || 'FATO';
    return `- [${prefix}] ${m.key}: ${m.value}`;
  });
  return `## Memória persistente relevante\n${lines.join('\n')}`;
}
