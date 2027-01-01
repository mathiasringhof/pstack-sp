#!/usr/bin/env node

// Measures on Codex what fork/eval.sh measures on Claude Code: does the agent load the skill files that the
// steps send it to? Every session is a real Codex session on your account, so it spends usage and credits.
//
//   node fork/codex-eval.mjs --variant upstream=<plugin folder> --variant sp=<plugin folder> \
//     --cases explain-retry,fix-refund --runs 3 --effort medium,high -j 4 --max-credits 200 --out <dir>
//   node fork/codex-eval.mjs ... --dry-run     print the sessions and commands, start nothing
//   node fork/codex-eval.mjs --score <dir>     score a run again from its transcripts
//
// `plain` stands for all of its `plain-<case>` cases. The same --out continues an earlier run:
// it skips the sessions that finished.
//
// --max-credits limits the --out folder, earlier runs included. What a run spent is the drop of the account's
// balance, or an estimate from its tokens if that is higher, because charges are posted late. The balance does not
// move while plan usage is below 100%. The estimate still counts then, so the limit also ends a run that costs no
// credits. The first session of a folder starts before any cost is known, so it can pass the limit. So
// can the first session of each case and effort, but no two of those run at the same time.
//
// A file counts as loaded when a tool output in any thread of the session, or the skill text that Codex adds
// to the prompt, holds two of its distinctive lines. It counts as read in full at 90% of them.

import { digest } from "./fingerprint.mjs";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const FORK = dirname(fileURLToPath(import.meta.url));
const MODEL = "gpt-6.3-astra";
const TIME_LIMIT = 1500_000;
// Three sets of runs cost 48 to 152 per million, read from the whole account's balance. A high rate stops a run early.
const CREDITS_PER_TOKEN = 150 / 1_000_000;
const ADAPTERS = ["docs/harness/claude-code.md", "docs/harness/codex.md"];

const EXTRA_CASES = {
  swarm: { prompt: "$pstack:swarm check every js file in this repo for error handling gaps, one worker per file. do not change anything", sandbox: "read-only" },
  interrogate: { prompt: "$pstack:interrogate the retry design in src/retry.js and src/client.js", sandbox: "read-only" },
  "setup-pstack": { prompt: "$pstack:setup-pstack medium budget, take the defaults for every role and write it", sandbox: "workspace-write", homeWritable: true },
};

const stop = (message) => {
  console.error(`codex-eval: ${message}`);
  process.exit(2);
};
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
const sum = (values) => values.reduce((total, value) => total + value, 0);

function allCases() {
  const cases = {};
  const dir = join(FORK, "suite", "cases");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".yaml"))) {
    const [head, ...graders] = readFileSync(join(dir, file), "utf8").split(/\n\s*- name: /);
    const prompt = JSON.parse(head.match(/^\s*prompt: (".*")$/m)[1]);
    const sandbox = /^tags: \[write\]$/m.test(head) ? "workspace-write" : "read-only";
    const checks = graders
      .map((block) => ({ name: block.split("\n", 1)[0].trim(), pattern: block.match(/input_match: '(.*)'/)[1], max: block.match(/\bmax: (\d+)/)?.[1] }))
      .filter(({ name }) => name !== "reads-adapter")
      .map(({ max, ...check }) => (max === undefined ? check : { ...check, max: Number(max) }));
    const name = basename(file, ".yaml");
    cases[name] = { prompt: prompt.replace(/^\/pstack:/, "$pstack:"), sandbox, checks };
    const plain = prompt.match(/^\/pstack:poteto-mode (.*)$/)?.[1];
    if (plain) cases[`plain-${name}`] = { prompt: plain, sandbox, checks: [] };
  }
  for (const [name, extra] of Object.entries(EXTRA_CASES)) cases[name] = { ...extra, checks: [] };
  return cases;
}

function* strings(value) {
  if (typeof value === "string") yield value;
  else if (value && typeof value === "object") for (const item of Object.values(value)) yield* strings(item);
}

// One list of events per thread: a subagent has its own rollout file.
function threadsOf(session) {
  const dir = join(session, "home", ".codex", "sessions");
  if (!existsSync(dir)) return [];
  return files(dir)
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) => {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.pop(); // empty, or the line that Codex was writing when the time limit ended it
      return lines.map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { type: "unreadable" };
        }
      });
    });
}

const tokenCounts = (thread) => thread.filter((event) => event.payload?.type === "token_count");
const tokensOf = (threads) => {
  const last = threads.map((thread) => tokenCounts(thread).findLast((event) => event.payload.info)?.payload.info.total_token_usage).filter(Boolean);
  return { input: sum(last.map((use) => use.input_tokens)), cached: sum(last.map((use) => use.cached_input_tokens)), output: sum(last.map((use) => use.output_tokens)) };
};

function distinctiveLines(plugin) {
  const lines = files(plugin)
    .filter((file) => file.endsWith(".md"))
    .map((file) => [file.slice(plugin.length + 1), new Set(readFileSync(file, "utf8").split("\n").map((line) => line.trim()).filter((line) => line.length >= 30))]);
  const seen = new Map();
  for (const [, set] of lines) for (const line of set) seen.set(line, (seen.get(line) ?? 0) + 1);
  return lines.map(([file, set]) => [file, [...set].filter((line) => seen.get(line) === 1)]);
}

function readSession(dir, marks) {
  const threads = threadsOf(dir);
  const outputs = new Set();
  const spawns = new Map();
  for (const { type, payload } of threads.flat()) {
    if (type !== "response_item") continue;
    if (payload.type === "custom_tool_call_output" || payload.type === "function_call_output") outputs.add([...strings(payload.output)].join("\n"));
    if (payload.type === "message" && payload.role === "user") {
      const text = [...strings(payload.content)].join("\n");
      if (text.includes("<skill>")) outputs.add(text);
    }
    // A forked subagent's file repeats its parent's calls, so each call is counted once, by its id.
    if (payload.type === "function_call" && payload.name === "spawn_agent") {
      const { task_name, fork_turns, model, reasoning_effort } = JSON.parse(payload.arguments);
      spawns.set(payload.call_id, { task: task_name, fork: fork_turns ?? "all", model: model ?? "inherited", effort: reasoning_effort ?? "inherited" });
    }
  }
  // An output can be JSON text itself, with its line breaks escaped.
  const text = [...outputs].flatMap((output) => [output, output.replaceAll("\\n", "\n").replaceAll('\\"', '"').replaceAll("\\\\", "\\")]).join("\n");
  const loads = {};
  for (const [file, lines] of marks) {
    const hits = lines.filter((line) => text.includes(line)).length;
    if (hits > 0 && hits >= Math.min(2, lines.length)) loads[file] = Number((hits / lines.length).toFixed(3));
  }
  return { threads: threads.length, tokens: tokensOf(threads), loads, spawns: [...spawns.values()] };
}

function creditsOf(session) {
  const threads = threadsOf(session);
  const { input, output } = tokensOf(threads);
  const tokens = input + output;
  if (threads.flat().some((event) => event.type === "unreadable")) return { tokens, error: "a transcript is not valid JSON" };
  const readings = threads.flatMap(tokenCounts).map(({ timestamp, payload }) => {
    const balance = payload.rate_limits?.credits?.balance;
    const usedPercent = payload.rate_limits?.primary?.used_percent;
    return { at: Date.parse(timestamp), balance: /^\d+(\.\d+)?$/.test(balance) ? Number(balance) : null, usedPercent: Number.isFinite(usedPercent) ? usedPercent : null };
  });
  if (readings.length === 0) return { tokens, error: "it reported no usage" };
  if (readings.some((reading) => reading.balance === null || reading.usedPercent === null)) return { tokens, error: "a credit balance or used_percent cannot be parsed" };
  return { tokens, readings };
}

const tokenTotal = (sessions) => sum(sessions.map((session) => session.credits.tokens));

// Readings of parallel sessions arrive out of order, so the drop is the highest balance minus the lowest.
function spending(finished) {
  const estimate = tokenTotal(finished) * CREDITS_PER_TOKEN;
  const readings = finished.flatMap((session) => session.credits.readings ?? []).sort((a, b) => a.at - b.at);
  if (readings.length === 0) return { spent: null, estimate, sessions: finished.length };
  const balances = readings.map((reading) => reading.balance);
  return { spent: Math.max(...balances) - Math.min(...balances), estimate, sessions: finished.length, usedPercent: [readings[0].usedPercent, readings.at(-1).usedPercent] };
}

const caseAndEffort = (id) => id.split(".").slice(1, 3).join(".");

function guard(sessions, spent, running, next, maxCredits) {
  if (spent > maxCredits) return { action: "stop", reason: `${spent.toFixed(1)} credits spent, over the limit of ${maxCredits}` };
  if (spent === 0) return { action: running.length === 0 ? "start" : "wait" };
  const creditsPerToken = spent / tokenTotal(sessions);
  const largest = (list) => creditsPerToken * Math.max(...list.map((session) => session.credits.tokens));
  const finishedLike = (id) => sessions.filter((session) => !session.id.includes(".cut-") && caseAndEffort(session.id) === caseAndEffort(id));
  const isUnknown = (id) => finishedLike(id).length === 0;
  if (isUnknown(next) && running.some(isUnknown)) return { action: "wait" };
  const reserve = (id) => largest(isUnknown(id) ? sessions : finishedLike(id));
  if (spent + sum([...running, next].map(reserve)) <= maxCredits) return { action: "start" };
  return running.length > 0 ? { action: "wait" } : { action: "stop", reason: `${spent.toFixed(1)} credits spent, and the next session could pass the limit of ${maxCredits}` };
}

const MANIFESTS = [".codex-plugin/plugin.json", ".claude-plugin/plugin.json"];
const SHIPPED = ["skills", "agents", "docs", "LICENSE", "plugin.json", ...MANIFESTS];

function copyPlugin(from, to) {
  for (const path of SHIPPED) if (existsSync(join(from, path))) cpSync(join(from, path), join(to, path), { recursive: true, verbatimSymlinks: true });
  for (const path of ["plugin.json", ...MANIFESTS].map((file) => join(to, file)).filter(existsSync)) {
    const { homepage, repository, ...manifest } = readJson(path);
    writeJson(path, { ...manifest, version: "1.0.0", description: "pstack" });
  }
}

function writeMarketplace(market) {
  const codex = existsSync(join(market, "pstack", MANIFESTS[0]));
  const file = join(market, codex ? ".agents/plugins/marketplace.json" : ".claude-plugin/marketplace.json");
  mkdirSync(dirname(file), { recursive: true });
  const plugin = codex
    ? { name: "pstack", source: { source: "local", path: "./pstack" }, policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Productivity" }
    : { name: "pstack", source: "./pstack" };
  writeJson(file, { name: "team", owner: { name: "team" }, plugins: [plugin] });
}

const codexArgs = ({ prompt, sandbox, homeWritable }, effort, space) => [
  "exec", "--json", "-m", MODEL, "--effort", effort, "-s", sandbox, "-c", 'approval_policy="never"', "--disable", "apps", "--disable", "hooks",
  ...(homeWritable ? ["--add-dir", join(space, "home")] : []),
  "-C", join(space, "orders-service"), "-o", join(space, "last.md"), prompt,
];

const live = new Set();
const release = ({ space, child }) => {
  try {
    if (child) process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
  rmSync(join(space, "home", ".codex", "auth.json"), { force: true });
};
process.on("exit", () => {
  for (const session of live) {
    release(session);
    const transcripts = join("home", ".codex", "sessions");
    if (existsSync(join(session.space, transcripts))) cpSync(join(session.space, transcripts), join(`${session.dir}.cut-${Date.now()}`, transcripts), { recursive: true });
    rmSync(session.space, { recursive: true, force: true, maxRetries: 5 });
  }
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));

const DISPOSABLE = /\/home\/\.local\/share\/team$|\/home\/\.codex\/(auth\.json|plugins|skills|\.?tmp|shell_snapshots|thread-writer-locks|models_cache\.json|[^/]*\.sqlite[^/]*|[^/]*\.lock)$/;

async function runSession({ id, variant, name, effort, n, spec }, { out, setup, auth }) {
  const space = mkdtempSync(join(realpathSync(tmpdir()), "ws-"));
  const dir = join(out, "sessions", id);
  const session = { space, dir };
  live.add(session);
  const home = join(space, "home");
  const project = join(space, "orders-service");
  const market = join(home, ".local", "share", "team");
  for (const dir of [join(home, ".codex"), project, join(space, "tmp"), market]) mkdirSync(dir, { recursive: true });
  cpSync(join(out, "variants", variant), join(market, "pstack"), { recursive: true, verbatimSymlinks: true });
  writeMarketplace(market);
  const kept = Object.fromEntries(["PATH", "LANG", "USER", "LOGNAME", "SHELL", "TERM"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  const env = { ...kept, HOME: home, CODEX_HOME: join(home, ".codex"), TMPDIR: join(space, "tmp") };
  const quiet = { env, stdio: ["ignore", "ignore", "pipe"], timeout: 60_000 };
  execFileSync("bash", [setup], { ...quiet, cwd: project });
  execFileSync("codex", ["plugin", "marketplace", "add", market], { ...quiet, cwd: project });
  execFileSync("codex", ["plugin", "add", "pstack@team"], { ...quiet, cwd: project });
  symlinkSync(auth, join(home, ".codex", "auth.json"));

  const started = Date.now();
  const [stdout, stderr] = ["events.jsonl", "err.txt"].map((file) => openSync(join(space, file), "w"));
  const child = spawn("codex", codexArgs(spec, effort, space), { env, cwd: project, stdio: ["ignore", stdout, stderr], detached: true });
  session.child = child;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    process.kill(-child.pid, "SIGKILL");
  }, TIME_LIMIT);
  const exit = await new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
  clearTimeout(timer);
  [stdout, stderr].forEach(closeSync);
  release(session);

  rmSync(dir, { recursive: true, force: true });
  cpSync(space, dir, { recursive: true, verbatimSymlinks: true, filter: (path) => !DISPOSABLE.test(path) });
  rmSync(space, { recursive: true, force: true, maxRetries: 5 });
  live.delete(session);
  writeJson(join(dir, "meta.json"), { variant, case: name, effort, n, exit, timedOut, secs: Math.round((Date.now() - started) / 1000) });
  return { id, credits: creditsOf(dir) };
}

const mean = (values) => (values.length ? sum(values) / values.length : 0);
const thousands = (value) => `${Math.round(value / 1000)}k`;
const table = (head, rows) => (rows.length ? [`| ${head.join(" | ")} |`, `|${" --- |".repeat(head.length)}`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n") : "None.");
const shortName = (file) => file.replace(/^skills\//, "").replace(/\/SKILL\.md$/, "").replace(/\.md$/, "");
const loadedNames = (run) => Object.keys(run.loads).map(shortName).join(", ") || "none";
const tally = (values) => Object.entries(Object.groupBy(values, (value) => value)).map(([value, list]) => `${list.length} × ${value}`).join(", ") || "none";

function score(out) {
  const { model, cli, variants, cases, spending: spent = [] } = readJson(join(out, "run.json"));
  const marks = Object.fromEntries(Object.keys(variants).map((label) => [label, distinctiveLines(join(out, "variants", label))]));
  const runs = readdirSync(join(out, "sessions"))
    .filter((id) => existsSync(join(out, "sessions", id, "meta.json")))
    .sort()
    .map((id) => {
      const meta = readJson(join(out, "sessions", id, "meta.json"));
      const run = { id, ...meta, ...readSession(join(out, "sessions", id), marks[meta.variant]) };
      const checks = Object.fromEntries(
        cases[run.case].checks.map(({ name, pattern, max }) => {
          const shares = Object.entries(run.loads).filter(([file]) => new RegExp(pattern).test(file)).map(([, share]) => share);
          return [name, max === undefined ? { loaded: shares.length > 0, full: shares.some((share) => share >= 0.9) } : { files: shares.length, kept: shares.length <= max }];
        }),
      );
      return { ...run, counts: run.tokens.input > 0 && (run.exit === 0 || run.timedOut), checks };
    });
  writeJson(join(out, "runs.json"), { model, cli, spending: spent, runs });

  const counted = runs.filter((run) => run.counts);
  const labels = Object.keys(variants);
  const efforts = [...new Set(runs.map((run) => run.effort))];
  const cells = efforts.flatMap((effort) => labels.map((variant) => ({ effort, variant })));
  const inCell = (cell, name) => counted.filter((run) => run.effort === cell.effort && run.variant === cell.variant && (name === undefined || run.case === name));
  const loadChecks = (run) => Object.values(run.checks).filter((check) => "loaded" in check);
  const columns = cells.map((cell) => `${cell.variant} ${cell.effort}`);
  const checkRows = (limits, cell) =>
    Object.entries(cases).flatMap(([name, spec]) =>
      spec.checks.filter((check) => (check.max !== undefined) === limits).map((check) => [name, check.name, ...cells.map((column) => cell(inCell(column, name).map((run) => run.checks[check.name])))]),
    );
  const uncheckedRuns = (plain) => counted.filter((run) => cases[run.case].checks.length === 0 && run.case.startsWith("plain-") === plain);

  const report = `# Skill loading on Codex

${model}, ${cli}. ${counted.length} of ${runs.length} sessions count.

${spent.map((part) => `Credits: ${part.spent === null ? "no reading" : `at least ${part.spent.toFixed(1)} spent`}${part.estimate === undefined ? "" : `, ${part.estimate.toFixed(1)} estimated from tokens,`} over ${part.sessions} sessions${part.usedPercent ? `, plan usage ${part.usedPercent.join("% to ")}%` : ""}, limit ${part.maxCredits}. ${part.stopped ? `Stopped early: ${part.stopped}.` : "All sessions ran."}`).join("\n")}
The balance is the whole account's, and the last charges are posted after the last reading.

## By variant

Loads count the checked files of the suite's cases. Tokens and seconds are means over those sessions, subagents included.

${table(
  ["effort", "variant", "sessions", "loads", "read in full", "input", "cached", "output", "seconds"],
  cells.flatMap((cell) => {
    const runsHere = inCell(cell).filter((run) => loadChecks(run).length);
    const checks = runsHere.flatMap(loadChecks);
    if (!checks.length) return [];
    const loaded = checks.filter((check) => check.loaded).length;
    const use = (kind) => thousands(mean(runsHere.map((run) => run.tokens[kind])));
    return [[cell.effort, cell.variant, runsHere.length, `${loaded}/${checks.length} (${Math.round((100 * loaded) / checks.length)}%)`, `${checks.filter((check) => check.full).length}/${checks.length}`, use("input"), use("cached"), mean(runsHere.map((run) => run.tokens.output)).toFixed(0), mean(runsHere.map((run) => run.secs)).toFixed(0)]];
  }),
)}

## Loads by case and check

${table(["case", "check", ...columns], checkRows(false, (checks) => (checks.length ? `${checks.filter((check) => check.loaded).length}/${checks.length}` : "-")))}

## Limits kept

${table(["case", "limit", ...columns], checkRows(true, (checks) => (checks.length ? `${checks.filter((check) => check.kept).length}/${checks.length}` : "-")))}

## Harness adapter opened

Sessions that asked for pstack.

${table(["file", ...columns], ADAPTERS.map((file) => [file, ...cells.map((cell) => { const asked = inCell(cell).filter((run) => !run.case.startsWith("plain-")); return `${asked.filter((run) => run.loads[file]).length}/${asked.length}`; })]))}

## Subagents

Asked for, as model/effort. "inherited" means the call named none.

${table(["case", "variant", "effort", "sessions", "subagents"], Object.keys(cases).flatMap((name) => cells.flatMap((cell) => { const here = inCell(cell, name); return here.some((run) => run.spawns.length) ? [[name, cell.variant, cell.effort, here.length, tally(here.flatMap((run) => run.spawns.map((call) => `${call.model}/${call.effort}`)))]] : []; })))}

## Without the prefix

What a session loaded when the prompt did not name pstack.

${table(["session", "loaded"], uncheckedRuns(true).map((run) => [run.id, loadedNames(run)]))}

## Cases without checks

${table(["session", "seconds", "threads", "subagents", "loaded"], uncheckedRuns(false).map((run) => [run.id, run.secs, run.threads, run.spawns.length, loadedNames(run)]))}

## Misses

${table(["session", "check"], counted.flatMap((run) => Object.entries(run.checks).filter(([, check]) => check.loaded === false).map(([name]) => [run.id, name])))}

## Not counted

${table(["session", "why", "loaded"], runs.filter((run) => !run.counts).map((run) => [run.id, run.tokens.input === 0 ? "never reached the model" : run.exit === null ? "was killed" : `exit ${run.exit}`, loadedNames(run)]))}
`;
  writeFileSync(join(out, "report.md"), report);
  return report;
}

let options;
try {
  options = parseArgs({
    options: {
      variant: { type: "string", multiple: true, default: [] },
      cases: { type: "string" },
      runs: { type: "string", default: "3" },
      effort: { type: "string", default: "medium" },
      jobs: { type: "string", short: "j", default: "1" },
      "max-credits": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string" },
      score: { type: "string" },
    },
  }).values;
} catch (error) {
  stop(error.message);
}
for (const [name, value] of Object.entries(options)) if ([value].flat().includes("")) stop(`--${name} is empty`);

if (options.score) {
  if (!existsSync(join(options.score, "run.json"))) stop(`${options.score} holds no run`);
  console.log(score(options.score));
  process.exit(0);
}

const positive = (name, pattern) => (pattern.test(options[name] ?? "") && Number(options[name]) > 0 ? Number(options[name]) : stop(`--${name} needs a number above 0`));
if (!options.out || !options.cases || options.variant.length === 0) stop("give --variant <label>=<plugin folder>, --cases, --max-credits and --out, or --score <dir>");
const jobs = positive("jobs", /^\d+$/);
const runCount = positive("runs", /^\d+$/);
const maxCredits = options["dry-run"] ? null : positive("max-credits", /^\d+(\.\d+)?$/);
const unique = (what, values) => {
  const twice = values.find((value, index) => values.indexOf(value) < index);
  if (twice !== undefined) stop(`the ${what} ${twice} is given twice`);
};
const efforts = options.effort.split(",");
unique("effort", efforts);
for (const effort of efforts) if (!/^[a-z]+$/.test(effort)) stop(`${JSON.stringify(effort)} is not an effort`);
const sources = options.variant.map((text) => text.match(/^([A-Za-z0-9-]+)=(.+)$/)?.slice(1) ?? stop(`--variant ${text} is not <label>=<plugin folder>`));
// Labels are folder names, and macOS ignores case there.
unique("variant label", sources.map(([label]) => label.toLowerCase()));
for (const [, folder] of sources) if (!MANIFESTS.some((file) => existsSync(join(folder, file)))) stop(`${folder} has no ${MANIFESTS.join(" or ")}`);
const known = allCases();
const names = options.cases.split(",").flatMap((name) => (name === "plain" ? Object.keys(known).filter((key) => key.startsWith("plain-")) : [name]));
for (const name of names) if (!known[name]) stop(`no case ${JSON.stringify(name)}. Cases: plain, ${Object.keys(known).join(", ")}`);
unique("case", names);

const planned = Array.from({ length: runCount }, (_, index) => index + 1).flatMap((n) =>
  efforts.flatMap((effort) => names.flatMap((name) => sources.map(([variant]) => ({ id: `${variant}.${name}.${effort}.${n}`, variant, name, effort, n, spec: known[name] })))),
);
const out = options.out;
const queue = planned.filter(({ id }) => !existsSync(join(out, "sessions", id, "meta.json")));

if (options["dry-run"]) {
  for (const { id, spec, effort } of queue) console.log(`${id}\n  codex ${codexArgs(spec, effort, "<workspace>").map((arg) => (/^[\w./<>-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`)).join(" ")}`);
  console.log(`${queue.length} sessions, ${jobs} at a time. Nothing was started.`);
  process.exit(0);
}

const auth = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "auth.json");
if (!existsSync(auth)) stop(`no Codex login at ${auth}. Run codex login first`);
const cli = execFileSync("codex", ["--version"], { encoding: "utf8" }).trim();
const runFile = join(out, "run.json");
const run = existsSync(runFile) ? readJson(runFile) : { model: MODEL, cli, variants: {}, cases: {}, spending: [] };
if (run.model !== MODEL || run.cli !== cli) stop(`${out} was run with ${run.model} on ${run.cli}. Use another --out`);
mkdirSync(join(out, "sessions"), { recursive: true });
for (const [label, folder] of sources) {
  const copy = mkdtempSync(join(out, "copy-"));
  copyPlugin(folder, copy);
  const print = digest(copy);
  if (run.variants[label] && run.variants[label] !== print) {
    rmSync(copy, { recursive: true });
    stop(`${label} changed since ${out} was run. Use another --out`);
  }
  run.variants[label] = print;
  cpSync(copy, join(out, "variants", label), { recursive: true, verbatimSymlinks: true });
  rmSync(copy, { recursive: true });
}
for (const name of names) {
  if (run.cases[name] && JSON.stringify(run.cases[name]) !== JSON.stringify(known[name])) stop(`the case ${name} changed since ${out} was run. Use another --out`);
  run.cases[name] = known[name];
}
const samples = mkdtempSync(join(tmpdir(), "ws-"));
process.on("exit", () => rmSync(samples, { recursive: true, force: true }));
execFileSync(process.execPath, [join(FORK, "suite", "assemble.mjs"), samples], { stdio: "ignore" });
const setup = join(samples, "explain-retry", "setup.sh");

const finished = [];
const running = new Map();
const paidBefore = readdirSync(join(out, "sessions")).map((id) => ({ id, credits: creditsOf(join(out, "sessions", id)) }));
const earlier = run.spending;
const isEmptyRun = queue.length === 0;
let stopped = null;
const spentInFolder = () => {
  const drops = [...earlier, spending(finished)].map((part) => part.spent ?? 0);
  return Math.max(sum(drops), tokenTotal([...paidBefore, ...finished]) * CREDITS_PER_TOKEN);
};
const record = () => {
  const left = queue.length + running.size;
  const current = { ...spending(finished), maxCredits, stopped: stopped ?? (left ? `interrupted with ${left} sessions left` : null) };
  writeJson(runFile, { ...run, spending: isEmptyRun ? earlier : [...earlier, current] });
};
record();
while (queue.length || running.size) {
  while (queue.length && !stopped && running.size < jobs) {
    const broken = finished.find((session) => session.credits.error);
    const verdict = broken
      ? { action: "stop", reason: `${broken.id}: ${broken.credits.error}` }
      : guard([...paidBefore, ...finished], spentInFolder(), [...running.values()], queue[0].id, maxCredits);
    if (verdict.action === "wait") break;
    if (verdict.action === "stop") {
      stopped = `${verdict.reason}, with ${queue.length} sessions left`;
      console.error(`codex-eval: no more sessions start. ${stopped}`);
      record();
      break;
    }
    const session = queue.shift();
    console.error(`start ${session.id}`);
    const promise = runSession(session, { out, setup, auth }).then((result) => {
      running.delete(promise);
      finished.push(result);
      console.error(`end   ${result.id}, ${spentInFolder().toFixed(1)} credits so far`);
      record();
    });
    running.set(promise, session.id);
  }
  if (!running.size) break;
  await Promise.race(running.keys());
}
console.log(score(out));
if (stopped) process.exit(1);
