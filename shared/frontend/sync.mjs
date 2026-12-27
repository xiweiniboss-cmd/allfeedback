// Synchronize self-contained Pages and Workers trees locally. No network calls.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = dirname(fileURLToPath(import.meta.url));
const root = resolve(base, process.argv.find((arg,i)=>i>1 && !arg.startsWith('--')) || '../../..');
const write = process.argv.includes('--write');
const paths = ['alljiexi/public','insjiexi/public','weibojiexiceshi/public',
  'bilibilishipinjiexitest','douyinqushuiyintest','kuaishoujiexi','xiaohongshuqushuiyintest',
  'youtubejiexisite','Tiktokshipingjiexitest','xxiazaibykele','bilibilitest/public'];
const pagesBuild = new Set(['douyinqushuiyintest','bilibilishipinjiexitest','kuaishoujiexi',
  'xiaohongshuqushuiyintest','Tiktokshipingjiexitest']);
// Direct uploads own their loaders. Legacy B uses a separate renderer and CSS,
// with no hero background or pet. Never overwrite these variants on --write.
const legacyOnly = new Set(['closure-motion.js', 'skins.css', 'closure.webp', 'rossi-pet.svg']);
let changed = 0;
function save(name,data) {
  const target = resolve(root,name);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if(existsSync(target) && readFileSync(target).equals(bytes)) return;
  console.log(write?'sync':'drift',name);
  if(write)writeFileSync(target,bytes);
  changed++;
}
const read = name => readFileSync(resolve(base,name),'utf8');
const season = read('season.js').trimEnd();
const label = read('coast-label.html').trimEnd();
function withSeason(s) {
  const pattern = /\/\/ BEGIN seasonal banner[\s\S]*?\/\/ END seasonal banner/g;
  if (s.match(pattern)?.length !== 1) throw Error('Review seasonal bootstrap boundaries');
  return s.replace(pattern,()=>season);
}
const skins=withSeason(read('skins.js'));
save(resolve(base,'skins.js'),skins);
for (const path of paths) {
  // Direct-upload snapshots are separate from the ten Git checkouts.
  const snapshot=['xxiazaibykele','bilibilitest/public'].includes(path);
  if (snapshot && !existsSync(resolve(root,path.split('/')[0]))) continue;
  const directory = path.startsWith('alljiexi');
  const notes = path.startsWith('xiaohongshu');
  const files = ['closure-motion.js','closure-actor.webp','closure-plate.webp','closure.webp',
    'closure-walk.svg','rossi-walk.svg','rossi-coast.webp','rossi-pet.svg','rossi-click.js','video-save.css','video-save.js',
    'fonts/OFL-NotoSansSC.txt'];
  if (!path.startsWith('bilibilitest')) files.push('closure-pet.webp');
  if (!notes) files.push('coast.js','fonts/coast-title.woff');
  if (!snapshot) files.push('snow.js');
  if (!directory && !snapshot) files.push('christmas-2026.js');
  if (!directory && !path.startsWith('bilibilitest')) files.push('pet-chat.js');
  if (!notes && !directory) files.push('coast.css','skins.js');
  if (['douyinqushuiyintest','kuaishoujiexi','bilibilishipinjiexitest','Tiktokshipingjiexitest',
    'xxiazaibykele','bilibilitest/public'].includes(path)) files.push('skins.css');
  if (pagesBuild.has(path)) files.push('build-pages.mjs');
  for (const name of files) {
    if (snapshot && name==='skins.js') continue;
    if (path==='bilibilitest/public' && legacyOnly.has(name)) continue;
    const source=name==='video-save.js'?'../media/video-save.js':name==='pet-chat.js'?'../pet-chat.js':name;
    let data=name==='skins.js'?skins:readFileSync(resolve(base,source));
    if (name==='video-save.js' && snapshot) {
      data=data.toString().replace(/  \/\/ BEGIN parse reuse[\s\S]*?  \/\/ END parse reuse\n/,'');
    }
    save(path+'/'+name,data);
  }
  if(directory) save(path+'/skins.js',withSeason(readFileSync(resolve(root,path,'skins.js'),'utf8')));
  let html=readFileSync(resolve(root,path,'index.html'),'utf8');
  if(notes) html=withSeason(html);
  else {
    const id=html.match(/<textarea\s[^>]*?\bid="([a-zA-Z0-9_-]+)"[^>]*class="[^"]*coast-entry[^"]*"/)?.[1]
      || html.match(/<textarea\s[^>]*?class="[^"]*coast-entry[^"]*"[^>]*id="([a-zA-Z0-9_-]+)"/)?.[1];
    const pattern=/(<!-- shared coast label -->\n)[\s\S]*?(\n        <!-- end shared coast label -->)/g;
    if(!id || html.match(pattern)?.length !== 1) throw Error('Review first-paint form '+path);
    html=html.replace(pattern,(_,start,end)=>start+label.replace('for="linkInput"','for="'+id+'"')+end);
  }
  save(path+'/index.html',html);
}
if (changed && !write) process.exitCode=1;
