#!/usr/bin/env node

// Joins fork/eval.sh runs into one run folder, so fork/report.mjs scores them in one table. Use it to add a
// variant to an earlier run without paying for the earlier variants again: run the new one with
// `fork/eval.sh --without-baseline`, then merge. It stops unless every run used the same effort, model,
// tools, Claude Code version, upstream pin, case files, sample project, and sessions per case, each read from
// what the runs recorded, so the table never compares runs made under different conditions. It copies the
// transcripts and logs, so the merged run can be scored and merged again.
//
//   node fork/merge-runs.mjs <new run folder> <run folder> <run folder>...
//   node fork/report.mjs <new run folder>/out
//
// fork/eval.sh also calls `node fork/merge-runs.mjs --keep-traces <out>/<variant>` after each variant, which
// copies the transcripts into the run folder before the temporary folders that hold them are cleaned.

import { digest as fingerprint, sha } from "./fingerprint.mjs";
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

// A run folder keeps each transcript as out/<variant>/traces/<case>-<n>.jsonl. report.mjs reads the same place.
const keptTrace = (variantOut, caseName, number) => {
  // A case name becomes part of a file name, so it must be one plain name.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(caseName ?? "")) {
    console.error(`merge-runs: the case name ${JSON.stringify(caseName)} cannot be a file name. Nothing more was written.`);
    process.exit(1);
  }
  return join(variantOut, "traces", `${caseName}-${number + 1}.jsonl`);
};
// The kept copy, else the CLI's original: the first that exists and, given a recorded fingerprint, matches it.
const traceOf = (variantOut, caseName, number, run, sum) =>
  [keptTrace(variantOut, caseName, number), run.tracePath].find((path) => path && existsSync(path) && (!sum || sha(path) === sum)) ?? null;


// A session that never reached the model, which report.mjs does not score.
const graded = (run) => (run.graders ?? []).length > 0 && !/not logged in|authentication|api error|usage limit|rate limit|cannot confine/i.test(run.error ?? "");

// A fingerprint, or a stop with the reason it could not be taken.
const digest = (tree, cases) => {
  try {
    return fingerprint(tree, cases);
  } catch (error) {
    console.error(`merge-runs: ${error.message}. Nothing was written.`);
    process.exit(1);
  }
};

if (process.argv[2] === "--digest" || process.argv[2] === "--digest-cases") {
  console.log(digest(process.argv[3], process.argv[2] === "--digest-cases"));
  process.exit(0);
}

if (process.argv[2] === "--keep-traces") {
  const variantOut = process.argv[3];
  const file = join(variantOut ?? "", "aggregate-result.json");
  if (!variantOut || !existsSync(file)) process.exit(0);
  const sums = [];
  for (const item of JSON.parse(readFileSync(file, "utf8")).cases ?? []) {
    (item.arms?.with ?? []).forEach((run, number) => {
      if (!run.tracePath || !existsSync(run.tracePath)) {
        // A session that never reached the model has nothing to keep. Any other is needed for scoring.
        if (!graded(run)) return;
        console.error(`merge-runs: ${item.name} run ${number + 1} reached the model, but its transcript is gone. No further session was started.`);
        process.exit(1);
      }
      const kept = keptTrace(variantOut, item.name, number);
      // A transcript holds everything the agent saw, so only its owner may read the copy, as with the CLI's own.
      mkdirSync(dirname(kept), { recursive: true, mode: 0o700 });
      copyFileSync(run.tracePath, kept);
      chmodSync(kept, 0o600);
      sums.push(`${item.name}-${number + 1}\t${sha(kept)}`);
    });
  }
  // A fingerprint of each kept transcript, so a later merge can check none was swapped or cut.
  writeFileSync(join(variantOut, "traces.tsv"), sums.length ? `${sums.join("\n")}\n` : "");
  process.exit(0);
}

const [dest, ...sources] = process.argv.slice(2);
if (!dest || sources.length < 2 || existsSync(dest)) {
  console.error("usage: node fork/merge-runs.mjs <new run folder, must not exist> <run folder> <run folder>...");
  process.exit(2);
}
const stop = (message) => {
  console.error(`merge-runs: ${message}. Nothing was written.`);
  process.exit(1);
};
const read = (run, file) => (existsSync(join(run, "out", file)) ? readFileSync(join(run, "out", file), "utf8") : null);

// One value per run for each condition. They must agree.
const same = (what, values) => {
  const seen = [...new Set(values.map((value) => JSON.stringify(value)))];
  if (seen.length > 1) stop(`the runs differ in ${what}${seen.every((value) => value.length <= 200) ? `: ${seen.join(" vs ")}` : ""}`);
  return values[0];
};
const variants = [];
const results = [];
// What the runs did not record, so the merge could not check it. Kept in out/unverified.txt.
const unverified = sources.flatMap((run) => (read(run, "unverified.txt") ?? "").split("\n").filter(Boolean));
for (const run of sources) {
  const listed = read(run, "variants.tsv");
  if (!listed) stop(`${run} has no out/variants.tsv`);
  for (const line of listed.trim().split("\n")) {
    const [dir, label] = line.split("\t");
    const file = join(run, "out", dir, "aggregate-result.json");
    if (!existsSync(file)) stop(`${label} in ${run} has no result`);
    const result = JSON.parse(readFileSync(file, "utf8"));
    results.push(result);
    variants.push({ run, dir, label });
  }
}
// Folders are named pstack-a to pstack-z, so a merge holds at most 26 variants.
if (variants.length > 26) stop(`the runs hold ${variants.length} variants, more than the 26 a merge can name`);
const labels = variants.map((variant) => variant.label);
const twice = labels.filter((label, index) => labels.indexOf(label) !== index);
if (twice.length) stop(`more than one run has ${[...new Set(twice)].join(", ")}`);
const effort = same("effort", sources.map((run) => read(run, "effort.txt")?.trim() ?? stop(`${run} did not record its effort`)));
// No effort set means each session took the default, which may not have been the same in every run.
if (effort === "") unverified.push("effort: no run set one, so each used the default of its day");
const pinFiles = sources.map((run) => JSON.parse(read(run, "upstream.json") ?? "null"));
if (pinFiles.some((pin) => !pin?.commit)) stop("a run has no out/upstream.json");
same("Claude Code version", results.map((result) => result.claudeVersion ?? null));
same("requested model", results.map((result) => result.suite?.modelOverride ?? "default"));
results.forEach((result, index) => {
  if (result.partial) stop(`${variants[index].label} stopped early, so its runs are not complete`);
});
// The same case files and sample project, byte for byte, so a difference in the table comes from the plugin.
// case.yaml holds the prompt, checks, limits and tools. setup.sh holds the project the agent works in.
const caseFiles = (variant, result) =>
  (result.cases ?? [])
    .map(({ name }) => name)
    .sort()
    .map((name) => {
      const dir = join(variant.run, variant.dir, "samples", name);
      if (!existsSync(join(dir, "case.yaml")) || !existsSync(join(dir, "setup.sh"))) stop(`${variant.label} has no case files for ${name}`);
      return { name, yaml: readFileSync(join(dir, "case.yaml"), "utf8"), setup: readFileSync(join(dir, "setup.sh"), "utf8") };
    });
same("case files or sample project", variants.map((variant, index) => caseFiles(variant, results[index])));
// The plugin each variant ran, kept beside its results. The merged run is scored against this copy.
variants.forEach((variant, index) => {
  const tree = join(variant.run, variant.dir);
  // A linked plugin or samples folder would be copied as a link, leaving the merged run tied to its source.
  for (const root of [tree, join(tree, "samples")]) if (existsSync(root) && lstatSync(root).isSymbolicLink()) stop(`${root} is a link, so the merged run could not keep its own copy`);
  const manifest = [join(tree, ".claude-plugin", "plugin.json"), join(tree, "plugin.json")].find((file) => existsSync(file));
  if (!existsSync(join(tree, "skills")) || !manifest) stop(`${variant.label} in ${variant.run} kept no copy of its plugin`);
  // The copy must be the plugin the sessions loaded, by name and version.
  const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));
  const target = results[index].suite?.plugins?.[0];
  if (name !== target?.name || version !== target?.version) stop(`the plugin kept for ${variant.label} is ${name} ${version}, but its sessions loaded ${target?.name} ${target?.version}`);
  // Name and version can repeat across variants, so eval.sh also records a fingerprint of each copy as it runs.
  // digests.tsv holds, per variant, the plugin's fingerprint and the fingerprint of its samples/.
  const [plugin, cases] = Object.fromEntries((read(variant.run, "digests.tsv") ?? "").trim().split("\n").filter(Boolean).map((line) => [line.split("\t")[0], line.split("\t").slice(1)]))[variant.dir] ?? [];
  if (!plugin) unverified.push(`${basename(variant.run)}: plugin copy of ${variant.label} has no recorded fingerprint`);
  else if (plugin !== digest(tree)) stop(`the plugin kept for ${variant.label} is not the copy its sessions ran`);
  if (!cases) unverified.push(`${basename(variant.run)}: case files and sample project of ${variant.label} have no recorded fingerprint`);
  else if (cases !== digest(tree, true)) stop(`the case files kept for ${variant.label} are not the ones its sessions ran`);
  variant.digests = [plugin ?? "", cases ?? ""];
});
// Two variants with the same plugin are one build under two names: their difference would be noise alone.
const builds = variants.map((variant) => digest(join(variant.run, variant.dir)));
const repeatedBuild = builds.findIndex((build, index) => builds.indexOf(build) !== index);
if (repeatedBuild >= 0) stop(`${variants[builds.indexOf(builds[repeatedBuild])].label} and ${variants[repeatedBuild].label} are the same build`);
// Every file under samples/, fixtures and mocks included, must match across variants, not only the case files.
same("case inputs under samples/", variants.map((variant) => digest(join(variant.run, variant.dir), true)));
// The prompt, checks, and limits the CLI recorded as run, which an option such as --eval-dir could change.
const asRun = (result) =>
  (result.cases ?? [])
    .map(({ name, promptMarkdown, graders, maxTurns, timeoutSeconds }) => ({ name, promptMarkdown, graders, maxTurns, timeoutSeconds }))
    .sort((a, b) => a.name.localeCompare(b.name));
same("prompt, checks, or limits as run", results.map(asRun));
// The sessions per case that report.mjs scores: it leaves out a session that never reached the model.
const byCase = (entries) => Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
same("scored sessions per case", results.map((result) => byCase((result.cases ?? []).map((item) => [item.name, (item.arms?.with ?? []).filter(graded).length]))));
results.forEach((result, index) => {
  for (const item of result.cases ?? []) {
    if ((item.arms?.with ?? []).some((run) => !graded(run))) stop(`${variants[index].label} has a session on ${item.name} that never reached the model`);
  }
});
// Options as a sorted list of [option, values], so their order does not matter. An option takes the words after
// it up to the next option, and `--name=value` is the same as `--name value`. Options that only set how many
// sessions run at once, or where reports go, do not change a session, so they are left out.
// `--runs`, `--case`, and `--tag` are left out too: the cases and scored sessions per case, as run, are compared on
// their own, however they were selected.
const OUTPUT_ONLY = new Set(["-j", "--concurrency", "--runs", "--case", "--tag", "--threshold", "--report", "--json", "--verbose", "--output-dir", "--no-publish", "--keep-temp"]);
function sessionOptions(words) {
  const groups = [];
  for (const raw of words) {
    // `-j4` is `-j 4`.
    const attached = raw.match(/^(-j)(\d+)$/);
    const word = attached ? `${attached[1]}=${attached[2]}` : raw;
    if (word.startsWith("-")) {
      const [name, ...value] = word.split("=");
      groups.push([name, value.length ? [value.join("=")] : []]);
    } else if (groups.length) groups[groups.length - 1][1].push(word);
    else groups.push(["", [word]]);
  }
  // Sorted by option name only. A repeated option keeps its order, since the last one can win.
  return groups
    .filter(([name]) => !OUTPUT_ONLY.has(name))
    .map(([name, values], index) => ({ name, values, index }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.index - b.index)
    .map(({ name, values }) => JSON.stringify([name, values]));
}

// The options every session ran with, tool grants included, from out/command.txt. `-j` only sets how many
// sessions run at once. A run from before command.txt existed cannot show its grants, and the merged run
// says so in out/unverified.txt.
const commands = sources.map((run) => {
  const text = read(run, "command.txt");
  if (text === null) {
    unverified.push(`${basename(run)}: options and tool grants not recorded`);
    return null;
  }
  return sessionOptions(text.split("\n").filter(Boolean));
});
same("options or tool grants", commands.filter(Boolean));

// The CLI's log of each run, which eval.sh keeps as out/eval.log. Under each variant's `== label (dir) ==`
// heading, the CLI prints `scaffold: .../samples/<case>/setup.sh` once for each session it set up. That shows
// the sample project was in place, without depending on what the agent chose to read.
const scaffolds = (variant, result) => {
  const log = read(variant.run, "eval.log");
  if (!log) stop(`${variant.run} has no out/eval.log, so its sample project cannot be checked`);
  const heading = log.split("\n").findIndex((line) => line.endsWith(`(${variant.dir}) ==`));
  if (heading < 0) stop(`out/eval.log of ${variant.run} has no section for ${variant.label}`);
  const section = log.split("\n").slice(heading + 1);
  const next = section.findIndex((line) => /^== .* \(pstack-[a-z]\) ==$/.test(line));
  const lines = next < 0 ? section : section.slice(0, next);
  // The log names the plugin the CLI loaded for this section. The result must be for that same plugin, so a
  // result moved from another variant's folder is caught even when both have one name and version.
  const loaded = lines.map((line) => line.match(/Plugin under test: .* at "(.+)"$/)?.[1]).find(Boolean);
  if (!loaded || loaded !== result.suite?.plugins?.[0]?.path) stop(`the result in ${variant.dir} is not for the plugin its log section loaded`);
  for (const item of result.cases ?? []) {
    const set = lines.filter((line) => line.trim().startsWith("scaffold:") && line.includes(`/${variant.dir}/samples/${item.name}/setup.sh`)).length;
    const sessions = item.arms?.with?.length ?? 0;
    if (set !== sessions) stop(`${variant.label} ran ${sessions} sessions on ${item.name}, but the log shows ${set} sample projects set up`);
  }
};
variants.forEach((variant, index) => scaffolds(variant, results[index]));
// The model, tools, and permission mode each session had, from its transcript. A request such as `opus` or
// `--disallow-tools Bash` could have resolved differently, so each session must show what it ran with.
// The subagent model each run set, from out/subagent-model.txt, which eval.sh writes. Empty means none was set.
// Every recorded setting must agree. A run that recorded none is named in unverified.txt.
const subagentSetting = Object.fromEntries(sources.map((run) => [run, read(run, "subagent-model.txt")?.trim() ?? null]));
const recordedSettings = Object.values(subagentSetting).filter((value) => value !== null);
if (recordedSettings.length) same("subagent model setting", recordedSettings);
for (const run of sources) if (subagentSetting[run] === null) unverified.push(`${basename(run)}: subagent model setting not recorded`);
const seenSessions = new Set();
const sessions = (variant, result) =>
  byCase(
    (result.cases ?? []).map((item) => {
      const settings = new Set();
      (item.arms?.with ?? []).forEach((run, number) => {
        const where = `${variant.label}, ${item.name} run ${number + 1}`;
        const sums = Object.fromEntries((existsSync(join(variant.run, "out", variant.dir, "traces.tsv")) ? readFileSync(join(variant.run, "out", variant.dir, "traces.tsv"), "utf8") : "").trim().split("\n").filter(Boolean).map((line) => line.split("\t")));
        const trace = traceOf(join(variant.run, "out", variant.dir), item.name, number, run, sums[`${item.name}-${number + 1}`]);
        if (!trace) stop(`${where} has no transcript${Object.keys(sums).length ? " that matches its recorded fingerprint" : ""}, so it cannot be checked`);
        // The transcript must be this session's. A run that recorded fingerprints is checked against them.
        // Every run is also checked against what the CLI recorded for the session: its final result must
        // carry the same cost and turns, and no session may appear twice.
        if (Object.keys(sums).length) {
          if (sums[`${item.name}-${number + 1}`] !== sha(trace)) stop(`${where} has a transcript that is not the one kept when it ran`);
          variant.traceSums = { ...variant.traceSums, [`${item.name}-${number + 1}`]: sums[`${item.name}-${number + 1}`] };
        } else unverified.push(`${basename(variant.run)}: transcripts of ${variant.label} have no recorded fingerprint and were checked by cost, turns, and session id`);
        const records = readFileSync(trace, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
        const final = records.filter((record) => record.type === "result").pop();
        // Without a final result or a recorded fingerprint, nothing ties the transcript to this session.
        if (!final && !Object.keys(sums).length) stop(`${where} has no final result and no recorded fingerprint, so its transcript cannot be matched to it`);
        if (final && !(Number.isFinite(final.total_cost_usd) && Number.isFinite(run.costUsd))) stop(`${where} lacks a cost in its transcript or result, so the transcript cannot be matched to it`);
        if (final && (Math.abs(final.total_cost_usd - run.costUsd) > 1e-9 || final.num_turns !== run.turns)) stop(`${where} has a transcript whose cost or turns differ from what the CLI recorded for it`);
        const id = records[0]?.session_id;
        if (!id || seenSessions.has(id)) stop(`${where} has a transcript with ${id ? "the session id of another run" : "no session id"}`);
        seenSessions.add(id);
        // A session that finished must have its whole transcript, through the final result. A cut transcript
        // would turn the loads in its missing tail into misses. A session that timed out has no result.
        if (!run.error && records[records.length - 1]?.type !== "result") stop(`${where} finished, but its transcript stops before the result`);
        // A session that waits on a background subagent resumes, and each resumption starts with its own init
        // record. Every one of them must match the first.
        const inits = records.filter((record) => record.type === "system" && record.subtype === "init" && !record.parent_tool_use_id);
        const init = inits[0];
        if (!init?.model || !Array.isArray(init.tools)) stop(`${where} has no record of its model and tools`);
        const shape = (record) => JSON.stringify([record.model, [...(record.tools ?? [])].sort(), record.permissionMode, record.claude_code_version, record.sandbox_enabled, record.fast_mode_state, record.output_style, (record.plugins ?? []).map(({ name, version, path }) => `${name}@${version}@${path}`).sort()]);
        if (inits.some((record) => shape(record) !== shape(init))) stop(`${where} resumed with a different model, tools, or plugins`);
        // Every turn of the main agent must come from the session's model. A subagent's turns carry
        // parent_tool_use_id, and may use a model of their own.
        // Subagent turns can count toward a score. A run that set no subagent model must show its subagents on
        // the session's model, or the merge says so.
        // A subagent may run on the session's model, or on the model its run set for subagents. Any other is
        // disclosed, since its reads count toward the score.
        const allowed = new Set([init.model, subagentSetting[variant.run]].filter(Boolean));
        const stray = records.find((record) => record.type === "assistant" && record.parent_tool_use_id && record.message?.model && record.message.model !== "<synthetic>" && !allowed.has(record.message.model));
        if (stray) unverified.push(`${where}: a subagent ran on ${stray.message.model}, which neither the session nor its run's subagent setting names`);
        const main = records.filter((record) => record.type === "assistant" && !record.parent_tool_use_id && record.message?.model !== "<synthetic>");
        if (!main.length) stop(`${where} has no answer from the model`);
        const other = main.find((record) => record.message?.model !== init.model);
        if (other) stop(`${where} started on ${init.model} but a turn came from ${other.message?.model}`);
        // The plugin the session loaded must be the variant this result is for, by path and version.
        const target = result.suite?.plugins?.[0];
        if (!target || !(init.plugins ?? []).some((plugin) => plugin.path === target.path && plugin.version === target.version)) stop(`${where} did not load ${target?.path ?? "the plugin under test"} at ${target?.version ?? "its version"}, so it is not a session of this variant`);
        // The CLI version that ran the session, which must be the one the result names.
        if (!init.claude_code_version || init.claude_code_version !== result.claudeVersion) stop(`${where} ran Claude Code ${init.claude_code_version ?? "of no recorded version"}, but its result names ${result.claudeVersion ?? "none"}`);
        // Every other plugin the session loaded, which could also change how the agent works. A built-in one is
        // named by its version. A local one has no fingerprint here, so a session that loaded one is refused.
        const local = (init.plugins ?? []).find((plugin) => plugin.path !== target.path && plugin.path !== "builtin");
        if (local) stop(`${where} also loaded ${local.name} from ${local.path}, which the merge cannot fingerprint`);
        const others = (init.plugins ?? []).filter((plugin) => plugin.path !== target.path).map(({ name, version, source }) => `${name}@${version ?? ""}@${source ?? ""}`).sort();
        settings.add(JSON.stringify({ others, fastMode: init.fast_mode_state ?? null, outputStyle: init.output_style ?? null, claudeCode: init.claude_code_version, model: init.model, tools: [...init.tools].sort(), permissionMode: init.permissionMode ?? null, sandbox: init.sandbox_enabled ?? null }));
      });
      if (settings.size > 1) stop(`the sessions of ${variant.label} on ${item.name} differ in Claude Code version, model, tools, permissions, sandbox, fast mode, output style, or other plugins`);
      return [item.name, [...settings][0] ?? null];
    }),
  );
same("Claude Code version, model, tools, permissions, or sandbox of the sessions", variants.map((variant, index) => sessions(variant, results[index])));

// The third-party forks each run measured, from forks.tsv, and their scoring rules from the forks.json snapshot.
// A fork measured in two runs must have the same commit there.
const forks = {};
const forkLabels = new Set();
for (const run of sources) {
  const measured = (read(run, "forks.tsv") ?? "").trim().split("\n").filter(Boolean).map((line) => line.split("\t"));
  const snapshot = Object.entries(JSON.parse(read(run, "forks.json") ?? "{}"));
  for (const [label, repo, commit] of measured) {
    const entry = snapshot.find(([, fork]) => fork.label === label && fork.repo === repo && fork.commit === commit);
    if (!entry) stop(`${run} measured ${label} at ${commit}, but its forks.json has no entry for it`);
    const [id, fork] = entry;
    if (forks[id] && (forks[id].repo !== fork.repo || forks[id].commit !== fork.commit || forks[id].path !== fork.path)) stop(`the runs measured ${id} at different commits`);
    if (forks[id] && forks[id].label !== fork.label) stop(`the runs measured ${id} under two labels, ${forks[id].label} and ${fork.label}`);
    forks[id] = fork;
    forkLabels.add(label);
  }
}

// The upstream commit under each build from this repository, which must be one commit for all of them. It is
// what the variants were built on, not what the checkout that ran them was pinned to. A run from before
// pins.tsv existed held upstream, this fork, and overlays, which eval.sh always builds on the run's own pin.
const measuredPins = [];
for (const run of sources) {
  const pins = Object.fromEntries((read(run, "pins.tsv") ?? "").trim().split("\n").filter(Boolean).map((line) => line.split("\t")));
  const ownPin = JSON.parse(read(run, "upstream.json"));
  const own = `${ownPin.commit}:${ownPin.path}`;
  for (const variant of variants.filter((item) => item.run === run && !forkLabels.has(item.label))) {
    const pin = read(run, "pins.tsv") ? pins[variant.dir] : /^(upstream|this fork|overlay of .+)$/.test(variant.label) ? own : undefined;
    if (!pin || pin === "unknown") stop(`the upstream commit under ${variant.label} was not recorded`);
    // A pin from before eval.sh recorded the path names the commit alone. Its own run's upstream.json has the path.
    measuredPins.push(pin.includes(":") ? pin : `${pin}:${ownPin.path}`);
  }
}
// With no build from this repository, the checkouts' own pins must agree, so meta.json names one honestly.
const pinned = same("upstream commit and path under the builds", measuredPins.length ? measuredPins : pinFiles.map((pin) => `${pin.commit}:${pin.path}`));
const [pinnedCommit, pinnedPath] = [pinned.slice(0, pinned.indexOf(":")), pinned.slice(pinned.indexOf(":") + 1)];
// The full pin record for that commit and path, from a run that was pinned to it, or the two alone.
const upstream = pinFiles.find((pin) => pin.commit === pinnedCommit && pin.path === pinnedPath) ?? { repo: pinFiles[0].repo, path: pinnedPath, commit: pinnedCommit };

mkdirSync(join(dest, "out"), { recursive: true });
const tsv = [];
variants.forEach((variant, index) => {
  const dir = `pstack-${String.fromCharCode(97 + index)}`;
  cpSync(join(variant.run, variant.dir), join(dest, dir), { recursive: true, verbatimSymlinks: true });
  // Only fresh files go under out/: the result, rewritten, and plain copies of the transcripts. Nothing is
  // copied there that could be a link, so no write can land outside the new folder.
  mkdirSync(join(dest, "out", dir));
  // Transcripts live in temporary folders that get cleaned. The merged run keeps its own copies, so it can be
  // scored again later.
  const result = results[index];
  for (const item of result.cases ?? []) {
    (item.arms?.with ?? []).forEach((run, number) => {
      const copy = keptTrace(join(dest, "out", dir), item.name, number);
      const trace = traceOf(join(variant.run, "out", variant.dir), item.name, number, run, variant.traceSums?.[`${item.name}-${number + 1}`]);
      mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
      if (resolve(trace) !== resolve(copy)) copyFileSync(trace, copy);
      chmodSync(copy, 0o600);
      run.tracePath = resolve(copy);
    });
  }
  writeFileSync(join(dest, "out", dir, "aggregate-result.json"), `${JSON.stringify(result, null, 2)}\n`);
  // The transcript fingerprints that were recorded and checked carry over under the new folder name.
  if (variant.traceSums) writeFileSync(join(dest, "out", dir, "traces.tsv"), `${Object.entries(variant.traceSums).map(([key, sum]) => `${key}\t${sum}`).join("\n")}\n`);
  tsv.push(`${dir}\t${variant.label}`);
});
writeFileSync(join(dest, "out", "variants.tsv"), `${tsv.join("\n")}\n`);
writeFileSync(join(dest, "out", "effort.txt"), `${effort}\n`);
if (recordedSettings.length) writeFileSync(join(dest, "out", "subagent-model.txt"), `${recordedSettings[0]}\n`);
writeFileSync(join(dest, "out", "upstream.json"), `${JSON.stringify(upstream, null, 2)}\n`);
writeFileSync(join(dest, "out", "forks.json"), `${JSON.stringify(forks, null, 2)}\n`);
writeFileSync(join(dest, "out", "forks.tsv"), sources.map((run) => read(run, "forks.tsv") ?? "").join(""));
// The fingerprints that were recorded and checked, under the new folder names. An empty field stays unverified.
writeFileSync(join(dest, "out", "digests.tsv"), variants.filter((variant) => variant.digests.some(Boolean)).map((variant) => `pstack-${String.fromCharCode(97 + variants.indexOf(variant))}\t${variant.digests.join("\t")}\n`).join(""));
writeFileSync(join(dest, "out", "pins.tsv"), variants.map((variant, index) => (forkLabels.has(variant.label) ? "" : `pstack-${String.fromCharCode(97 + index)}\t${upstream.commit}:${upstream.path}\n`)).join(""));
// The log sections, under each variant's new folder name, so the merged run can itself be merged again.
writeFileSync(
  join(dest, "out", "eval.log"),
  variants
    .map((variant, index) => {
      const lines = read(variant.run, "eval.log").split("\n");
      const heading = lines.findIndex((line) => line.endsWith(`(${variant.dir}) ==`));
      const rest = lines.slice(heading + 1);
      const next = rest.findIndex((line) => /^== .* \(pstack-[a-z]\) ==$/.test(line));
      const dir = `pstack-${String.fromCharCode(97 + index)}`;
      return [`== ${variant.label} (${dir}) ==`, ...(next < 0 ? rest : rest.slice(0, next)).map((line) => line.split(`/${variant.dir}/samples/`).join(`/${dir}/samples/`))].join("\n");
    })
    .join("\n"),
);
// The original runs, also through a run that was itself merged, so the record survives removing it.
const origins = sources.flatMap((run) => (read(run, "merged-from.txt") ?? basename(run)).split("\n").filter(Boolean));
writeFileSync(join(dest, "out", "merged-from.txt"), `${origins.join("\n")}\n`);
if (unverified.length) writeFileSync(join(dest, "out", "unverified.txt"), `${[...new Set(unverified)].join("\n")}\n`);
// The options any run recorded stay a constraint for the next merge, while unverified.txt keeps naming the runs
// that recorded none. The kept form is a list of [option, values], one per line, which reads back the same.
const known = sources.map((run) => read(run, "command.txt")).find((text) => text !== null);
if (known !== null && known !== undefined) writeFileSync(join(dest, "out", "command.txt"), known);
console.log(`merged ${variants.length} variants from ${sources.length} runs into ${dest}. Next: node fork/report.mjs ${join(dest, "out")}`);
