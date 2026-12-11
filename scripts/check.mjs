import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function collect(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collect(full));
    else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = [
  path.join(ROOT, 'server.mjs'),
  ...collect(path.join(ROOT, 'src')),
  ...collect(path.join(ROOT, 'public')),
  ...collect(path.join(ROOT, 'scripts')),
];

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    console.log(`  ok   ${path.relative(ROOT, file)}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${path.relative(ROOT, file)}`);
    console.error(String(error.stderr || error.message).trim());
  }
}

console.log(`\n${files.length - failed} arquivo(s) ok, ${failed} com erro`);
process.exitCode = failed ? 1 : 0;
