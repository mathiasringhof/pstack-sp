#!/usr/bin/env node

// Copies one fork/eval.sh run into benchmarks/results/<name>/ so the numbers can be committed.
// It keeps the report, what the agent said when it skipped a read, and one line of data per run.
// It drops transcripts, and replaces local paths, so nothing from the machine that ran it is published.
//
//   node fork/publish.mjs <out dir of one fork/eval.sh run> <name>

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [out, name] = process.argv.slice(2);
if (!out || !name || !/^[a-z0-9][a-z0-9.-]*$/.test(name) || !existsSync(join(out, "report.md"))) {
  console.error("usage: node fork/publish.mjs <out dir with report.md> <name, such as 2026-12-02-opus-medium>");
  process.exit(2);
}
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(ROOT, "benchmarks", "results", name);

const work = resolve(out, "..");
// The run folders each variant was loaded from. A merged run's transcripts name the original runs, which may sit
// anywhere, such as on a shared cache mount.
const origins = (existsSync(join(out, "variants.tsv")) ? readFileSync(join(out, "variants.tsv"), "utf8").trim().split("\n") : [])
  .map((line) => join(out, line.split("\t")[0], "aggregate-result.json"))
  .filter((file) => existsSync(file))
  .map((file) => JSON.parse(readFileSync(file, "utf8")).suite?.plugins?.[0]?.path)
  .filter(Boolean)
  .map((path) => dirname(path))
  .filter((path) => path !== work);
// Paths from the machine that ran it: its home, the run folders, the sandbox, and any other home folder.
const scrub = (text) =>
  [
    [`/private${work}`, "<run>"],
    [work, "<run>"],
    ...[...new Set(origins)].sort((a, b) => b.length - a.length).flatMap((path) => [[`/private${path}`, "<run>"], [path, "<run>"]]),
    [`/private${homedir()}`, "~"],
    [homedir(), "~"],
  ]
    .reduce((body, [from, to]) => body.split(from).join(to), text)
    .replace(/(?:\/private)?\/(?:tmp|var\/folders)\/[^\s"'`)\]]+/g, "<tmp>")
    .replace(/\/(?:Users|home)\/[^/\s"'`)\]]+/g, "~");
const LOCAL = /\/(?:Users|home)\/|\/private\/|\/tmp\/|\/var\/folders\//;

const read = (file, fallback) => (existsSync(join(out, file)) ? readFileSync(join(out, file), "utf8") : fallback);
const variants = read("variants.tsv", "").trim().split("\n").map((line) => line.split("\t"));
const pins = Object.fromEntries(read("pins.tsv", "").trim().split("\n").filter(Boolean).map((line) => line.split("\t")));
const forks = Object.fromEntries(read("forks.tsv", "").trim().split("\n").filter(Boolean).map((line) => line.split("\t")).map(([label, repo, commit]) => [label, { repo, commit }]));
// The pin the run used. eval.sh snapshots it. For an older run, the pin is unknown rather than today's.
const upstream = existsSync(join(out, "upstream.json")) ? JSON.parse(read("upstream.json")) : "not recorded";
// A run joined by fork/merge-runs.mjs lists the runs it came from, by folder name.
const mergedFrom = read("merged-from.txt", "").trim().split("\n").filter(Boolean);
// What merge-runs.mjs could not check from what a run recorded.
const unverified = read("unverified.txt", "").trim().split("\n").filter(Boolean);
const meta = { name, effort: read("effort.txt", "").trim() || (existsSync(join(out, "effort.txt")) ? "default" : "not recorded"), upstream, ...(mergedFrom.length ? { mergedFrom } : {}), ...(unverified.length ? { unverified } : {}), variants: [] };
for (const [dir, label] of variants) {
  const file = join(out, dir, "aggregate-result.json");
  if (!existsSync(file)) {
    meta.variants.push({ label, result: "none" });
    continue;
  }
  const result = JSON.parse(readFileSync(file, "utf8"));
  meta.variants.push({
    label,
    pstack: result.suite?.plugins?.[0]?.version ?? null,
    claudeCode: result.claudeVersion ?? null,
    model: result.suite?.modelOverride ?? "default",
    partial: result.partial ? result.partialReason ?? true : false,
    ...(forks[label] ?? {}),
    // The upstream commit this build sat on, from eval.sh. A third-party fork has none.
    ...(pins[dir] ? { upstream: pins[dir] } : {}),
  });
}

// report.mjs writes runs.json with the verdicts it scored from the transcripts, so the two always agree.
if (!existsSync(join(out, "runs.json"))) {
  console.error(`no runs.json in ${out}. Run node fork/report.mjs ${out} first.`);
  process.exit(2);
}
// JSON is scrubbed value by value, so a path inside an escaped string cannot break the file.
const scrubValues = (value) => (typeof value === "string" ? scrub(value) : Array.isArray(value) ? value.map(scrubValues) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrubValues(item)])) : value);
const json = (value) => `${JSON.stringify(scrubValues(value), null, 2)}\n`;
const scrubbed = {
  "report.md": scrub(read("report.md")),
  "misses.md": scrub(read("misses.md", "No run skipped a read.\n")),
  "meta.json": json(meta),
  "runs.json": json(JSON.parse(read("runs.json"))),
};
const leftover = Object.entries(scrubbed).filter(([, body]) => LOCAL.test(body)).map(([file, body]) => `${file} (${body.match(LOCAL)[0]})`);
if (leftover.length) {
  console.error(`a local path survived in ${leftover.join(", ")}. Nothing was written.`);
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
for (const [file, body] of Object.entries(scrubbed)) writeFileSync(join(dest, file), body);
console.log(`wrote ${dest}`);
