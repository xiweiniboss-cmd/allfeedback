// The single-file targets use ipLimitKey and the original chat schema.
// Standalone modules use separate imports and must not be overwritten.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv.slice(2).find(arg=>!arg.startsWith('--')) || resolve(here,'../../..'));
const targets = ['douyinqushuiyintest','bilibilishipinjiexitest','kuaishoujiexi',
  'xiaohongshuqushuiyintest','youtubejiexisite','weibojiexiceshi'];
const modules = ['parse-log','live-chat'].map(name=>({
  name, source:readFileSync(resolve(here,name+'.js'),'utf8').trimEnd(),
  pattern:new RegExp('// ==== '+name+' v\\d+ BEGIN ====[\\s\\S]*?// ==== '+name+' v\\d+ END ====','g')
}));
for (const repo of targets) {
  const path=resolve(root,repo,repo==='weibojiexiceshi'?'worker.js':'_worker.js');
  const prior=readFileSync(path,'utf8');
  let next=prior;
  for(const {name,source,pattern} of modules) {
    if(next.match(pattern)?.length!==1 || !source.match(pattern)) throw Error('Invalid '+name+' boundaries: '+repo);
    next=next.replace(pattern,()=>source);
  }
  if(next===prior)continue;
  if(process.argv.includes('--write'))writeFileSync(path,next);
  else { console.error('drift',path); process.exitCode=1; }
}
