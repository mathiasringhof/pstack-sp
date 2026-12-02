#!/usr/bin/env bash
# Measures chain-following: does the agent read the skill files that the steps send it to?
# Runs the same cases against upstream pstack and against this fork, then prints one table.
# Every run is a real Claude Code session on your account, so it spends usage.
#
#   fork/eval.sh                          read-only cases, three runs each, upstream and this fork
#   fork/eval.sh --pilot                  one run of each read-only case on upstream alone
#   fork/eval.sh --tier write             the code-change case (needs Write, Edit, Bash in a sandbox)
#   fork/eval.sh --also c4d4bf1          add a third variant from a git ref of this repository
#   fork/eval.sh --fork pstack-claude     add a third-party fork pinned in fork/suite/forks.json
#   fork/eval.sh --forks                  add every fork pinned in fork/suite/forks.json
#   fork/eval.sh --effort medium          effort for every session (sets CLAUDE_CODE_EFFORT_LEVEL)
#   fork/eval.sh --runs 5 --model opus    any other option goes to `claude plugin eval`
#
# Each variant is copied to a folder with a plain name, and the cases sit in it as `samples/`,
# so nothing a run can read says what is measured. The checks read the transcript for `Read`
# calls. They never ask the agent what it read.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
cache="${PSTACK_SP_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/pstack-sp}"
shipped=(skills agents docs README.md LICENSE plugin.json .claude-plugin)

tier=read
pilot=false
also=()
forks=()
pass=()
value() { # <option> [<value>]: stop unless the option has a value that is not another option
  if [ $# -lt 2 ] || [ "${2#--}" != "$2" ]; then echo "$1 needs a value" >&2; exit 2; fi
}
while [ $# -gt 0 ]; do
  case "$1" in
    --tier) value "$@"; tier="$2"; shift 2 ;;
    --also) value "$@"; also+=("$2"); shift 2 ;;
    --fork) value "$@"; forks+=("$2"); shift 2 ;;
    --forks)
      ids="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))).join("\n"))' "$here/suite/forks.json")" || { echo "cannot read fork/suite/forks.json" >&2; exit 2; }
      while IFS= read -r id; do [ -n "$id" ] && forks+=("$id"); done <<< "$ids"
      shift ;;
    --pilot) pilot=true; shift ;;
    --effort) value "$@"; export CLAUDE_CODE_EFFORT_LEVEL="$2"; shift 2 ;;
    *) pass+=("$1"); shift ;;
  esac
done
case "$tier" in read|write|all) ;; *) echo "--tier takes read, write, or all" >&2; exit 2 ;; esac
if [ "$pilot" = true ] && [ ${#forks[@]} -gt 0 ]; then echo "--pilot runs upstream alone. Use --runs 1 with --fork or --forks instead" >&2; exit 2; fi

"$here/sync.sh" --check
tree="$cache/upstream/$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).path)' "$here/upstream.json")"
work="$cache/runs/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$work/out"
printf '%s\n' "${CLAUDE_CODE_EFFORT_LEVEL:-}" > "$work/out/effort.txt"
# The pins this run used, so a report or a publish made later names what was measured, not today's pins.
cp "$here/upstream.json" "$here/suite/forks.json" "$work/out/"

names=()
labels=()
add_variant() { # <label>, with the plugin already copied to $work/pstack-<letter>
  local letter
  letter="$(printf "\\$(printf '%03o' $((97 + ${#names[@]})))")"
  names+=("pstack-$letter")
  labels+=("$1")
  mkdir -p "$work/pstack-$letter"
}

upstream_readme() { # <variant folder> <the upstream.json that build was pinned to>
  local dest="$work/$1/README.md" pin
  pin="$(node -e 'const p = JSON.parse(process.argv[1]); if (p.commit && p.path) console.log(`${p.commit}:${p.path}/README.md`)' "$2")"
  rm -f "$dest"
  if [ -n "$pin" ] && { git -C "$cache/upstream" cat-file -e "$pin" 2>/dev/null || git -C "$cache/upstream" fetch -q --depth 1 origin "${pin%%:*}"; } \
    && git -C "$cache/upstream" show "$pin" > "$dest.tmp"; then
    mv "$dest.tmp" "$dest"
  else
    rm -f "$dest.tmp"
    echo "$(label_of "$1"): upstream's README at its pin could not be read. No session was started." >&2
    exit 1
  fi
}
label_of() { local i; for i in "${!names[@]}"; do [ "${names[$i]}" = "$1" ] && echo "${labels[$i]}"; done; }

add_variant "upstream"
cp -a "$tree/." "$work/${names[0]}/"
if [ "$pilot" = false ]; then
  add_variant "this fork"
  for path in "${shipped[@]}"; do cp -a "$root/$path" "$work/${names[1]}/"; done
  for ref in ${also[@]+"${also[@]}"}; do
    add_variant "$ref"
    git -C "$root" archive "$ref" "${shipped[@]}" | tar -x -C "$work/${names[${#names[@]}-1]}"
  done
  # The fork's README says what the benchmark scores. A run that read it would know what is measured, so each
  # build from this repository gets the README of the upstream commit it was built on. If that README cannot
  # be fetched, the run stops before any session starts.
  upstream_readme "${names[1]}" "$(cat "$here/upstream.json")"
  i=2
  for ref in ${also[@]+"${also[@]}"}; do
    # A ref with no fork/ folder, such as the import 5cfcd03, is upstream's tree as shipped, README included.
    if git -C "$root" cat-file -e "$ref:fork" 2>/dev/null; then
      upstream_readme "${names[$i]}" "$(git -C "$root" show "$ref:fork/upstream.json" 2>/dev/null || echo '{}')"
    fi
    i=$((i + 1))
  done
fi
# A third-party fork is fetched at the commit pinned in fork/suite/forks.json, so a rerun loads the same files.
for id in ${forks[@]+"${forks[@]}"}; do
  pinned() { node -e 'const f = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; if (!f) { console.error(`no fork named ${process.argv[2]} in fork/suite/forks.json`); process.exit(2); } console.log(f[process.argv[3]])' "$here/suite/forks.json" "$id" "$1"; }
  label="$(pinned label)"
  src="$cache/forks/$id"
  mkdir -p "$src"
  # The cache must be its own repository. A cache folder inside another checkout would find that checkout instead.
  [ "$(git -C "$src" rev-parse --show-toplevel 2>/dev/null)" = "$(cd "$src" && pwd -P)" ] || git -C "$src" init -q
  git -C "$src" remote get-url origin >/dev/null 2>&1 || git -C "$src" remote add origin "$(pinned repo)"
  git -C "$src" fetch -q --depth 1 origin "$(pinned commit)"
  git -C "$src" -c advice.detachedHead=false checkout -q --force FETCH_HEAD
  git -C "$src" clean -q -ffdx
  add_variant "$label"
  dest="$work/${names[${#names[@]}-1]}"
  (cd "$src/$(pinned path)" && tar -c --exclude .git . | tar -x -C "$dest")
  if [ ! -f "$dest/.claude-plugin/plugin.json" ]; then mkdir -p "$dest/.claude-plugin" && cp "$dest/plugin.json" "$dest/.claude-plugin/plugin.json"; fi
  printf '%s\t%s\t%s\n' "$label" "$(pinned repo)" "$(pinned commit)" >> "$work/out/forks.tsv"
done
for name in "${names[@]}"; do node "$here/suite/assemble.mjs" "$work/$name/samples" >/dev/null; done

options=(--eval-dir samples --ablation none --trust-plugin --no-publish --threshold 0 --scaffold --keep-temp)
[ "$tier" != all ] && options+=(--tag "$tier")
[ "$tier" != read ] && options+=(--allow-tools Write Edit Bash)
[ "$pilot" = true ] && options+=(--runs 1)

for index in "${!names[@]}"; do
  echo
  echo "== ${labels[$index]} (${names[$index]}) =="
  printf '%s\t%s\n' "${names[$index]}" "${labels[$index]}" >> "$work/out/variants.tsv"
  (cd "$work/${names[$index]}" && claude plugin eval . "${options[@]}" --output-dir "$work/out/${names[$index]}" ${pass[@]+"${pass[@]}"}) || true
done

echo
node "$here/report.mjs" "$work/out"
