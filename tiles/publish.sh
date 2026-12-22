#!/usr/bin/env bash
# Replace what GitHub Pages serves for one tile set with a fresh build.
#
#   tiles/publish.sh terrain     # tiles/terrain/out -> xanderfehsenfeld/terrain-tiles
#   tiles/publish.sh basemap     # tiles/basemap/out -> xanderfehsenfeld/openmap-tiles-demo
#
# The tile repositories are only hosts now: the code that makes the tiles
# lives here. Each publish force-pushes `main` of the host repository as a
# single commit with no parents, so the repository holds one copy of the
# tiles and no history. Every other branch there is deleted. The repository's
# Pages workflow then deploys the `site/` folder.
#
# Asks before pushing; PUBLISH_YES=1 skips the question.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OWNER="xanderfehsenfeld"
# GitHub Pages refuses a site over 1 GB; keep room for the manifest and slack
LIMIT=950000000

case "${1:-}" in
  terrain) REPO="terrain-tiles"; SRC="${TERRAIN_OUT:-$HERE/terrain/out}" ;;
  basemap) REPO="openmap-tiles-demo"; SRC="${BASEMAP_OUT:-$HERE/basemap/out}" ;;
  *) echo "usage: $0 terrain|basemap" >&2; exit 2 ;;
esac
KIND="$1"

[[ -d "$SRC" ]] || { echo "$SRC: nothing built yet" >&2; exit 1; }
files=$(find "$SRC" -type f | wc -l)
bytes=$(find "$SRC" -type f -printf '%s\n' | awk '{s += $1} END {print s + 0}')
echo "$KIND: $files files, $((bytes / 1000000)) MB from $SRC"
if (( bytes > LIMIT )); then
  echo "over the $((LIMIT / 1000000)) MB limit for one Pages site" >&2
  exit 1
fi

SOURCE_COMMIT="$(git -C "$HERE" rev-parse --short HEAD)"
[[ -z "$(git -C "$HERE" status --porcelain -- .)" ]] || SOURCE_COMMIT="$SOURCE_COMMIT + local changes"

# Beside the tiles, so the copy is hard links rather than a second gigabyte
STAGE="$(dirname "$SRC")/publish.tmp"
rm -rf "$STAGE"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/.github/workflows"
cp -al "$SRC" "$STAGE/site" 2>/dev/null || cp -a "$SRC" "$STAGE/site"

# A note on where the tiles come from, then the tile set's own README (the
# site's terrain credit links to its Sources section here)
{
  cat <<EOF
> Built by \`tiles/$KIND\` in
> [oceanography-website-demo](https://github.com/$OWNER/oceanography-website-demo/tree/main/tiles)
> ($SOURCE_COMMIT) and published by \`tiles/publish.sh\`, which replaces \`main\`
> with a single commit each time. Nothing here is edited by hand. The tiles
> are in \`site/\`, served at https://$OWNER.github.io/$REPO/.

EOF
  cat "$HERE/$KIND/README.md"
} > "$STAGE/README.md"

cat > "$STAGE/.github/workflows/pages.yml" <<'EOF'
# Written by tiles/publish.sh in oceanography-website-demo.
name: Deploy tiles to Pages
on:
  push:
    branches: ["main"]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: "pages"
  cancel-in-progress: false
jobs:
  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: site
      - id: deployment
        uses: actions/deploy-pages@v4
EOF

cd "$STAGE"
git init -q -b main
git add -A
git -c user.name="$(git -C "$HERE" config user.name)" \
    -c user.email="$(git -C "$HERE" config user.email)" \
    commit -q -m "Tiles from oceanography-website-demo $SOURCE_COMMIT"

if [[ -z "${PUBLISH_YES:-}" ]]; then
  read -r -p "Force-push this over $OWNER/$REPO main, deleting its history and other branches? [y/N] " answer
  [[ "$answer" == [yY]* ]] || { echo "not pushed"; exit 1; }
fi

push() {
  GIT_TERMINAL_PROMPT=0 git -c credential.helper= \
    -c 'credential.helper=!gh auth git-credential' "$@"
}
URL="https://github.com/$OWNER/$REPO.git"
push push --force "$URL" main:main
# Other branches keep the old tiles' objects alive
for branch in $(git ls-remote --heads "$URL" | awk '{print $2}' | sed 's#refs/heads/##'); do
  [[ "$branch" == main ]] || push push "$URL" --delete "$branch"
done
echo "pushed; Pages deploys from the workflow run: gh run list -R $OWNER/$REPO"
