import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const EVAL = join(HERE, "../codex-eval.mjs");
const root = realpathSync(mkdtempSync(join(tmpdir(), "codex-eval-test-")));
after(() => rmSync(root, { recursive: true }));

const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const LINES = "A first line that only the unslop skill holds.\nA second line that only the unslop skill holds.\n";
for (const [label, manifest, version] of [["old", ".claude-plugin", "0.1.0"], ["new", ".codex-plugin", "0.1.0-sp.9"]]) {
  write(join(root, label, manifest, "plugin.json"), JSON.stringify({ name: "pstack", version, repository: "https://example.com/fork" }));
  write(join(root, label, "skills/unslop/SKILL.md"), LINES);
  write(join(root, label, "README.md"), "Measured in benchmarks.");
}

let count = 0;
function evaluate(config, args) {
  const box = join(root, `box-${++count}`);
  const bin = join(box, "bin");
  write(join(bin, "config.json"), JSON.stringify(config));
  write(join(bin, "log"), "");
  write(join(box, "login/auth.json"), "secret");
  copyFileSync(join(HERE, "fake-codex.mjs"), join(bin, "codex"));
  chmodSync(join(bin, "codex"), 0o755);
  write(join(bin, "package.json"), '{"type":"module"}');
  const command = (more) => [process.execPath, [EVAL, "--variant", `old=${join(root, "old")}`, "--out", join(box, "out"), ...more]];
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: join(box, "login") };
  const run = (more = args) => spawnSync(...command(more), { encoding: "utf8", env });
  const start = (more) => spawn(...command(more), { stdio: "ignore", env });
  const log = () => readFileSync(join(bin, "log"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { ...run(), run, start, log, box, out: join(box, "out") };
}
const started = (log) => log.filter((entry) => entry.call === "start");

test("runs each session alone in a neutral workspace, in parallel, and scores it", () => {
  const args = ["--variant", `new=${join(root, "new")}`, "--cases", "explain-retry,setup-pstack", "--runs", "2", "-j", "3", "--max-credits", "900"];
  const result = evaluate({ cost: 1, ms: 800 }, args);
  assert.equal(result.status, 0, result.stderr);
  const sessions = started(result.log());
  assert.equal(sessions.length, 8);

  const home = sessions[0].env.HOME;
  const space = dirname(home);
  assert.deepEqual(sessions[0].args, [
    "exec", "--json", "-m", "gpt-6.3-astra", "--effort", "medium", "-s", "read-only", "-c", 'approval_policy="never"', "--disable", "apps", "--disable", "hooks",
    "-C", join(space, "orders-service"), "-o", join(space, "last.md"), "$pstack:poteto-mode how does retry work here? are we sure the backoff is right?",
  ]);
  const setups = sessions.filter(({ args }) => args.at(-1).startsWith("$pstack:setup-pstack"));
  assert.equal(setups.length, 4);
  for (const { args, env } of setups) assert.equal(args[args.indexOf("--add-dir") + 1], env.HOME);

  assert.equal(new Set(sessions.map(({ env }) => env.HOME)).size, 8);
  for (const session of sessions) {
    assert.equal(session.auth, join(result.box, "login/auth.json"));
    assert.ok(session.project.includes("src"));
    assert.ok(!session.market.some((path) => path.endsWith("README.md")));
    const { PATH, ...env } = session.env;
    assert.doesNotMatch(JSON.stringify([session.args, env]), /codex-eval|box-|explain-retry|sp\.9/);
  }
  assert.equal(sessions.filter(({ market }) => market.includes(".agents/plugins/marketplace.json") && market.includes("pstack/.codex-plugin/plugin.json")).length, 4);
  assert.equal(sessions.filter(({ market }) => market.includes(".claude-plugin/marketplace.json") && market.includes("pstack/.claude-plugin/plugin.json")).length, 4);
  for (const { env } of sessions) assert.ok(!existsSync(dirname(env.HOME)));
  assert.equal(readFileSync(join(result.box, "login/auth.json"), "utf8"), "secret");
  assert.ok(!readdirSync(result.out, { recursive: true }).some((path) => path.endsWith("auth.json")));
  for (const label of ["old", "new"]) assert.doesNotMatch(readFileSync(join(result.out, "variants", label, label === "old" ? ".claude-plugin" : ".codex-plugin", "plugin.json"), "utf8"), /0\.1\.0|example/);

  let running = 0;
  const load = result.log().filter(({ call }) => call === "start" || call === "end").map(({ call }) => (running += call === "start" ? 1 : -1));
  assert.equal(Math.max(...load), 3);
  assert.deepEqual(load.slice(0, 2), [1, 0], "the first session runs alone, to learn what one costs");

  const { runs, spending } = JSON.parse(readFileSync(join(result.out, "runs.json"), "utf8"));
  assert.equal(spending[0].spent, 8);
  const explain = runs.find(({ id }) => id === "new.explain-retry.medium.1");
  assert.deepEqual(explain.checks["reads-unslop"], { loaded: true, full: true });
  assert.deepEqual(explain.checks["reads-playbook-investigation"], { loaded: false, full: false });
  assert.deepEqual(explain.spawns, [{ task: "x", fork: "all", model: "inherited", effort: "high" }]);
  for (const file of ["report.md", "runs.json"]) assert.ok(!readFileSync(join(result.out, file), "utf8").includes(root));

  assert.equal(result.run().status, 0);
  assert.equal(started(result.log()).length, 8, "a second run starts nothing that finished");
});

const stoppedEarly = /no more sessions start/;
const cost = (log) => log.filter((entry) => entry.call === "end").reduce((total, entry) => total + entry.cost, 0);

test("stops before the credits pass the limit, with parallel sessions counted", () => {
  const result = evaluate({ cost: 10, ms: 400 }, ["--cases", "explain-retry", "--runs", "20", "-j", "6", "--max-credits", "100"]);
  assert.equal(result.status, 1);
  assert.ok(cost(result.log()) > 60 && cost(result.log()) <= 100, `${cost(result.log())} credits`);
  assert.match(result.stderr, stoppedEarly);
});

for (const [name, config] of Object.entries({ "charges are posted late": { unposted: 3 }, "plan usage is below 100% and the balance stands still": { usedPercent: 40 } })) {
  test(`stops at the limit when ${name}`, () => {
    const result = evaluate({ cost: 10, ...config }, ["--cases", "explain-retry", "--runs", "6", "--max-credits", "28"]);
    assert.equal(result.status, 1);
    assert.equal(cost(result.log()), 20);
  });
}

test("counts what the folder spent before, and keeps the reason for a stop", () => {
  const result = evaluate({ cost: 10 }, ["--cases", "explain-retry", "--runs", "6", "--max-credits", "28"]);
  assert.match(result.stdout, /Stopped early: .*with 4 sessions left/);
  assert.doesNotMatch(result.stdout, /All sessions ran/);

  const again = result.run();
  assert.equal(again.status, 1);
  assert.equal(cost(result.log()), 20, "a second run starts nothing");

  const scored = spawnSync(process.execPath, [EVAL, "--score", result.out], { encoding: "utf8" }).stdout;
  assert.equal(scored.match(/Stopped early: .*with 4 sessions left/g).length, 2);
  assert.doesNotMatch(scored, /All sessions ran/);

  const raised = result.run(["--cases", "explain-retry", "--runs", "3", "--max-credits", "40"]);
  assert.equal(raised.status, 0, raised.stderr);
  assert.equal(cost(result.log()), 30, "a higher limit goes on");
});

test("counts a session that an interrupted run cut off", async () => {
  const result = evaluate({ cost: 10, ms: 5000 }, ["--cases", "explain-retry", "--max-credits", "15", "--dry-run"]);
  const child = result.start(["--cases", "explain-retry", "--max-credits", "15"]);
  while (!result.log().some(({ call }) => call === "saved")) await setTimeout(20);
  child.kill("SIGINT");
  await once(child, "close");
  const again = result.run(["--cases", "explain-retry", "--max-credits", "15"]);
  assert.equal(again.status, 1);
  assert.equal(started(result.log()).length, 1);
  assert.match(again.stdout, /interrupted with 3 sessions left/);
});

test("reserves for each case what that case costs", () => {
  const result = evaluate({ cost: 10, costs: { refund: 50 } }, ["--cases", "fix-refund,explain-retry", "--runs", "1", "--max-credits", "130"]);
  assert.equal(cost(result.log()), 60);
  assert.equal(result.run(["--cases", "explain-retry", "--runs", "3", "--max-credits", "105"]).status, 0);
  assert.equal(cost(result.log()), 80, "two more small sessions fit");
  assert.equal(result.run(["--cases", "fix-refund", "--runs", "2", "--max-credits", "130"]).status, 1);
  assert.equal(cost(result.log()), 80, "a second large session does not");
});

test("passes the limit by no more than one session of a cost it does not know", () => {
  const result = evaluate({ cost: 10, ms: 300, costs: { interrogate: 50 } }, ["--cases", "explain-retry,interrogate", "--runs", "4", "-j", "4", "--max-credits", "55"]);
  assert.equal(result.status, 1);
  assert.equal(started(result.log()).filter(({ args }) => args.at(-1).includes("interrogate")).length, 1);
  assert.match(result.stderr, stoppedEarly);
});

test("learns the cost of each effort on its own", () => {
  const result = evaluate({ cost: 10, ms: 300, costs: { high: 50 } }, ["--cases", "explain-retry", "--effort", "medium,high", "--runs", "4", "-j", "4", "--max-credits", "100"]);
  assert.equal(result.status, 1);
  assert.equal(started(result.log()).filter(({ args }) => args.includes("high")).length, 1);
  assert.ok(cost(result.log()) <= 100, `${cost(result.log())} credits`);
});

for (const balance of ["47996.711569166048012.921619166047941", "", null]) {
  test(`stops when the balance reads ${JSON.stringify(balance)}`, () => {
    const result = evaluate({ cost: 1, balance }, ["--cases", "explain-retry", "--runs", "5", "-j", "4", "--max-credits", "900"]);
    assert.equal(result.status, 1);
    assert.equal(started(result.log()).length, 1);
    assert.match(result.stderr, /cannot be parsed/);
  });
}

for (const [name, args] of Object.entries({
  "without --max-credits": ["--cases", "explain-retry"],
  "with an empty --max-credits": ["--cases", "explain-retry", "--max-credits", ""],
  "with --max-credits 0": ["--cases", "explain-retry", "--max-credits", "0"],
  "with an empty --cases": ["--cases", "", "--max-credits", "5"],
  "with an empty case name": ["--cases", "explain-retry,", "--max-credits", "5"],
  "with an effort given twice": ["--cases", "explain-retry", "--effort", "medium,medium", "--max-credits", "5"],
  "with a case given twice": ["--cases", "plain,plain-explain-retry", "--max-credits", "5"],
  "with a variant label given twice": ["--cases", "explain-retry", "--variant", `Old=${join(root, "new")}`, "--max-credits", "5"],
  "with --dry-run": ["--cases", "explain-retry", "--dry-run"],
})) {
  test(`starts nothing ${name}`, () => {
    const result = evaluate({ cost: 1 }, args);
    assert.equal(result.status, name === "with --dry-run" ? 0 : 2);
    assert.deepEqual(result.log(), []);
  });
}
