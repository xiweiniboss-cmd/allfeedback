// Keep independently deployable, single-file Workers. Check by default.
// node shared/backend/sync.mjs [directory-of-sibling-checkouts] [--write]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const input = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const root = input ? resolve(input) : resolve(here, '../../..');
const write = process.argv.includes('--write');
const read = path => readFileSync(path, 'utf8');
const plan = new Map();
const client = read(resolve(here, '../media/client.mjs'));
const boundary = client.indexOf('\nexport {');
if (boundary < 0) throw new Error('Missing RedFox client exports');
const suffix = client.slice(0, boundary);
const marker = client.split('\n', 1)[0];
const budgetPath = resolve(root, 'alljiexi/budget/client.mjs');
if (read(budgetPath) !== client) plan.set(budgetPath, client);

const common = ['http', 'admission', 'quota', 'turnstile', 'parse-request', 'media-range', 'media-proxy', 'stats'];
const dashboard = ['admin-stats', 'dashboard'];
const pages = {
  douyinqushuiyintest: [...common, 'media-probe', 'admin', ...dashboard],
  bilibilishipinjiexitest: [...common, 'admin', ...dashboard],
  xiaohongshuqushuiyintest: [...common, 'admin', ...dashboard, 'xhs-ranking'],
  kuaishoujiexi: [...common, 'media-probe'],
  youtubejiexisite: ['stats', 'quota', 'media-range', ...dashboard],
};

// Reject an ambiguous boundary before rewriting any file.
function replaceBlock(source, id, path) {
  const name = 'shared/backend/' + id + '.js';
  const begin = '// BEGIN ' + name;
  const end = '// END ' + name;
  const start = source.indexOf(begin);
  const stop = source.indexOf(end);
  if (start < 0 || stop <= start || start !== source.lastIndexOf(begin) || stop !== source.lastIndexOf(end)) {
    throw new Error('Review ' + id + ' boundary in ' + path);
  }
  const text = read(resolve(here, id + '.js')).trimEnd();
  return source.slice(0, start + begin.length) + '\n' + text + '\n' + source.slice(stop);
}
for (const [repo, modules] of Object.entries(pages)) {
  const path = resolve(root, repo, '_worker.js');
  const original = read(path);
  const start = original.indexOf(marker);
  if (start < 0 || start !== original.lastIndexOf(marker) ||
      !original.trimEnd().endsWith('return protectionResponse(failure, cooldownUntil);\n}')) {
    throw new Error('Review budget client boundary in ' + path);
  }
  const prefix = modules.reduce((source, id) => replaceBlock(source, id, path), original.slice(0, start));
  const updated = prefix + suffix;
  if (original !== updated) plan.set(path, updated);
}
// These download handlers share range checks without the RedFox transport.
const downloadHandlers = ['weibojiexiceshi/worker.js', 'Tiktokshipingjiexitest/functions/api/dl.js',
  'insjiexi/src/worker.js'];
if (existsSync(resolve(root, 'threadsjiexi'))) downloadHandlers.push('threadsjiexi/src/worker.js');
for (const file of downloadHandlers) {
  const path = resolve(root, file);
  const original = read(path);
  const updated = replaceBlock(original, 'media-range', path);
  if (updated !== original) plan.set(path, updated);
}
// Pages Functions use ES modules instead of concatenated Workers.
const tiktokStats = resolve(root, 'Tiktokshipingjiexitest/lib/stats.js');
const tiktokSource = `// Generated from allfeedback/shared/backend/stats.js.
import { withTimeout } from './security.js';
const budgetDeadline = promise => withTimeout(promise, 2000);

` + read(resolve(here,'stats.js')) + '\nexport { recordParseStats };\n';
if (read(tiktokStats) !== tiktokSource) plan.set(tiktokStats, tiktokSource);
for (const name of ['chat-delivery.js', 'chat-range.js']) {
  const file = resolve(root, 'alljiexi/lib', name);
  const original = read(resolve(here, '..', name));
  if (read(file) !== original) plan.set(file, original);
}
// X uses the same range reader with its own chat transport and builds from src/.
const xRange = resolve(root, 'xxiazaibykele/src/chat-range.js');
if (existsSync(xRange)) {
  const source = read(resolve(here, '../chat-range.js'));
  if (read(xRange) !== source) plan.set(xRange, source);
}
for (const [path, content] of plan) {
  console.log(write ? 'sync' : 'drift', path);
  if (write) writeFileSync(path, content);
}
if (plan.size && !write) process.exitCode = 1;
