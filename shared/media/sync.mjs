// node shared/media/sync.mjs [directory-of-sibling-checkouts] [--write]
// No network, credentials or deployment actions.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const input = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const sites = input ? resolve(input) : resolve(here, '../../..');
const write = process.argv.includes('--write');
const read = name => readFileSync(resolve(here, name), 'utf8');

const video = read('video-save.js');
const marker = '  // Explicit opt-in.';
const start = video.indexOf(marker);
const end = video.indexOf('  function taskResult(');
if (start < 0 || end <= start || start !== video.lastIndexOf(marker)) {
  throw new Error('Review disk transfer boundaries in video-save.js');
}
const disk = video.slice(0, start) + read('disk.js').trimEnd() + '\n' + video.slice(end);
const parse = /  \/\/ BEGIN parse reuse\n[\s\S]*?  \/\/ END parse reuse/g;
if (disk.match(parse)?.length !== 1) throw new Error('Review parse reuse boundaries');
const updated = disk.replace(parse, () => '  // BEGIN parse reuse\n'+read('parse-fetch.js').trimEnd()+'\n\n  // END parse reuse');
if (updated !== video) {
  console.log(write ? 'sync' : 'drift', 'shared/media/video-save.js');
  if (write) writeFileSync(resolve(here, 'video-save.js'), updated);
  else process.exitCode = 1;
}

const cronPath = resolve(sites,'weibojiexiceshi/maintenance.js');
const cron = readFileSync(cronPath,'utf8');
const monitor = /\/\/ BEGIN shared media monitor[\s\S]*?\/\/ END shared media monitor/g;
if (cron.match(monitor)?.length !== 1 || read('monitor.js').match(monitor)?.length !== 1) {
  throw new Error('Review shared monitor boundaries');
}
const scheduled = cron.replace(monitor,()=>read('monitor.js').trim());
if (scheduled !== cron) {
  console.log(write ? 'sync' : 'drift', cronPath);
  if (write) writeFileSync(cronPath,scheduled);
  else process.exitCode = 1;
}

for (const directory of ['backend', 'embedded', 'frontend']) {
  const script = resolve(here, '..', directory, 'sync.mjs');
  const result = spawnSync(process.execPath, [script, sites, ...(write ? ['--write'] : [])], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}

const cards = spawnSync(process.execPath, [resolve(sites, 'alljiexi/scripts/sync-sites.mjs'),
  ...(write ? ['--write'] : [])], {stdio:'inherit'});
if (cards.error) throw cards.error;
if (cards.status !== 0) process.exitCode=1;
