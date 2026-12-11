import { roleProvider, readConfig } from './config.mjs';

export class ProviderError extends Error {
  constructor(message, { code = 'PROVIDER_ERROR', status = 502, providerStatus } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = status;
    this.providerStatus = providerStatus;
  }
}

function endpoint(baseUrl, suffix) {
  return `${baseUrl.replace(/\/+$/, '')}${suffix}`;
}

async function postJson(url, { headers, body, timeoutMs, code }) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new ProviderError(`Falha de rede ao chamar ${new URL(url).host}: ${error.message}`, {
      code: 'NETWORK',
      status: 504,
    });
  }
  const raw = await response.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    /* resposta não-JSON */
  }
  if (!response.ok) {
    const detail =
      data?.error?.message || data?.message || raw.slice(0, 400) || `HTTP ${response.status}`;
    throw new ProviderError(`Erro do provedor (${response.status}): ${detail}`, {
      code,
      status: response.status === 429 ? 429 : 502,
      providerStatus: response.status,
    });
  }
  return data;
}

/** Chamada de texto/visão usando a interface OpenAI-compatível. */
export async function chat({
  role = 'brain',
  messages,
  temperature = 0.4,
  maxTokens = 2000,
  timeoutMs = 120000,
}) {
  const provider = roleProvider(role);
  if (!provider.apiKey) {
    throw new ProviderError(
      `Provedor "${provider.name}" sem chave. Defina ${provider.apiKeyEnv} no arquivo .env.`,
      { code: 'NO_KEY', status: 400 },
    );
  }
  const models = [...new Set([provider.model, ...(provider.fallbackModels ?? [])].filter(Boolean))];
  let lastError;

  for (const model of models) {
    try {
      let budget = maxTokens;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const data = await postJson(endpoint(provider.baseUrl, '/chat/completions'), {
          headers: { authorization: `Bearer ${provider.apiKey}` },
          body: {
            model,
            messages,
            temperature,
            max_tokens: budget,
          },
          timeoutMs,
          code: 'CHAT',
        });
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text === 'string' && text.trim()) {
          return {
            text: text.trim(),
            model: data.model || model,
            provider: provider.name,
            usage: data.usage ?? null,
          };
        }
        const finish = data?.choices?.[0]?.finish_reason;
        if (finish === 'length' && attempt === 0) {
          budget = Math.min(8000, budget * 4);
          continue;
        }
        throw new ProviderError(`O modelo ${model} retornou resposta vazia (${finish || 'sem motivo'}).`, {
          code: 'EMPTY',
        });
      }
    } catch (error) {
      lastError = error;
      const modelGone =
        error.providerStatus === 404 || /no longer available|not found|not supported/i.test(error.message);
      if (!modelGone || model === models[models.length - 1]) throw error;
      console.warn(`[provider] modelo ${model} indisponível; tentando o próximo.`);
    }
  }
  throw lastError ?? new ProviderError('Nenhum modelo disponível para esta chamada.', { code: 'NO_MODEL' });
}

/** Chamada multimodal nativa do Gemini (imagens, PDFs, áudio). */
export async function geminiParts({
  parts,
  system,
  model,
  timeoutMs = 180000,
  temperature = 0.2,
  maxOutputTokens = 8000,
}) {
  const cfg = readConfig();
  const gemini = cfg.providers.gemini;
  const apiKey = process.env[gemini.apiKeyEnv];
  if (!apiKey) {
    throw new ProviderError(
      'Recurso multimodal (visão, análise, áudio ou transcrição) exige GEMINI_API_KEY. Defina a chave no arquivo .env.',
      { code: 'NO_KEY', status: 400 },
    );
  }

  const models = [
    ...new Set([model, gemini.model, ...(gemini.fallbackModels ?? [])].filter(Boolean)),
  ];
  let lastError;

  for (const chosenModel of models) {
    try {
      let budget = maxOutputTokens;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const body = {
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature, maxOutputTokens: budget },
        };
        if (system) body.systemInstruction = { parts: [{ text: system }] };
        const data = await postJson(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          { headers: {}, body, timeoutMs, code: 'GEMINI' },
        );
        const candidate = data?.candidates?.[0];
        const text = (candidate?.content?.parts ?? [])
          .filter((p) => !p.thought)
          .map((p) => p.text)
          .filter(Boolean)
          .join('\n')
          .trim();
        if (text) return { text, model: chosenModel, provider: 'gemini' };

        const reason = candidate?.finishReason || data?.promptFeedback?.blockReason || 'sem conteúdo';
        if (reason === 'MAX_TOKENS' && attempt === 0) {
          budget = Math.min(16000, budget * 2);
          continue;
        }
        throw new ProviderError(`Gemini não retornou texto (${reason}).`, { code: 'EMPTY' });
      }
    } catch (error) {
      lastError = error;
      const modelGone =
        error.providerStatus === 404 || /no longer available|not found|not supported/i.test(error.message);
      if (!modelGone || chosenModel === models[models.length - 1]) throw error;
      console.warn(`[gemini] modelo ${chosenModel} indisponível; tentando o próximo.`);
    }
  }
  throw lastError ?? new ProviderError('Nenhum modelo Gemini disponível.', { code: 'NO_MODEL' });
}

/** Transcrição de áudio: Gemini nativo; se não houver chave, Groq Whisper. */
export async function transcribe({ base64, mime = 'audio/wav', language = 'pt' }) {
  const cfg = readConfig();
  const geminiKey = process.env[cfg.providers.gemini.apiKeyEnv];

  if (!geminiKey) {
    const groq = cfg.providers.groq;
    const groqKey = process.env[groq.apiKeyEnv];
    if (!groqKey) {
      throw new ProviderError(
        'Transcrição exige GEMINI_API_KEY ou GROQ_API_KEY. Configure uma das duas no .env.',
        { code: 'NO_KEY', status: 400 },
      );
    }
    const form = new FormData();
    form.append('file', new Blob([Buffer.from(base64, 'base64')], { type: mime }), 'audio.wav');
    form.append('model', 'whisper-large-v3-turbo');
    if (language) form.append('language', language);
    form.append('response_format', 'json');
    let response;
    try {
      response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { authorization: `Bearer ${groqKey}` },
        body: form,
        signal: AbortSignal.timeout(120000),
      });
    } catch (error) {
      throw new ProviderError(`Falha de rede na transcrição: ${error.message}`, { code: 'NETWORK', status: 504 });
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new ProviderError(`Groq recusou a transcrição (${response.status}): ${data?.error?.message ?? 'erro'}`, {
        code: 'TRANSCRIBE',
        status: response.status === 429 ? 429 : 502,
      });
    }
    return { text: String(data.text ?? '').trim(), model: 'whisper-large-v3-turbo' };
  }

  const result = await geminiParts({
    model: cfg.hearing.model,
    parts: [
      { inlineData: { mimeType: mime, data: base64 } },
      {
        text: `Transcreva literalmente o áudio em ${language === 'pt' ? 'português do Brasil' : language}. Responda apenas com a transcrição, sem comentários. Se não houver fala inteligível, responda exatamente: [sem fala].`,
      },
    ],
    temperature: 0,
  });
  const text = result.text.trim();
  if (!text || /^\[sem fala\]$/i.test(text)) return { text: '', model: result.model };
  return { text, model: result.model };
}

export async function listModels(role = 'brain') {
  const provider = roleProvider(role);
  if (!provider.apiKey) {
    throw new ProviderError(`Provedor "${provider.name}" sem chave.`, { code: 'NO_KEY', status: 400 });
  }
  const response = await fetch(endpoint(provider.baseUrl, '/models'), {
    headers: { authorization: `Bearer ${provider.apiKey}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new ProviderError(`Não foi possível listar modelos (HTTP ${response.status}).`);
  }
  const data = await response.json();
  return (data.data ?? []).map((m) => m.id);
}
