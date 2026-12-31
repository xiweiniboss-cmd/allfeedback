// Synchronize self-contained Pages and Workers trees locally. No network calls.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteDirectories, isX, legacyB } from './layout.mjs';
const base = dirname(fileURLToPath(import.meta.url));
const root = resolve(base, process.argv.find((arg,i)=>i>1 && !arg.startsWith('--')) || '../../..');
const write = process.argv.includes('--write');
const paths = siteDirectories(root);
const pagesBuild = new Set(['douyinqushuiyintest','bilibilishipinjiexitest','kuaishoujiexi',
  'xiaohongshuqushuiyintest','Tiktokshipingjiexitest']);
// Direct uploads own their loaders. Legacy B uses a separate renderer and CSS,
// with no hero background or pet. Never overwrite these variants on --write.
const legacyOnly = new Set(['closure-motion.js', 'skins.css', 'closure.webp', 'rossi-pet.svg']);
const plan = new Map();
function save(name,data) {
  const target = resolve(root,name);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if(existsSync(target) && readFileSync(target).equals(bytes)) return;
  plan.set(target, {name, bytes});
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
  const separate = isX(path) || path === legacyB;
  const directory = path.startsWith('alljiexi');
  const notes = path.startsWith('xiaohongshu');
  const files = ['closure-motion.js','closure-actor.webp','closure-plate.webp','closure.webp',
    'closure-walk.svg','rossi-walk.svg','rossi-coast.webp','rossi-pet.svg','rossi-click.js','video-save.css','video-save.js',
    'fonts/OFL-NotoSansSC.txt'];
  if (!path.startsWith('bilibilitest')) files.push('closure-pet.webp');
  if (!notes) files.push('coast.js','fonts/coast-title.woff');
  if (!separate || path === 'xxiazaibykele/public') files.push('snow.js');
  if (!directory && !separate) files.push('christmas-2026.js');
  if (!directory && !path.startsWith('bilibilitest')) files.push('pet-chat.js');
  if (!notes && !directory) files.push('coast.css','skins.js');
  if (separate || (pagesBuild.has(path) && !notes)) files.push('skins.css');
  if (pagesBuild.has(path)) files.push('build-pages.mjs');
  for (const name of files) {
    if (separate && name==='skins.js') continue;
    if (path==='bilibilitest/public' && legacyOnly.has(name)) continue;
    const source=name==='video-save.js'?'../media/video-save.js':name==='pet-chat.js'?'../pet-chat.js':name;
    let data=name==='skins.js'?skins:readFileSync(resolve(base,source));
    if (name==='video-save.js' && separate) {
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
// Validate every site before changing any shared frontend file.
for (const [target, {name, bytes}] of plan) {
  console.log(write ? 'sync' : 'drift', name);
  if (write) writeFileSync(target, bytes);
}
if (plan.size && !write) process.exitCode=1;
