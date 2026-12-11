import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AUDIO_DIR, readConfig } from './config.mjs';

const PYTHON = process.env.JOCAST_PYTHON || 'python';

function run(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Tempo esgotado ao gerar a voz.'));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`edge-tts falhou (código ${code}): ${stderr.trim().slice(-400)}`));
    });
  });
}

/** Gera áudio MP3 com edge-tts (gratuito, local, sem chave). */
export async function synthesize(text, overrides = {}) {
  const clean = String(text ?? '').trim();
  if (!clean) throw new Error('Texto vazio para síntese de voz.');
  if (clean.length > 4000) throw new Error('Texto muito longo para uma única síntese (máx. 4000).');

  const cfg = readConfig();
  const voice = overrides.voice || cfg.voice.voice;
  const rate = overrides.rate || cfg.voice.rate;
  const file = path.join(AUDIO_DIR, `${randomUUID()}.mp3`);

  await run(
    PYTHON,
    ['-m', 'edge_tts', '--text', clean, '--voice', voice, '--rate', rate, '--write-media', file],
    120000,
  );

  const buffer = await fs.readFile(file);
  fs.unlink(file).catch(() => {});
  return { buffer, mime: 'audio/mpeg', voice };
}

export async function listVoices(prefix = 'pt-BR') {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, ['-m', 'edge_tts', '--list-voices'], { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += c.toString()));
    child.stderr.on('data', (c) => (err += c.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(err || `edge-tts saiu com ${code}`));
      const voices = out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('Name') && line.includes(prefix))
        .map((line) => line.split(/\s{2,}/)[0])
        .filter(Boolean);
      resolve(voices);
    });
  });
}
