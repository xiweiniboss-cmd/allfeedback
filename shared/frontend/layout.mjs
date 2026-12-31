// Paths are relative to the directory containing the sibling repositories.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const legacyB = 'bilibilitest/public';
export const isX = path => path === 'xxiazaibykele' || path === 'xxiazaibykele/public';

export function siteDirectories(root) {
  const paths = ['alljiexi/public', 'insjiexi/public', 'weibojiexiceshi/public',
    'bilibilishipinjiexitest', 'douyinqushuiyintest', 'kuaishoujiexi',
    'xiaohongshuqushuiyintest', 'youtubejiexisite', 'Tiktokshipingjiexitest'];
  // X now has a Git repository with a public/ build target. Older snapshots
  // have index.html at the root. Never write static files into a checkout root.
  if (existsSync(resolve(root, 'xxiazaibykele'))) {
    const checkout = ['public', 'package.json', 'src'].some(name => existsSync(resolve(root, 'xxiazaibykele', name)));
    paths.push(checkout ? 'xxiazaibykele/public' : 'xxiazaibykele');
  }
  if (existsSync(resolve(root, 'bilibilitest'))) paths.push(legacyB);
  return paths;
}
