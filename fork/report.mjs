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

import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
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

// The forks as they were pinned when this run started. eval.sh snapshots the file. Older runs fall back to today's.
const forksFile = existsSync(join(out, "forks.json")) ? join(out, "forks.json") : join(FORK, "suite", "forks.json");
const pinnedForks = Object.values(JSON.parse(readFileSync(forksFile, "utf8")));
const forkOf = (variant) => pinnedForks.find((fork) => fork.label === variant.label);
// A third-party fork can lack a step that the check looks for, such as the adapter. Such a cell reads "n/a",
// with the reason under the table, and stays out of the overall score and the misses.
const notApplicable = (variant, check) => forkOf(variant)?.notApplicable?.[check];

// The checks of each case, from the case.yaml the run used. Only `tool_used` checks on `Read` are rescored.
function checksOf(variant, name) {
  const file = join(out, "..", variant.dir, "samples", name, "case.yaml");
  if (!existsSync(file)) return [];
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
// A pstack file is any file under the plugin root the run loaded, named by its path from that root.
// macOS reaches /tmp as /private/tmp too, so compare real paths where the file still exists.
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The Markdown files a shell command prints, such as `cat`, `sed -n`, or `head`. Variables the command
// sets itself, as in `P=<root>/skills; cat $P/tdd/SKILL.md`, are expanded first.
function shellReads(command) {
  if (!/(?:^|[\s;&|(])(?:cat|head|tail|sed|less|more|awk|bat|nl)\s/.test(command)) return [];
  const vars = {};
  for (const [, name, , double, single, bare] of command.matchAll(/(?:^|[\s;&|(])([A-Za-z_][A-Za-z0-9_]*)=("([^"]*)"|'([^']*)'|([^\s;&|]+))/g)) vars[name] = double ?? single ?? bare;
  const expanded = command.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name) => vars[name] ?? whole);
  return [...expanded.matchAll(/[^\s"'`;|&<>()=]+\.md\b/g)].map(([path]) => path);
}
function readTrace(path, root, caseNames) {
  if (!path || !existsSync(path)) return null;
  const top = real(root);
  const prefix = `${top}/`;
  const answerKey = new RegExp(`samples/(?:${caseNames.map(escape).join("|")})/`);
  const trace = { files: new Set(), reads: [], shellReads: [], skillCalls: new Map(), failedIds: new Set(), agents: 0, withWorker: 0, withSkillPath: 0, timeline: [], sawCases: [] };
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    const fromAgent = message.type === "assistant" || message.message?.role === "assistant";
    for (const block of blocks(message)) {
      if (block.type === "text" && fromAgent && typeof block.text === "string" && block.text.trim()) trace.timeline.push({ said: block.text.trim() });
      if (block.type === "tool_result") {
        if (block.is_error) trace.failedIds.add(block.tool_use_id);
        // The cases sit in the plugin as samples/<case>/. A run that lists or searches there can see what is checked.
        const shown = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
        if (answerKey.test(shown)) trace.sawCases.push(`a tool result named ${shown.match(answerKey)[0]}`);
      }
      if (block.type !== "tool_use") continue;
      const input = JSON.stringify(block.input ?? {});
      const searched = typeof block.input?.path === "string" ? real(block.input.path) : null;
      if (input.includes(`${prefix}samples`) || (searched && (top === searched || top.startsWith(`${searched}/`)))) trace.sawCases.push(`${block.name} ${input.slice(0, 200)}`);
      if (block.name === "Read" && typeof block.input?.file_path === "string") {
        trace.reads.push(input);
        const file = real(block.input.file_path);
        if (file.startsWith(prefix)) {
          trace.files.add(file.slice(prefix.length));
          trace.timeline.push({ read: file.slice(prefix.length) });
        }
      }
      if (block.name === "Bash" && typeof block.input?.command === "string") {
        for (const path of shellReads(block.input.command)) {
          trace.shellReads.push(path);
          const file = path.startsWith("/") ? real(path) : null;
          if (file?.startsWith(prefix)) {
            trace.files.add(file.slice(prefix.length));
            trace.timeline.push({ read: file.slice(prefix.length), shell: true });
          }
        }
      }
      if (block.name === "Skill" && typeof block.input?.skill === "string") trace.skillCalls.set(block.id, block.input.skill.replace(/^[^:]+:/, ""));
      if (block.name === "Agent" || block.name === "Task") {
        trace.agents += 1;
        if (input.includes("worker.md")) trace.withWorker += 1;
        if (/skills\/[^"]+?\/SKILL\.md/.test(input.replace(/skills\/poteto-mode\/SKILL\.md/g, ""))) trace.withSkillPath += 1;
      }
    }
  }
  // A refused `Skill` call loads nothing. Upstream's hidden skills are always refused.
  trace.skills = [...trace.skillCalls].filter(([id]) => !trace.failedIds.has(id)).map(([, skill]) => skill);
  for (const skill of trace.skills) {
    trace.files.add(`skills/${skill}/SKILL.md`);
    trace.timeline.push({ skill });
  }
  return trace;
}

// A run whose agent waits on background subagents ends its turn and resumes once per report, so the trace holds
// one result per resumption. `claude plugin eval` keeps the last one's num_turns. Add them all up instead.
// total_cost_usd is already the session's running total, so cost needs no change.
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

// Score every finished run once. Every table below reads from here.
let notByRead = 0;
let disagreements = 0;
for (const variant of variants) {
  const root = variant.result.suite?.plugins?.[0]?.path ?? join(out, "..", variant.dir);
  variant.scored = Object.fromEntries(
    cases.map((name) => {
      const checks = checksOf(variant, name);
      const runs = (variant.result.cases.find((item) => item.name === name)?.arms?.with ?? []).map((run, index) => {
        const trace = readTrace(run.tracePath, root, cases);
        const verdicts = Object.fromEntries((run.graders ?? []).map((grader) => [grader.name, grader.passed]));
        const loadedOtherwise = [];
        if (trace) {
          for (const check of checks) {
            const byRead = trace.reads.filter((input) => check.pattern.test(input)).length;
            const byShell = trace.shellReads.filter((file) => check.pattern.test(file)).length;
            const bySkill = trace.skills.filter((skill) => check.pattern.test(`skills/${skill}/SKILL.md`)).length;
            const count = byRead + byShell + bySkill;
            const passed = count >= check.min && count <= check.max;
            const readOnly = byRead >= check.min && byRead <= check.max;
            if (check.name in verdicts && verdicts[check.name] !== readOnly) disagreements += 1;
            if (passed !== readOnly && check.name.startsWith("reads-")) {
              notByRead += 1;
              loadedOtherwise.push(check.name);
            }
            verdicts[check.name] = passed;
          }
        }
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
  const fork = forkOf(variant);
  const source = fork ? ` from ${fork.repo} at \`${fork.commit.slice(0, 7)}\`` : "";
  lines.push(`- **${variant.label}**: pstack ${plugin?.version ?? "?"}${source}, Claude Code ${result.claudeVersion}, model ${result.suite?.modelOverride ?? "default"}, effort ${effort}${result.partial ? `. Stopped early (${result.partialReason}), so its numbers are not comparable` : ""}.`);
}
for (const variant of failed) lines.push(`- **${variant.label}**: no result. It failed before it wrote one, so this comparison is incomplete. Its output is above, in the eval.sh log.`);
lines.push("", "Each cell is runs that passed the check out of runs that finished. A skill counts as run when the agent read its file, with `Read` or a shell command such as `cat`, or loaded it with a `Skill` call that succeeded.", "");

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
if (disagreements) lines.push(`**Warning:** in ${disagreements} checks, counting \`Read\` calls in the transcript gave a different verdict from \`claude plugin eval\`. The tables use the transcript. Look at runs.json before you trust them.`, "");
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
  const files = [...new Set(perVariant.flatMap((runs) => runs.flatMap(({ trace }) => (trace ? [...trace.files] : []))))].sort();
  traces += perVariant.flat().filter(({ trace }) => trace).length;
  if (files.length > 0) {
    lines.push(`## Every pstack file read: ${name}`, "");
    table(
      ["File", ...labels],
      files.map((file) => [`\`${file}\``, ...perVariant.map((runs) => `${runs.filter(({ trace }) => trace?.files.has(file)).length}/${runs.filter(({ trace }) => trace).length}`)]),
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
      const timeline = trace ? trace.timeline.map((event) => (event.read ? `→ ${event.shell ? "Bash read" : "Read"} \`${event.read}\`` : event.skill ? `→ Skill \`${event.skill}\`` : event.said)).join("\n\n") : "(no transcript kept)";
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
      filesRead: trace ? [...trace.files].sort() : null,
      turns: turnsOf(run),
      costUsd: run.costUsd ?? null,
      error: run.error ?? null,
    })),
  ),
);
writeFileSync(join(out, "runs.json"), `${JSON.stringify(runs, null, 2)}\n`);
writeFileSync(join(out, "report.md"), `${lines.join("\n")}\n`);
writeFileSync(join(out, "misses.md"), misses.length ? `# What the agent said in runs that skipped a read\n\nEach run in order: the text the agent showed, and \`→\` for each pstack file it read or skill it loaded. Thinking is not kept in the trace, so a skip with no text before the answer has no stated reason.\n\n${misses.join("\n")}\n` : "No run skipped a read.\n");
console.log(lines.join("\n"));
console.log(`Saved: ${join(out, "report.md")}`);
console.log(`What the agent said when it skipped: ${join(out, "misses.md")}`);
if (failed.length) {
  console.error(`no result from: ${failed.map((variant) => variant.label).join(", ")}. The comparison is incomplete.`);
  process.exit(1);
}
