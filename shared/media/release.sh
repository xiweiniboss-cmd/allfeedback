#!/usr/bin/env bash
# bash shared/media/release.sh [--publish]. Sibling checkouts, Node 24.
# DIRECT optionally points at five reviewed direct-upload source trees.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
repositories=(allfeedback insjiexi weibojiexiceshi youtubejiexisite alljiexi Tiktokshipingjiexitest xiaohongshuqushuiyintest douyinqushuiyintest bilibilishipinjiexitest kuaishoujiexi)
if [[ $# -gt 1 || ($# -eq 1 && $1 != --publish) ]];then exit 2;fi
export WRANGLER_SEND_METRICS=false
declare -A tested
check_copies(){
  node "$here/sync.mjs" "$root" ${DIRECT:+"$DIRECT"}
}
check_copies
node --test "$here/sites.test.mjs"
for repo in "${repositories[@]}"; do
  cd "$root/$repo"
  tested[$repo]=$(git rev-parse HEAD)
  if [[ ${1:-} == --publish ]]; then test -z "$(git status --porcelain)"; fi
  echo "Checking $repo"
  options=()
  if [[ -f test/helpers/offline.mjs ]];then options+=(--import ./test/helpers/offline.mjs);fi
  shopt -s nullglob
  tests=(test/*.test.mjs test/*.test.js)
  test "${#tests[@]}" -gt 0
  node "${options[@]}" --test "${tests[@]}"
  if [[ $repo == alljiexi ]];then node --test budget/test/cross-sites.mjs;fi
  if [[ $repo == insjiexi || $repo == youtubejiexisite ]];then npm run build;fi
done
check_copies
if [[ ${1:-} != --publish ]];then exit 0;fi
# Reject local changes, stale refs and unrelated histories before the first push.
for repo in "${repositories[@]}"; do
  cd "$root/$repo"
  git fetch --no-tags -q origin main
  test -z "$(git status --porcelain)"
  test "$(git rev-parse HEAD)" = "${tested[$repo]}"
  git merge-base --is-ancestor FETCH_HEAD HEAD
  git merge-base --is-ancestor main HEAD
done
for repo in "${repositories[@]}"; do
  cd "$root/$repo"
  test -z "$(git status --porcelain)"
  git switch --quiet main
  git merge --ff-only --quiet "${tested[$repo]}"
  test "$(git rev-parse HEAD)" = "${tested[$repo]}"
  git push origin main:main
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "${tested[$repo]}"
  echo "Published $repo ${tested[$repo]}"
done
