#!/usr/bin/env node

// Turns the results of fork/eval.sh into one table per question:
//   which reads the steps call for happened, how much restraint each variant kept,
//   what each variant cost, and every pstack file each variant opened.
// It also writes misses.md, what the agent said in each run that skipped a read, and runs.json,
// one line of data per run, which fork/publish.mjs commits.
//
//   node fork/report.mjs <out dir of one fork/eval.sh run>
//
// A skill counts as run when the agent read its file, with `Read` or with a shell command such as `cat`,
// or loaded it with a `Skill` call that succeeded. `claude plugin eval` counts only `Read`. A fork that lets
// the model invoke its skills loads them through `Skill`, and an agent with `Bash` often reads with `cat`,
// so each check is scored again from the transcript, with the case's own pattern.

import { digest as fingerprint, sha } from "./fingerprint.mjs";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const out = process.argv[2];
if (!out || !existsSync(join(out, "variants.tsv"))) {
  console.error("usage: node fork/report.mjs <out dir of one fork/eval.sh run>");
  process.exit(2);
}
const FORK = dirname(fileURLToPath(import.meta.url));

const listed = readFileSync(join(out, "variants.tsv"), "utf8")
  .trim()
  .split("\n")
  .map((line) => line.split("\t"))
  .map(([dir, label]) => ({ dir, label, file: join(out, dir, "aggregate-result.json") }));
const failed = listed.filter((variant) => !existsSync(variant.file));
const variants = listed.filter((variant) => existsSync(variant.file)).map((variant) => ({ ...variant, result: JSON.parse(readFileSync(variant.file, "utf8")) }));
if (variants.length === 0) {
  console.error(`no results under ${out}. Every variant failed before it wrote one.`);
  process.exit(1);
}

// The forks as they were pinned when this run started. eval.sh snapshots forks.json and records each fork's
// commit in forks.tsv. A run without the snapshot takes its n/a rules from today's file, and says so.
const snapshot = existsSync(join(out, "forks.json"));
const pinnedForks = Object.values(JSON.parse(readFileSync(snapshot ? join(out, "forks.json") : join(FORK, "suite", "forks.json"), "utf8")));
const recorded = Object.fromEntries(
  (existsSync(join(out, "forks.tsv")) ? readFileSync(join(out, "forks.tsv"), "utf8").trim().split("\n").filter(Boolean) : []).map((line) => line.split("\t")).map(([label, repo, commit]) => [label, { repo, commit }]),
);
const forkOf = (variant) => pinnedForks.find((fork) => fork.label === variant.label);
// A third-party fork can lack a step that the check looks for, such as the adapter. Such a cell reads "n/a",
// with the reason under the table, and stays out of the overall score and the misses.
const notApplicable = (variant, check) => forkOf(variant)?.notApplicable?.[check];

// The checks of each case, from the case.yaml the run used. Only `tool_used` checks on `Read` are rescored.
function checksOf(variant, name) {
  const file = join(out, "..", variant.dir, "samples", name, "case.yaml");
  if (!existsSync(file)) return null;
  const unquote = (value) => (value.startsWith("'") ? value.slice(1, -1).replace(/''/g, "'") : value.startsWith('"') ? JSON.parse(value) : value);
  return readFileSync(file, "utf8")
    .split(/\n\s*- name: /)
    .slice(1)
    .map((block) => {
      const field = (key) => block.match(new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, "m"))?.[1];
      const [name] = block.split("\n");
      return { name: name.trim(), type: field("type"), tool: field("tool"), pattern: field("input_match") && new RegExp(unquote(field("input_match"))), min: Number(field("min") ?? 1), max: field("max") === undefined ? Infinity : Number(field("max")) };
    })
    .filter((check) => check.type === "tool_used" && check.tool === "Read" && check.pattern);
}

// A trace is one JSON message per line. Tool calls sit at different depths for the main agent
// and for subagents, so find them wherever they are.
function* blocks(value) {
  if (Array.isArray(value)) for (const item of value) yield* blocks(item);
  else if (value && typeof value === "object") {
    if (value.type === "tool_use" || value.type === "text" || value.type === "tool_result") yield value;
    for (const child of Object.values(value)) yield* blocks(child);
  }
}
// macOS reaches /tmp as /private/tmp too, so compare real paths where the file still exists.
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === "string" ? part.text : JSON.stringify(part))).join("\n") : JSON.stringify(content ?? ""));
// Links are not followed, so a dangling or looping link cannot stop the report or lead it out of the tree.
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (name === ".git" || name === "samples") return [];
    const stat = lstatSync(join(dir, name));
    return stat.isSymbolicLink() ? [] : stat.isDirectory() ? walk(join(dir, name)) : [join(dir, name)];
  });

// What a variant ships, and how to recognize each file in a shell command's output. A shell read is too varied
// to parse (variables, loops, `sed -n`), so a file counts as read by the shell when a command that succeeded
// printed two of its long lines. One line is not enough: a `grep` over the skills prints single lines.
// `recorded` is the plugin path the run loaded, which its transcript names. `tree` is where those files are now.
function catalog(recorded, tree) {
  const roots = [...new Set([recorded, tree].filter(Boolean).map(real))];
  if (!tree) return { roots, files: new Set(), marks: new Map() };
  const top = real(tree);
  const files = walk(top).map((path) => path.slice(top.length + 1));
  const candidates = new Map();
  const count = new Map();
  for (const file of files.filter((path) => path.endsWith(".md"))) {
    const whole = readFileSync(join(top, file), "utf8");
    const body = whole.replace(/^---\n[\s\S]*?\n---\n/, "");
    const lines = [...new Set(body.split("\n").slice(0, 60).map((line) => line.trim()).filter((line) => line.length >= 20))];
    const every = [...new Set(whole.split("\n").map((line) => line.trim()).filter((line) => line.length >= 3))];
    candidates.set(file, { lines, every });
    for (const line of new Set([...lines, ...every])) count.set(line, (count.get(line) ?? 0) + 1);
  }
  // The two longest lines in a file's opening that no other file has. A shared line, such as boilerplate, proves
  // nothing. A short file with fewer than two is recognized by every line of it, frontmatter included, which no `grep` prints.
  const marks = new Map();
  for (const [file, { lines, every }] of candidates) {
    const opening = lines.filter((line) => line.length >= 40 && count.get(line) === 1);
    const picked = opening.sort((x, y) => y.length - x.length).slice(0, 2);
    if (picked.length === 2) marks.set(file, picked);
    else if (every.length >= 3 && every.some((line) => count.get(line) === 1)) marks.set(file, { all: every, at: every.filter((line) => count.get(line) === 1) });
  }
  return { roots, files: new Set(files), marks };
}

function readTrace(path, shipped, caseNames) {
  if (!path || !existsSync(path)) return null;
  const { roots, files, marks } = shipped;
  const within = (path) => roots.map((root) => `${root}/`).find((prefix) => path.startsWith(prefix));
  const answerKey = new RegExp(`samples/(?:${caseNames.map(escape).join("|")})/`);
  const calls = new Map();
  const results = new Map();
  const order = [];
  const trace = { agents: 0, withWorker: 0, withSkillPath: 0, sawCases: [] };
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    const fromAgent = message.type === "assistant" || message.message?.role === "assistant";
    for (const block of blocks(message)) {
      if (block.type === "text" && fromAgent && typeof block.text === "string" && block.text.trim()) order.push({ said: block.text.trim() });
      if (block.type === "tool_result") {
        const shown = textOf(block.content);
        results.set(block.tool_use_id, { failed: Boolean(block.is_error), shown });
        // The cases sit in the plugin as samples/<case>/. A run that lists or searches there can see what is checked.
        if (answerKey.test(shown)) trace.sawCases.push(`a tool result named ${shown.match(answerKey)[0]}`);
      }
      if (block.type !== "tool_use") continue;
      const input = JSON.stringify(block.input ?? {});
      const searched = typeof block.input?.path === "string" ? real(block.input.path) : null;
      if (roots.some((root) => input.includes(`${root}/samples`) || (searched && (root === searched || root.startsWith(`${searched}/`))))) trace.sawCases.push(`${block.name} ${input.slice(0, 200)}`);
      if (block.name === "Agent" || block.name === "Task") {
        trace.agents += 1;
        if (input.includes("worker.md")) trace.withWorker += 1;
        if (/skills\/[^"]+?\/SKILL\.md/.test(input.replace(/skills\/poteto-mode\/SKILL\.md/g, ""))) trace.withSkillPath += 1;
      }
      if (!calls.has(block.id)) {
        calls.set(block.id, block);
        order.push({ call: block.id });
      }
    }
  }
  // Each load, in order, credited only when its call returned without an error.
  const loads = [];
  trace.timeline = order.flatMap((event) => {
    if (event.said) return [event];
    const block = calls.get(event.call);
    const result = results.get(event.call);
    if (!result) return [];
    const found = [];
    // A compound shell command can print files and then fail on a later step, so its output counts either way.
    // `Read` and `Skill` deliver nothing when they fail.
    if (block.name === "Bash") {
      const printed = [];
      // A short file is placed by its own lines, not by shared ones such as `---`.
      for (const [file, mark] of marks) {
        const [all, own] = Array.isArray(mark) ? [mark, mark] : [mark.all, mark.at];
        if (all.every((line) => result.shown.includes(line))) printed.push({ file, how: "Bash", at: Math.min(...own.map((line) => result.shown.indexOf(line))) });
      }
      found.push(...printed.sort((x, y) => x.at - y.at).map(({ file, how }) => ({ file, how })));
    }
    if (result.failed) {
      loads.push(...found);
      return found.map((load) => ({ load }));
    }
    if (block.name === "Read" && typeof block.input?.file_path === "string") {
      const file = real(block.input.file_path);
      const prefix = within(file);
      if (prefix && files.has(file.slice(prefix.length))) found.push({ file: file.slice(prefix.length), how: "Read" });
    }
    if (block.name === "Skill" && typeof block.input?.skill === "string") {
      const [scope, name] = block.input.skill.includes(":") ? block.input.skill.split(":") : ["pstack", block.input.skill];
      if (scope === "pstack" && files.has(`skills/${name}/SKILL.md`)) found.push({ file: `skills/${name}/SKILL.md`, how: "Skill" });
    }
    loads.push(...found);
    return found.map((load) => ({ load }));
  });
  trace.loads = loads;
  // Without the plugin tree, which files were read cannot be known, so the inventory leaves the run out.
  trace.files = files.size ? new Set(loads.map((load) => load.file)) : null;
  return trace;
}

// A run whose agent waits on background subagents ends its turn and resumes once per report, so the trace holds
// one result per resumption. `claude plugin eval` keeps the last one's num_turns. Add them all up instead.
// total_cost_usd is already the session's running total, so cost needs no change.
// The plugin fingerprints eval.sh recorded, from out/digests.tsv, by variant folder.
// Each entry is [plugin fingerprint, samples/ fingerprint]. An empty field was not recorded.
function keptDigests() {
  const file = join(out, "digests.tsv");
  return existsSync(file) ? Object.fromEntries(readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => [line.split("\t")[0], line.split("\t").slice(1)])) : {};
}

// The transcript fingerprints eval.sh recorded for a variant, from out/<variant>/traces.tsv.
function keptSums(dir) {
  const file = join(out, dir, "traces.tsv");
  return existsSync(file) ? Object.fromEntries(readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => line.split("\t"))) : {};
}

function turnsOf(run) {
  if (!run.tracePath || !existsSync(run.tracePath)) return run.turns ?? 0;
  const results = readFileSync(run.tracePath, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const message = JSON.parse(line);
        return message.type === "result" && typeof message.num_turns === "number" ? [message.num_turns] : [];
      } catch {
        return [];
      }
    });
  return results.length ? results.reduce((sum, turns) => sum + turns, 0) : run.turns ?? 0;
}
// A run that timed out or hit its turn cap is still graded on what it did. One that never reached the model is not.
const graded = (run) => (run.graders ?? []).length > 0 && !/not logged in|authentication|api error|usage limit|rate limit|cannot confine/i.test(run.error ?? "");
const cases = [...new Set(variants.flatMap((variant) => variant.result.cases.map((item) => item.name)))];

// Score every finished run once. Every table below reads from here. A check counts distinct files, so a
// file read twice is one load. A run with no transcript keeps the CLI's verdicts, and the header says so.
let notByRead = 0;
for (const variant of variants) {
  // The tree the run loaded, or the copy beside the results when that has moved. With neither, the CLI's verdicts stay.
  const recorded = variant.result.suite?.plugins?.[0]?.path ?? join(out, "..", variant.dir);
  // The copy beside the results comes first: it is the snapshot this run kept. The recorded path still names
  // the files in the transcript.
  // A folder counts only when it holds a plugin: a manifest and a skills folder, not just the samples.
  const isPlugin = (path) => path && existsSync(join(path, "skills")) && (existsSync(join(path, "plugin.json")) || existsSync(join(path, ".claude-plugin", "plugin.json")));
  // When eval.sh recorded a fingerprint, the tree must match it. With none matching, the variant is scored
  // without a tree, which marks it as not comparable.
  const [recordedDigest, recordedCases] = keptDigests()[variant.dir] ?? [];
  const fingerprintOf = (path, cases) => {
    try {
      return fingerprint(path, cases);
    } catch {
      return null;
    }
  };
  // Without a recorded fingerprint, a copy is used only when its manifest names the plugin and version the
  // sessions loaded.
  const target = variant.result.suite?.plugins?.[0];
  const sameManifest = (path) => {
    const manifest = [join(path, ".claude-plugin", "plugin.json"), join(path, "plugin.json")].find((file) => existsSync(file));
    const { name, version } = manifest ? JSON.parse(readFileSync(manifest, "utf8")) : {};
    return name === target?.name && version === target?.version;
  };
  // The saved copy comes first: for a merged run it is the copy the merge checked. The recorded path still names
  // the files in the transcript.
  const candidates = [join(out, "..", variant.dir), recorded];
  const matches = (path) => (recordedDigest ? fingerprintOf(path) === recordedDigest : sameManifest(path));
  let tree = candidates.find((path) => isPlugin(path) && matches(path));
  // The checks come from the case files beside the results. When their fingerprint was recorded and no longer
  // matches, the run is scored without a tree, which marks the variant as not comparable.
  const casesChanged = Boolean(recordedCases) && fingerprintOf(join(out, "..", variant.dir), true) !== recordedCases;
  if (casesChanged) {
    console.error(`${variant.label}: the case files no longer match their recorded fingerprint`);
    tree = undefined;
  }
  const shipped = catalog(recorded, tree);
  variant.unscored = 0;
  variant.scored = Object.fromEntries(
    cases.map((name) => {
      // Changed case files are not read at all, so a damaged one cannot stop the report. The variant keeps
      // the CLI's verdicts and is marked as not comparable.
      const checks = casesChanged ? null : checksOf(variant, name);
      const runs = (variant.result.cases.find((item) => item.name === name)?.arms?.with ?? []).map((run, index) => {
        // A run keeps copies of its transcripts beside its results, which still work after the temporary
        // folders are cleaned or the run moves.
        // The kept copy if there is one, else the CLI's original. When eval.sh recorded a fingerprint, the file
        // used must match it. One that does not is not used, and the run is scored without a transcript, which
        // marks its variant as not comparable in the header.
        const copy = join(out, variant.dir, "traces", `${name}-${index + 1}.jsonl`);
        const sums = keptSums(variant.dir);
        const sum = sums[`${name}-${index + 1}`];
        // A variant that recorded fingerprints must have one for every session that reached the model.
        const required = Object.keys(sums).length > 0 && graded(run);
        // The first transcript that exists and, when a fingerprint was recorded, matches it.
        const chosen = [copy, run.tracePath].find((path) => path && existsSync(path) && (!required || (sum && sha(path) === sum)));
        if (required && !chosen) {
          console.error(`${variant.label}, ${name} run ${index + 1}: no transcript matches its recorded fingerprint, so none is used`);
          run.tracePath = null;
        } else run.tracePath = chosen;
        const trace = readTrace(run.tracePath, shipped, cases);
        const cli = Object.fromEntries((run.graders ?? []).map((grader) => [grader.name, grader.passed]));
        const verdicts = { ...cli };
        const loadedOtherwise = [];
        if (trace && checks && tree) {
          for (const check of checks) {
            const matching = (how) => new Set(trace.loads.filter((load) => (!how || load.how === how) && check.pattern.test(load.file)).map((load) => load.file)).size;
            const count = matching();
            const passed = count >= check.min && count <= check.max;
            if (passed && cli[check.name] === false && check.name.startsWith("reads-")) {
              notByRead += 1;
              loadedOtherwise.push(check.name);
            }
            verdicts[check.name] = passed;
          }
        } else if (graded(run)) variant.unscored += 1;
        return { number: index + 1, run, trace, verdicts, loadedOtherwise, finished: graded(run) };
      });
      return [name, runs];
    }),
  );
}
const finishedRuns = (variant, name) => variant.scored[name].filter((item) => item.finished);

const lines = [];
const table = (head, rows) => {
  lines.push(`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.join(" | ")} |`), "");
};
const labels = variants.map((variant) => variant.label);
const reasons = new Map();

const effort = existsSync(join(out, "effort.txt")) ? readFileSync(join(out, "effort.txt"), "utf8").trim() || "default" : "not recorded";
lines.push("# Do the runs read the skills the steps send them to?", "");
for (const variant of variants) {
  const { result } = variant;
  const plugin = result.suite?.plugins?.[0];
  const fork = recorded[variant.label] ?? forkOf(variant);
  const source = fork ? ` from ${fork.repo} at \`${fork.commit.slice(0, 7)}\`` : "";
  lines.push(`- **${variant.label}**: pstack ${plugin?.version ?? "?"}${source}, Claude Code ${result.claudeVersion}, model ${result.suite?.modelOverride ?? "default"}, effort ${effort}${result.partial ? `. Stopped early (${result.partialReason}), so its numbers are not comparable` : ""}${variant.unscored ? `. **${variant.unscored} finished runs had no transcript or case file, so they keep \`claude plugin eval\`'s verdicts, which count only \`Read\`. This variant is not comparable**` : ""}.`);
}
for (const variant of failed) lines.push(`- **${variant.label}**: no result. It failed before it wrote one, so this comparison is incomplete. Its output is above, in the eval.sh log.`);
if (!snapshot && pinnedForks.length) lines.push("", "This run predates the snapshot of `fork/suite/forks.json`, so its n/a rules come from today's file.");
lines.push("", "Each cell is runs that passed the check out of runs that finished. A skill counts as run when a call delivered its file: a `Read` of the file in the variant or a `Skill` call for it, either without an error, or a shell command whose output holds the file's distinctive lines, even when a later step of that command failed.", "");

// A check that is n/a for any variant is left out of the second row, so every variant there is scored on the same checks.
const skippedAnywhere = (check) => variants.some((variant) => notApplicable(variant, check));
const overall = (keep) =>
  variants.map((variant) => {
    let passed = 0;
    let total = 0;
    for (const name of cases) {
      for (const { verdicts } of finishedRuns(variant, name)) {
        for (const [check, ok] of Object.entries(verdicts)) {
          if (!check.startsWith("reads-") || notApplicable(variant, check) || !keep(check)) continue;
          total += 1;
          if (ok) passed += 1;
        }
      }
    }
    return total ? `${passed}/${total} (${Math.round((100 * passed) / total)}%)` : "no run";
  });
lines.push("## Overall", "");
table(["", ...labels], [
  ["Reads the steps call for, every check that applies", ...overall(() => true)],
  ["Only the checks that apply to every variant", ...overall((check) => !skippedAnywhere(check))],
]);

const section = (title, keep) => {
  const rows = [];
  for (const name of cases) {
    const checks = [...new Set(variants.flatMap((variant) => finishedRuns(variant, name).flatMap(({ verdicts }) => Object.keys(verdicts))))].filter(keep);
    for (const check of checks) {
      rows.push([
        name,
        check,
        ...variants.map((variant) => {
          const why = notApplicable(variant, check);
          if (why) {
            reasons.set(`${variant.label}: \`${check}\``, why);
            return "n/a";
          }
          const runs = finishedRuns(variant, name);
          const passed = runs.filter(({ verdicts }) => verdicts[check]).length;
          return runs.length ? `${passed}/${runs.length}` : "no run";
        }),
      ]);
    }
  }
  if (rows.length === 0) return;
  lines.push(`## ${title}`, "");
  table(["Case", "Check", ...labels], rows);
};
section("Reads the steps call for", (check) => check.startsWith("reads-"));
if (reasons.size) lines.push(...[...reasons].map(([where, why]) => `- n/a, ${where}. ${why}`), "");
if (notByRead) lines.push(`${notByRead} read checks passed only because the agent loaded the file with the \`Skill\` tool or a shell command, not with \`Read\`. \`claude plugin eval\` counts only \`Read\`, so its own report scores these as misses.`, "");
section("Restraint", (check) => !check.startsWith("reads-"));

lines.push("## Cost", "");
table(
  ["Case", ...labels.flatMap((label) => [`${label}: turns`, `${label}: USD`])],
  cases.map((name) => [
    name,
    ...variants.flatMap((variant) => {
      const runs = finishedRuns(variant, name).map(({ run }) => run);
      const value = (run, key) => (key === "turns" ? turnsOf(run) : run[key] ?? 0);
      const mean = (key) => (runs.length ? (runs.reduce((sum, run) => sum + value(run, key), 0) / runs.length).toFixed(key === "turns" ? 0 : 2) : "no run");
      return [mean("turns"), mean("costUsd")];
    }),
  ]),
);

const misses = [];
const leaks = [];
let traces = 0;
for (const name of cases) {
  const perVariant = variants.map((variant) => finishedRuns(variant, name));
  const files = [...new Set(perVariant.flatMap((runs) => runs.flatMap(({ trace }) => (trace?.files ? [...trace.files] : []))))].sort();
  traces += perVariant.flat().filter(({ trace }) => trace).length;
  if (files.length > 0) {
    lines.push(`## Every pstack file read: ${name}`, "");
    table(
      ["File", ...labels],
      files.map((file) => [`\`${file}\``, ...perVariant.map((runs) => `${runs.filter(({ trace }) => trace?.files?.has(file)).length}/${runs.filter(({ trace }) => trace?.files).length}`)]),
    );
    const agents = perVariant.map((runs) => runs.reduce((sum, { trace }) => ({ n: sum.n + (trace?.agents ?? 0), w: sum.w + (trace?.withWorker ?? 0), s: sum.s + (trace?.withSkillPath ?? 0) }), { n: 0, w: 0, s: 0 }));
    if (agents.some((count) => count.n > 0)) {
      table(["Subagent kickoffs", ...labels], [
        ["started", ...agents.map((count) => count.n)],
        ["name `worker.md`", ...agents.map((count) => count.w)],
        ["name a skill file", ...agents.map((count) => count.s)],
      ]);
    }
  }
  perVariant.forEach((runs, index) => {
    runs.forEach(({ number, trace, verdicts }) => {
      if (trace?.sawCases.length) leaks.push(`- ${labels[index]}, ${name}, run ${number}: ${trace.sawCases.map((call) => `\`${call}\``).join("; ")}`);
      const skipped = Object.entries(verdicts)
        .filter(([check, ok]) => check.startsWith("reads-") && !ok && !notApplicable(variants[index], check))
        .map(([check]) => check);
      if (skipped.length === 0) return;
      // In order, so the words around each read (or where a read should have been) stay in place.
      const timeline = trace ? trace.timeline.map((event) => (event.load ? `→ ${event.load.how} \`${event.load.file}\`` : event.said)).join("\n\n") : "(no transcript kept)";
      misses.push(`## ${labels[index]}, ${name}, run ${number}`, "", `Skipped: ${skipped.join(", ")}`, "", timeline.length > 8000 ? `${timeline.slice(0, 8000)}\n\n(cut at 8000 characters)` : timeline, "");
    });
  });
}
if (leaks.length) lines.push("## Runs that looked at the cases", "", "These runs touched `samples/` in the plugin, where the checks are written down. Treat their results as unblinded.", "", ...leaks, "");
if (traces === 0) lines.push("No transcript was found, so the list of every file read is missing, and the checks are `claude plugin eval`'s own, which count only `Read`.", "");

const allZero = variants.every((variant) => cases.every((name) => variant.scored[name].every(({ verdicts }) => !Object.entries(verdicts).some(([check, ok]) => check.startsWith("reads-") && ok))));
if (allZero) lines.push("**Every read check failed in every variant.** That usually means the runs never loaded the skill at all: look for a sign-in error above, or check that a prompt starting with `/pstack:` expands in `claude -p` on this Claude Code version.", "");

const runs = variants.flatMap((variant) =>
  cases.flatMap((name) =>
    variant.scored[name].map(({ number, run, verdicts, loadedOtherwise, finished, trace }) => ({
      variant: variant.label,
      case: name,
      run: number,
      finished,
      checks: verdicts,
      loadedNotByRead: loadedOtherwise,
      notApplicable: Object.keys(verdicts).filter((check) => notApplicable(variant, check)),
      filesRead: trace?.files ? [...trace.files].sort() : null,
      turns: turnsOf(run),
      costUsd: run.costUsd ?? null,
      error: run.error ?? null,
    })),
  ),
);
writeFileSync(join(out, "runs.json"), `${JSON.stringify(runs, null, 2)}\n`);
writeFileSync(join(out, "report.md"), `${lines.join("\n")}\n`);
writeFileSync(join(out, "misses.md"), misses.length ? `# What the agent said in runs that skipped a read\n\nEach run in order: the text the agent showed, and \`→\` for each pstack file a call delivered, with the tool that delivered it. Thinking is not kept in the trace, so a skip with no text before the answer has no stated reason.\n\n${misses.join("\n")}\n` : "No run skipped a read.\n");
console.log(lines.join("\n"));
console.log(`Saved: ${join(out, "report.md")}`);
console.log(`What the agent said when it skipped: ${join(out, "misses.md")}`);
if (failed.length) {
  console.error(`no result from: ${failed.map((variant) => variant.label).join(", ")}. The comparison is incomplete.`);
  process.exit(1);
}
