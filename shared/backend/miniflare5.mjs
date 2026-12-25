// The lockfile already provides Miniflare 5 through Wrangler for these
// multi-worker tests. Other tests use the direct Miniflare 4 dependency.
import { registerHooks, createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const wrangler = new URL('../../../insjiexi/node_modules/wrangler/package.json',import.meta.url);
const miniflare = pathToFileURL(createRequire(wrangler).resolve('miniflare')).href;
registerHooks({resolve(name,context,next) {
  if(name==='miniflare') return {url:miniflare,shortCircuit:true};
  return next(name,context);
}});
