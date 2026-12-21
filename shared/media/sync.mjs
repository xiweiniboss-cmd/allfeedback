// node shared/media/sync.mjs [sites-directory] [direct-directory] [--write]
// Dry run is the default. Never fetch or deploy in this command.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const source=dirname(fileURLToPath(import.meta.url));
const [sites=resolve(source,'../../..'),direct]=process.argv.slice(2).filter(x=>!x.startsWith('--'));
const write=process.argv.includes('--write');
const read=path=>readFileSync(path,'utf8');
const plan=new Map();
function replace(text,start,end,next,after=false){
  const first=text.indexOf(start);
  const last=text.indexOf(end,first+start.length);
  if(first<0 || last<0 || text.indexOf(start,first+1)>-1)throw Error('Ambiguous or missing marker '+start);
  return text.slice(0,first)+next+text.slice(last+(after?end.length:0));
}
function put(path,text){
  if(read(path)!==text)plan.set(path,text);
}
const shared=name=>read(resolve(source,name));
const server=text=>replace(text,'// BEGIN shared media reliability','// END shared media reliability',shared('server.js').trim(),true);
const client=server(shared('client.mjs'));
put(resolve(source,'client.mjs'),client);
const video=replace(shared('video-save.js'),'  // Explicit opt-in.','  function taskResult(',shared('disk.js').trimEnd()+'\n');
put(resolve(source,'video-save.js'),video);
const pages=['douyinqushuiyintest','bilibilishipinjiexitest','kuaishoujiexi','xiaohongshuqushuiyintest','youtubejiexisite'];
const separate=['alljiexi','insjiexi','weibojiexiceshi'];
const marker='// Shared by all six independently published Pages projects.';
for(const repo of pages){
  const path=resolve(sites,repo,'_worker.js'),text=read(path);
  const prefix=text.indexOf(marker);
  if(prefix<0 || text.lastIndexOf(marker)!==prefix || !text.trimEnd().endsWith('return protectionResponse(failure, cooldownUntil);\n}'))
    throw Error('Review worker boundary for '+repo);
  put(path,text.slice(0,prefix)+client.split('\nexport {')[0]);
}
put(resolve(sites,'alljiexi/budget/client.mjs'),client);
const dispatch=client.slice(client.indexOf('// Convert the original JSON'),client.indexOf('async function stopOnUncertainty'))+
  client.slice(client.indexOf('// BEGIN shared media reliability'),client.indexOf('function redfoxClient('))+
  'export { mediaUnconsumed, mediaTask, mediaRanking, mediaDeadline, mediaDispatch, mediaSample };\n';
for(const f of ['Tiktokshipingjiexitest/lib','insjiexi/src'])put(resolve(sites,f,'media-dispatch.js'),dispatch);
const wb=resolve(sites,'weibojiexiceshi/worker.js');
const ref=(text,version=9)=>{
  if(!/\/video-save\.js\?v=\d+/.test(text))throw Error('Missing video-save.js version');
  return text.replace(/\/video-save\.js\?v=\d+/g,'/video-save.js?v='+version);
};
put(wb,ref(replace(server(read(wb)),'// BEGIN shared media monitor','// END shared media monitor',shared('monitor.js').trim(),true)));
for(const repo of [...pages,...separate,'Tiktokshipingjiexitest']){
  const dir=resolve(sites,repo,separate.includes(repo)?'public':'');
  put(resolve(dir,'video-save.js'),video);
  if(repo!=='weibojiexiceshi')put(resolve(dir,'index.html'),ref(read(resolve(dir,'index.html'))));
}
if(direct){
  const save=replace(video,'  // BEGIN parse reuse','  // END parse reuse\n','',true);
  for(const repo of ['bizhanjiexi','douyinjiexibykele','xxiazaibykele','doubaojiexi']){
    const path=resolve(direct,repo,'index.html');
    put(path,ref(read(path),7));
    put(resolve(direct,repo,'video-save.js'),save);
  }
  const path=resolve(direct,'bilibilitest/public/index.html');
  const inline=replace(save,'  // Load after HTML parsing','  const apple','');
  const html=replace(read(path),'// Video downloads only.','\n})();',inline.trimEnd(),true);
  put(path,html);
  const worker=resolve(direct,'bilibilitest/worker.js'),old=read(worker),boundary='const HTML = ';
  const parts=old.split(boundary);
  if(parts.length!==2 || JSON.parse(parts[1].trim().replace(/;$/,''))!==read(path))throw Error('Embedded page differs from source');
  put(worker,parts[0]+boundary+JSON.stringify(html)+';\n');
}
for(const [path,body] of plan){
  console.log(write?'sync':'drift',path);
  if(write)writeFileSync(path,body);
}
if(plan.size && !write)process.exitCode=1;
else console.log('Media copies checked. Direct uploads '+(direct?'included':'omitted')+'.');
