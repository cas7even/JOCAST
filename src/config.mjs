import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** Carrega .env sem dependências externas. Variáveis já definidas no ambiente têm prioridade. */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadEnvFile(path.join(ROOT, '.env'));

export const DATA_DIR = process.env.JOCAST_DATA
  ? path.resolve(process.env.JOCAST_DATA)
  : path.join(ROOT, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const AUDIO_DIR = path.join(DATA_DIR, 'audio');
for (const dir of [DATA_DIR, UPLOADS_DIR, AUDIO_DIR]) fs.mkdirSync(dir, { recursive: true });

const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

export const DEFAULT_CONFIG = {
  assistant: {
    name: 'JOCAST',
    language: 'pt-BR',
    autoExtractMemory: true,
  },
  providers: {
    gemini: {
      kind: 'openai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKeyEnv: 'GEMINI_API_KEY',
      model: 'gemini-3.5-flash',
      fallbackModels: ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash'],
      supports: ['text', 'vision', 'audio', 'pdf'],
    },
    'gemini-lite': {
      kind: 'openai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKeyEnv: 'GEMINI_API_KEY',
      model: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'],
      supports: ['text'],
    },
    groq: {
      kind: 'openai',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKeyEnv: 'GROQ_API_KEY',
      model: 'llama-3.3-70b-versatile',
      supports: ['text', 'transcribe'],
    },
    openrouter: {
      kind: 'openai',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKeyEnv: 'OPENROUTER_API_KEY',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      supports: ['text'],
    },
  },
  roles: {
    brain: 'gemini',
    vision: 'gemini',
    fast: 'gemini-lite',
    transcribe: 'gemini',
  },
  voice: {
    provider: 'edge-tts',
    voice: 'pt-BR-FranciscaNeural',
    rate: '+0%',
  },
  hearing: {
    language: 'pt',
    provider: 'gemini',
    model: 'gemini-3.5-transcribe',
    fallbackModel: 'gemini-3.5-flash',
  },
  vault: {
    path: '',
    enabled: true,
    context: true,
    folder: 'JOCAST',
    maxContextNotes: 3,
  },
  profile: {
    name: '',
    region: '',
    business: '',
    offer: '',
    audience: '',
    differentiator: '',
    goals: '',
    tone: '',
    notes: '',
  },
};

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function merge(base, patch) {
  if (!isObject(base) || !isObject(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isObject(v) && isObject(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

export function readConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return structuredClone(DEFAULT_CONFIG);
  try {
    return merge(structuredClone(DEFAULT_CONFIG), JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function saveConfig(patch) {
  const next = merge(readConfig(), patch);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function apiKeyFor(providerName) {
  const cfg = readConfig();
  const provider = cfg.providers[providerName];
  if (!provider) return undefined;
  return process.env[provider.apiKeyEnv] || undefined;
}

export function providerStatus() {
  const cfg = readConfig();
  return Object.entries(cfg.providers).map(([name, p]) => ({
    name,
    model: p.model,
    supports: p.supports,
    configured: Boolean(process.env[p.apiKeyEnv]),
  }));
}

export function roleProvider(role) {
  const cfg = readConfig();
  const name = cfg.roles[role] ?? cfg.roles.brain;
  let provider = cfg.providers[name];
  if (!provider) throw new Error(`Provedor desconhecido para a função "${role}": ${name}`);
  let apiKey = process.env[provider.apiKeyEnv];
  let providerName = name;
  // Sem chave para a função, usa o primeiro provedor que tenha chave (texto).
  if (!apiKey) {
    const fallback = Object.entries(cfg.providers).find(([, p]) => process.env[p.apiKeyEnv]);
    if (fallback) {
      providerName = fallback[0];
      provider = fallback[1];
      apiKey = process.env[provider.apiKeyEnv];
    }
  }
  return { name: providerName, ...provider, apiKey };
}

export function publicConfig() {
  const cfg = readConfig();
  return {
    assistant: cfg.assistant,
    roles: cfg.roles,
    voice: cfg.voice,
    hearing: cfg.hearing,
    vault: cfg.vault,
    profile: cfg.profile,
    providers: providerStatus(),
  };
}
