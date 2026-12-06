#!/usr/bin/env bash
# Checks that contract/ is byte-identical to the trebi-artifact/1 fixtures in
# trebi (internal/artifacts/testdata/contract/, with its subfolders).
#
# Usage: scripts/check-contract.sh [<trebi checkout> | <git ref>]
#
# Source order:
#   1. The argument. A folder is a trebi checkout. Any other value is a git ref
#      that is read from the repository in TREBI_REPO (default: ../trebi).
#   2. TREBI_DIR: a trebi checkout. CI sets it to the newest release.
#   3. The newest trebi release, which gh downloads.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
rel="internal/artifacts/testdata/contract"
arg="${1:-}"
tmp="$(mktemp -d)"
trap '/bin/rm -rf "$tmp"' EXIT

if [[ -n "$arg" && -d "$arg" ]]; then
  src="$(cd "$arg" && pwd)"
elif [[ -n "$arg" ]]; then
  repo="${TREBI_REPO:-$here/../trebi}"
  mkdir "$tmp/src"
  git -C "$repo" archive "$arg" "$rel" | tar -x -C "$tmp/src"
  src="$tmp/src"
elif [[ -n "${TREBI_DIR:-}" ]]; then
  src="$TREBI_DIR"
else
  tag="$(gh release list -R trebi-ai/trebi --exclude-drafts -L 1 --json tagName -q '.[0].tagName')"
  gh api "repos/trebi-ai/trebi/tarball/$tag" >"$tmp/src.tgz"
  mkdir "$tmp/src" && tar -xzf "$tmp/src.tgz" -C "$tmp/src" --strip-components 1
  src="$tmp/src"
fi

from="$src/$rel"
to="$here/contract"
if [[ ! -d "$from" ]]; then
  echo "no fixtures: $from does not exist; release trebi with the artifact contract first" >&2
  exit 1
fi

fail=0
files() { (cd "$1" && find . -type f ! -name .DS_Store | sort); }
while IFS= read -r f; do
  if [[ ! -e "$to/$f" ]]; then
    echo "drift: contract/${f#./} is missing"; fail=1
  elif ! cmp -s "$from/$f" "$to/$f"; then
    echo "drift: contract/${f#./}"; fail=1
  fi
done < <(files "$from")
while IFS= read -r f; do
  if [[ ! -e "$from/$f" ]]; then echo "extra: contract/${f#./}"; fail=1; fi
done < <(files "$to")

if [[ $fail -ne 0 ]]; then
  echo "re-vendor: rsync -a --delete --exclude .DS_Store \"$from/\" \"$to/\""
  exit 1
fi
echo "contract matches $src"
