#!/usr/bin/env bash
# Local runtime tests and dry builds only. Run after release.sh (without --publish).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
cd "$root"
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
cli="$root/insjiexi/node_modules/.bin/wrangler"
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
for test in allfeedback/shared/backend/workerd.mjs alljiexi/budget/test/{pages-workers,workers}.mjs; do
  node --import "$here/../backend/miniflare5.mjs" "$test"
done
for site in alljiexi Tiktokshipingjiexitest allfeedback; do
  echo "Pages Functions build $site"
  (cd "$site" && "$cli" pages functions build functions --outdir "$out/$site")
done
for site in weibojiexiceshi bilibilitest; do
  if [[ -d "$site" ]]; then
    (cd "$site" && "$cli" deploy --dry-run --outdir "$out/$site")
  fi
done
(cd weibojiexiceshi && "$cli" deploy --dry-run --config wrangler.maintenance.toml --outdir "$out/maintenance")
