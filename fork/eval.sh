#!/usr/bin/env bash
# Measures chain-following: does the agent read the skill files that the steps send it to?
# Runs the same cases against upstream pstack and against this fork, then prints one table.
# Every run is a real Claude Code session on your account, so it spends usage.
#
#   fork/eval.sh                          read-only cases, three runs each, upstream and this fork
#   fork/eval.sh --pilot                  one run of each read-only case on upstream alone
#   fork/eval.sh --tier write             the code-change case (needs Write, Edit, Bash in a sandbox)
#   fork/eval.sh --also c4d4bf1          add a third variant from a git ref of this repository
#   fork/eval.sh --overlay c4d4bf1       add the overlay of that ref, built on today's upstream pin
#   fork/eval.sh --without-baseline      leave out upstream and this fork; see fork/merge-runs.mjs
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
baseline=true
also=()
overlays=()
forks=()
pass=()
value() { # <option> [<value>]: stop unless the option has a value that is not another option
  if [ $# -lt 2 ] || [ "${2#--}" != "$2" ]; then echo "$1 needs a value" >&2; exit 2; fi
}
while [ $# -gt 0 ]; do
  case "$1" in
    --tier) value "$@"; tier="$2"; shift 2 ;;
    --also) value "$@"; also+=("$2"); shift 2 ;;
    --overlay) value "$@"; overlays+=("$2"); shift 2 ;;
    --without-baseline) baseline=false; shift ;;
    --fork) value "$@"; forks+=("$2"); shift 2 ;;
    --forks)
      ids="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))).join("\n"))' "$here/suite/forks.json")" || { echo "cannot read fork/suite/forks.json" >&2; exit 2; }
      while IFS= read -r id; do [ -n "$id" ] && forks+=("$id"); done <<< "$ids"
      shift ;;
    --pilot) pilot=true; shift ;;
    --effort) value "$@"; export CLAUDE_CODE_EFFORT_LEVEL="$2"; shift 2 ;;
    # These set what each session gets: its tools, its project, its plugin. The script fixes them, so every run
    # from it is set up the same way and fork/merge-runs.mjs can join them.
    # --report and --json would write into the plugin's folder, and the CLI already writes both to out/.
    --no-scaffold|--scaffold|--allow-tools|--disallow-tools|--ablation|--eval-dir|--plugin-dir|--trust-plugin|--output-dir|--tag|--report|--json|\
    --no-scaffold=*|--scaffold=*|--allow-tools=*|--disallow-tools=*|--ablation=*|--eval-dir=*|--plugin-dir=*|--trust-plugin=*|--output-dir=*|--tag=*|--report=*|--json=*)
      echo "${1%%=*} is set by fork/eval.sh and cannot be changed here" >&2; exit 2 ;;
    *) pass+=("$1"); shift ;;
  esac
done
case "$tier" in read|write|all) ;; *) echo "--tier takes read, write, or all" >&2; exit 2 ;; esac
if [ "$pilot" = true ] && [ $((${#also[@]} + ${#overlays[@]})) -gt 0 ]; then echo "--pilot runs upstream alone. Use --without-baseline --runs 1 with --also or --overlay instead" >&2; exit 2; fi
if [ "$pilot" = true ] && [ "$baseline" = false ]; then echo "--pilot runs upstream alone, so it needs the baseline" >&2; exit 2; fi
if [ "$pilot" = true ] && [ ${#forks[@]} -gt 0 ]; then echo "--pilot runs upstream alone. Use --runs 1 with --fork or --forks instead" >&2; exit 2; fi
# Every ref must name a commit before anything is built or written.
for ref in ${also[@]+"${also[@]}"} ${overlays[@]+"${overlays[@]}"}; do
  git -C "$root" rev-parse --verify --quiet "$ref^{commit}" >/dev/null || { echo "$ref is not a commit of this repository" >&2; exit 2; }
done

"$here/sync.sh" --check
tree="$cache/upstream/$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).path)' "$here/upstream.json")"
work="$cache/runs/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$work/out"
printf '%s\n' "${CLAUDE_CODE_EFFORT_LEVEL:-}" > "$work/out/effort.txt"
# The subagent model, if one is set. Subagent reads count toward a session's score.
printf '%s\n' "${CLAUDE_CODE_SUBAGENT_MODEL:-}" > "$work/out/subagent-model.txt"
# The pins this run used, so a report or a publish made later names what was measured, not today's pins.
cp "$here/upstream.json" "$here/suite/forks.json" "$work/out/"

names=()
labels=()
# A pin names a commit and the subtree of upstream's repository the build came from, as <commit>:<path>.
pin_of() { node -e 'try { const p = JSON.parse(process.argv[1]); console.log(p.commit && p.path ? `${p.commit}:${p.path}` : "unknown") } catch { console.log("unknown") }' "$1"; }
current_pin="$(pin_of "$(cat "$here/upstream.json")")"
# The upstream commit each build from this repository sits on. A third-party fork has none.
record_pin() { printf '%s\t%s\n' "$(last)" "$1" >> "$work/out/pins.tsv"; }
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

last() { echo "${names[${#names[@]}-1]}"; }
# The fork's README says what the benchmark scores. A run that read it would know what is measured, so each
# build from this repository gets the README of the upstream commit it was built on. If that README cannot
# be fetched, the run stops before any session starts.
if [ "$baseline" = true ]; then
  add_variant "upstream"
  cp -a "$tree/." "$work/$(last)/"
  record_pin "$current_pin"
fi
if [ "$pilot" = false ]; then
  if [ "$baseline" = true ]; then
    add_variant "this fork"
    for path in "${shipped[@]}"; do cp -a "$root/$path" "$work/$(last)/"; done
    upstream_readme "$(last)" "$(cat "$here/upstream.json")"
    record_pin "$current_pin"
  fi
  for ref in ${also[@]+"${also[@]}"}; do
    # A ref such as HEAD moves, so the label names the commit and every read below uses it.
    commit="$(git -C "$root" rev-parse --verify "$ref^{commit}")"
    short="$(git -C "$root" rev-parse --short "$commit")"
    if [ "$ref" = "$short" ] || [ "$ref" = "$commit" ]; then add_variant "$short"; else add_variant "$ref ($short)"; fi
    ref="$commit"
    git -C "$root" archive "$ref" "${shipped[@]}" | tar -x -C "$work/$(last)"
    # A ref with no fork/ folder is upstream's tree as shipped, README included. It records no upstream commit,
    # so the check below stops it.
    if git -C "$root" cat-file -e "$ref:fork" 2>/dev/null; then
      upstream_readme "$(last)" "$(git -C "$root" show "$ref:fork/upstream.json" 2>/dev/null || echo '{}')"
    fi
    pin="$(pin_of "$(git -C "$root" show "$ref:fork/upstream.json" 2>/dev/null || echo '{}')")"
    # Without a recorded upstream commit, the build cannot be compared with another, so stop before paying.
    if [ "$pin" = unknown ]; then echo "$ref records no upstream commit, so its build cannot be compared. Use --overlay for an older text on today's upstream. No session was started." >&2; exit 2; fi
    record_pin "$pin"
  done
  # The overlay of an older commit, built on today's upstream pin, so a comparison changes only the overlay.
  for ref in ${overlays[@]+"${overlays[@]}"}; do
    # A ref such as HEAD moves, so the build and the label use the commit it names today.
    commit="$(git -C "$root" rev-parse --verify --quiet "$ref^{commit}")" || { echo "--overlay $ref is not a commit of this repository" >&2; exit 2; }
    short="$(git -C "$root" rev-parse --short "$commit")"
    if [ "$ref" = "$short" ] || [ "$ref" = "$commit" ]; then add_variant "overlay of $short"; else add_variant "overlay of $ref ($short)"; fi
    ref="$commit"
    # The checkout lives in a subshell whose exit removes it, whether the build passes, fails, or is interrupted.
    if ! (
      build="$(mktemp -d)"
      trap 'rm -rf "${build:?}"' EXIT
      # `set -e` does not apply inside an `if` condition, so each step stops the subshell itself.
      # Only the ref's text comes from history: its overlay, fork.json, and the documents its README links to.
      # The build script is today's, so no code from an old commit runs here.
      inputs=()
      for path in fork/overlay fork/fork.json FORK.md benchmarks/README.md; do
        git -C "$root" cat-file -e "$ref:$path" 2>/dev/null && inputs+=("$path")
      done
      git -C "$root" archive "$ref" "${inputs[@]}" | tar -x -C "$build" || exit 1
      node "$here/overlay-check.mjs" "$build" "$here/build.mjs" || exit 1
      cp "$here/build.mjs" "$here/upstream.json" "$build/fork/" || exit 1
      node "$build/fork/build.mjs" --upstream "$tree" >&2 || exit 1
      for path in "${shipped[@]}"; do cp -a "$build/$path" "$work/$(last)/" || exit 1; done
    ); then
      echo "the overlay of $ref does not build on upstream $(node -e 'console.log(require(process.argv[1]).commit)' "$here/upstream.json"). No session was started." >&2
      exit 1
    fi
    upstream_readme "$(last)" "$(cat "$here/upstream.json")"
    record_pin "$current_pin"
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
if [ ${#names[@]} -eq 0 ]; then echo "--without-baseline needs --also, --overlay, --fork, or --forks" >&2; exit 2; fi
# The same variant twice would be paid for twice, and fork/merge-runs.mjs refuses repeated labels.
repeated="$(printf '%s\n' "${labels[@]}" | sort | uniq -d | head -1)"
if [ -n "$repeated" ]; then echo "$repeated is listed twice. No session was started." >&2; exit 2; fi
# This repository's marketplace manifest describes the fork. Only some builds would carry it, so none does.
for name in "${names[@]}"; do
  # A linked folder would make the removal reach outside the run, so such a build is refused.
  if [ -L "$work/$name/.claude-plugin" ]; then echo "$(label_of "$name") has a linked .claude-plugin folder. No session was started." >&2; exit 1; fi
  rm -f "$work/$name/.claude-plugin/marketplace.json"
done
# Each variant gets a fresh samples/ folder of its own. A samples link from a plugin could send the case files
# somewhere else.
for name in "${names[@]}"; do
  rm -rf "${work:?}/$name/samples" && mkdir "$work/$name/samples"
  node "$here/suite/assemble.mjs" "$work/$name/samples" >/dev/null
done
# Fingerprints of each plugin copy and of its case files and sample project, taken before any session, so a
# later merge can check it scores the same files. A failed fingerprint stops the run here.
for name in "${names[@]}"; do
  plugin="$(node "$here/merge-runs.mjs" --digest "$work/$name")" && cases="$(node "$here/merge-runs.mjs" --digest-cases "$work/$name")" && [ -n "$plugin" ] && [ -n "$cases" ] \
    || { echo "could not fingerprint $(label_of "$name"). No session was started." >&2; exit 1; }
  printf '%s\t%s\t%s\n' "$name" "$plugin" "$cases" >> "$work/out/digests.tsv"
done
# Two variants with the same plugin are one build under two names, such as --overlay HEAD and --overlay main.
same_build="$(cut -f2 "$work/out/digests.tsv" | sort | uniq -d | head -1)"
if [ -n "$same_build" ]; then echo "$(grep -F "$same_build" "$work/out/digests.tsv" | cut -f1 | while read -r name; do label_of "$name"; done | paste -sd ',' -) are the same build. No session was started." >&2; exit 2; fi

options=(--eval-dir samples --ablation none --trust-plugin --no-publish --threshold 0 --scaffold --keep-temp)
[ "$tier" != all ] && options+=(--tag "$tier")
[ "$tier" != read ] && options+=(--allow-tools Write Edit Bash)
[ "$pilot" = true ] && options+=(--runs 1)
# The exact options every session ran with, tool grants included, so fork/merge-runs.mjs can compare runs.
printf '%s\n' "${options[@]}" ${pass[@]+"${pass[@]}"} > "$work/out/command.txt"

for index in "${!names[@]}"; do
  echo
  # out/eval.log keeps the CLI's log, which fork/merge-runs.mjs reads to see each sample project set up.
  echo "== ${labels[$index]} (${names[$index]}) ==" | tee -a "$work/out/eval.log"
  printf '%s\t%s\n' "${names[$index]}" "${labels[$index]}" >> "$work/out/variants.tsv"
  (cd "$work/${names[$index]}" && claude plugin eval . "${options[@]}" --output-dir "$work/out/${names[$index]}" ${pass[@]+"${pass[@]}"}) 2>&1 | tee -a "$work/out/eval.log" || true
  # Transcripts live in temporary folders that get cleaned. The run keeps copies, so it can be scored again
  # and merged with a later run.
  node "$here/merge-runs.mjs" --keep-traces "$work/out/${names[$index]}"
done

echo
node "$here/report.mjs" "$work/out"
