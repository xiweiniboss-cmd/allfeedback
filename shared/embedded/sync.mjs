// Each Worker stays self-contained. Check all boundaries before writing.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || resolve(here, '../../..'));
const write = process.argv.includes('--write');
const plan = new Map();
const read = path => readFileSync(path, 'utf8');
const targets = ['douyinqushuiyintest', 'bilibilishipinjiexitest', 'kuaishoujiexi',
  'xiaohongshuqushuiyintest', 'youtubejiexisite', 'weibojiexiceshi'];

function substitute(source, pattern, content, path) {
  if (source.match(pattern)?.length !== 1 || content.match(pattern)?.length !== 1) {
    throw Error('Missing or ambiguous ' + pattern + ' in ' + path);
  }
  return source.replace(pattern, () => content);
}

// Use the same R2 reader as the feedback dashboard, hub and X. Only the
// module export keywords are removed for the inline copies.
const rangePattern = /^\/\/ BEGIN shared chat range$[\s\S]*?^\/\/ END shared chat range$/gm;
const range = '// BEGIN shared chat range\n' +
  read(resolve(here, '../chat-range.js')).trimEnd().replace(/^export /gm, '') +
  '\n// END shared chat range';
const chatPath = resolve(here, 'live-chat.js');
const chat = read(chatPath);
const rendered = substitute(chat, rangePattern, range, chatPath);
if (rendered !== chat) plan.set(chatPath, rendered);
const blocks = [
  [/^\/\/ ==== parse-log v\d+ BEGIN ====$[\s\S]*?^\/\/ ==== parse-log v\d+ END ====$/gm,
    read(resolve(here, 'parse-log.js')).trimEnd()],
  [/^\/\/ ==== live-chat v\d+ BEGIN ====$[\s\S]*?^\/\/ ==== live-chat v\d+ END ====$/gm,
    rendered.trimEnd()],
];
for (const repo of targets) {
  const path = resolve(root, repo, repo === 'weibojiexiceshi' ? 'worker.js' : '_worker.js');
  const prior = read(path);
  if (!/^function withTimeout\(/m.test(prior)) throw Error('Sync backend admission first: ' + repo);
  let next = prior;
  for (const [pattern, content] of blocks) next = substitute(next, pattern, content, path);
  if (next !== prior) plan.set(path, next);
}

// Standalone chat implementations retain their own imports and authentication.
const writePattern = /^    \/\/ BEGIN shared chat write$[\s\S]*?^    \/\/ END shared chat write$/gm;
const writes = rendered.match(writePattern);
if (writes?.length !== 1) throw Error('Invalid shared chat write boundaries');
const standalone = ['Tiktokshipingjiexitest/lib/live-chat.js', 'insjiexi/src/live-chat.js'];
if (existsSync(resolve(root, 'threadsjiexi'))) standalone.push('threadsjiexi/src/live-chat.js');
for (const file of standalone) {
  const path = resolve(root, file);
  const prior = read(path);
  const next = substitute(substitute(prior, writePattern, writes[0], path), rangePattern, range, path);
  if (next !== prior) plan.set(path, next);
}

for (const [path, content] of plan) {
  console.log(write ? 'sync' : 'drift', path);
  if (write) writeFileSync(path, content);
}
if (plan.size && !write) process.exitCode = 1;
