import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CHROME =
  process.env.CHROME_PATH ||
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe');
const URL = process.env.JOCAST_URL || 'http://127.0.0.1:3210/';
const OUT = path.resolve(import.meta.dirname, '..', 'data', 'layout', `run-${Date.now()}`);
fs.mkdirSync(OUT, { recursive: true });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jocast-chrome-'));
const chrome = spawn(
  CHROME,
  ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function debuggerUrl() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch('http://127.0.0.1:9333/json/list');
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* ainda subindo */
    }
    await sleep(250);
  }
  throw new Error('Chrome não abriu a porta de depuração.');
}

const ws = new WebSocket(await debuggerUrl());
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  }
});
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

await send('Page.enable');
await send('Runtime.enable');

const measure = `(() => {
  const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
  const overlaps = (a, b) => a && b && a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
  const goals = r('.goals-panel'), responses = r('.responses-panel'), eyes = r('.eyes-wrap'), dock = r('.dock');
  return {
    viewport: { w: innerWidth, h: innerHeight },
    goals, responses, eyes, dock,
    overlap: { goalsEyes: overlaps(goals, eyes), responsesEyes: overlaps(responses, eyes), goalsDock: overlaps(goals, dock), responsesDock: overlaps(responses, dock) },
    hOverflow: document.documentElement.scrollWidth > innerWidth,
    vOverflow: document.documentElement.scrollHeight > innerHeight,
    provider: document.querySelector('#providerBar')?.hidden === false,
  };
})()`;

// navega até o app
await send('Page.navigate', { url: URL });
await sleep(1800);

const viewports = [
  { name: 'desktop-1366', width: 1366, height: 768, dpr: 1 },
  { name: 'notebook-1280', width: 1280, height: 800, dpr: 1 },
  { name: 'small-1024', width: 1024, height: 768, dpr: 1 },
  { name: 'phone-390', width: 390, height: 844, dpr: 2 },
];

const report = [];
for (const vp of viewports) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: vp.dpr,
    mobile: vp.width < 700,
  });
  await sleep(500);
  const res = await send('Runtime.evaluate', { expression: measure, returnByValue: true });
  const data = res.result.value;
  report.push({ page: 'painel', ...vp, ...data });

  // Análise
  await send('Runtime.evaluate', {
    expression: `document.querySelector('.nav-btn[data-page="analysis"]').click()`,
  });
  await sleep(400);
  const analysis = await send('Runtime.evaluate', {
    expression: `(() => { const g=document.querySelector('.analysis-grid'); const b=g?.getBoundingClientRect(); return { grid: b ? {w:Math.round(b.width),h:Math.round(b.height)} : null, cols: g ? getComputedStyle(g).gridTemplateColumns : null, overflow: document.documentElement.scrollWidth > innerWidth }; })()`,
    returnByValue: true,
  });
  report.push({ page: 'analise', name: vp.name, ...analysis.result.value });

  // Comercial
  await send('Runtime.evaluate', {
    expression: `document.querySelector('.nav-btn[data-page="commercial"]').click()`,
  });
  await sleep(500);
  const commercial = await send('Runtime.evaluate', {
    expression: `(() => { const f=document.querySelector('#funnel').getBoundingClientRect(); const k=document.querySelector('#kpis').getBoundingClientRect(); return { funnel:{h:Math.round(f.height)}, kpis:{h:Math.round(k.height)}, overflow: document.documentElement.scrollWidth > innerWidth }; })()`,
    returnByValue: true,
  });
  report.push({ page: 'comercial', name: vp.name, ...commercial.result.value });

  // Notas
  await send('Runtime.evaluate', {
    expression: `document.querySelector('.nav-btn[data-page="notes"]').click()`,
  });
  await sleep(900);
  const notes = await send('Runtime.evaluate', {
    expression: `(() => { const g=document.querySelector('.notes-grid'); const b=g?.getBoundingClientRect(); return { grid: b ? {w:Math.round(b.width),h:Math.round(b.height)} : null, cols: g ? getComputedStyle(g).gridTemplateColumns : null, overflow: document.documentElement.scrollWidth > innerWidth, state: document.querySelector('#vaultState')?.textContent }; })()`,
    returnByValue: true,
  });
  report.push({ page: 'notas', name: vp.name, ...notes.result.value });

  // volta ao painel e captura
  await send('Runtime.evaluate', { expression: `document.querySelector('.nav-btn[data-page="panel"]').click()` });
  await sleep(500);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, `${vp.name}.png`), Buffer.from(shot.data, 'base64'));
}

console.log(JSON.stringify(report, null, 2));
ws.close();
chrome.kill();
await sleep(300);
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* perfil travado no Windows: ignora */
}
process.exit(0);
