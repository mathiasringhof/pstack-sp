#!/usr/bin/env bash
# Gives an agent its own copy of this workspace when the sandbox keeps .git read-only.
#
#   worker-copy.sh make <dir>    copy the workspace into <dir>, uncommitted and untracked files included
#   worker-copy.sh take <dir>    apply what changed in <dir> since then to the workspace, uncommitted
#
# Run it from inside the workspace. `take` changes nothing when any part of the result does not apply.
set -euo pipefail

usage() { sed -n '2,7p' "$0" >&2; exit 2; }
[ $# -eq 2 ] || usage
root="$(git rev-parse --show-toplevel)"
dir="$2"
git_plain() { git -c core.hooksPath=/dev/null -c commit.gpgSign=false -c core.quotePath=false -c user.name=worker -c user.email=worker@localhost "$@"; }

case "$1" in
  make)
    [ ! -e "$dir" ] || { echo "$dir exists already" >&2; exit 1; }
    git clone -q --no-checkout "$root" "$dir"
    git -C "$dir" update-ref --no-deref HEAD "$(git -C "$root" rev-parse HEAD)"
    git -C "$dir" read-tree --empty
    (cd "$root" && git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' path; do
      if [ -e "$path" ] || [ -L "$path" ]; then printf '%s\0' "$path"; fi
    done | tar -cf - --exclude .git --null -T -) | tar -xf - -C "$dir"
    git -C "$dir" add -A -f
    git_plain -C "$dir" commit -q --allow-empty -m "workspace as copied"
    git -C "$dir" update-ref refs/tags/worker-copy-base HEAD
    ;;
  take)
    git -C "$dir" rev-parse -q --verify worker-copy-base >/dev/null || { echo "$dir was not made by this script" >&2; exit 1; }
    git -C "$dir" add -A
    patch="$(mktemp)"
    trap 'rm -f "$patch"' EXIT
    git -C "$dir" diff --cached -U3 --binary --no-color --no-ext-diff --no-textconv --no-renames --src-prefix=a/ --dst-prefix=b/ worker-copy-base > "$patch"
    if [ ! -s "$patch" ]; then echo "nothing changed in $dir"; exit 0; fi
    git -C "$root" apply --whitespace=nowarn "$patch"
    git -C "$root" apply --whitespace=nowarn --numstat "$patch" | cut -f3
    ;;
  *) usage ;;
esac
