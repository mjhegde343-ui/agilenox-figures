#!/usr/bin/env bash
# agilenox-figures: the two git steps around one run of the updater.
#
#   bash updater/steps.sh get  <repository address>   puts the last good figures (branch "data") into ./data
#   bash updater/steps.sh save <repository address>   saves ./data as the new branch "data" (one commit only, so the repository stays small)
#
# On GitHub the address is this repository and GH_TOKEN is GitHub's own short-lived permission for this one run.
# Nobody types or stores a key. On a test PC GH_TOKEN is not set and the address is a local test repository.
set -euo pipefail
what="${1:?get or save}"; remote="${2:?repository address}"
auth=()
if [ -n "${GH_TOKEN:-}" ]; then
  auth=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')")
fi
case "$what" in
  get)
    rm -rf data
    if git "${auth[@]}" ls-remote --exit-code --heads "$remote" data >/dev/null 2>&1; then
      git "${auth[@]}" clone -q --depth 1 --branch data "$remote" data
      rm -rf data/.git
      echo "last good figures: $(ls data/live | tr '\n' ' ')"
    else
      mkdir -p data
      echo "no figures yet: this is the first run"
    fi
    ;;
  save)
    [ -s data/live/status.json ] || { echo "nothing to save"; exit 1; }
    for f in data/live/*.json data/state.json; do
      [ -e "$f" ] || continue
      node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$f" || { echo "refused: $f is not whole JSON"; exit 1; }
    done
    cd data
    rm -rf .git
    git init -q
    git checkout -q -b data
    git add live/*.json state.json 2>/dev/null || git add live/*.json
    git -c user.name="agilenox-figures" -c user.email="agilenox-figures@users.noreply.github.com" commit -q -m "Figures as checked at $(date -u +%Y-%m-%dT%H:%MZ)"
    git "${auth[@]}" push -q -f "$remote" data:data
    echo "saved: $(git ls-files | tr '\n' ' ')"
    ;;
  *) echo "unknown step: $what"; exit 2 ;;
esac
