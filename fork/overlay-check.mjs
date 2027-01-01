#!/usr/bin/env node

// Stops fork/eval.sh --overlay before any session starts when an older commit's overlay cannot be built safely and
// in full by today's build script. Every input must be a plain file in the checkout, since a link could pull a
// file from outside it into a skill. And today's build script must use every overlay file: one it skips, such as
// the Codex sections of sp.3, would leave that text out, and the run would measure a build that never shipped.
//
//   node fork/overlay-check.mjs <folder holding the commit's fork/overlay> <today's fork/build.mjs>

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const [checkout, builder] = process.argv.slice(2);
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
for (const path of ["fork", "fork/overlay", "fork/fork.json", "FORK.md", "benchmarks", "benchmarks/README.md"]) {
  if (existsSync(join(checkout, path)) && lstatSync(join(checkout, path)).isSymbolicLink()) stop(`${path} in this commit is a link`);
}
const dir = join(checkout, "fork", "overlay");
const walk = (folder) =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) stop(`${relative(checkout, path)} in this commit is a link`);
    return stat.isDirectory() ? walk(path) : [relative(dir, path)];
  });
const files = walk(dir);
// The files today's build reads by name, and every file those include as {{name}}, followed transitively.
const used = new Set([...readFileSync(builder, "utf8").matchAll(/overlay\("([a-z/-]+\.[a-z]+)"\)/g)].map(([, name]) => name));
const queue = [...used];
while (queue.length) {
  const name = queue.pop();
  if (!files.includes(name)) continue;
  for (const [, part] of readFileSync(join(dir, name), "utf8").matchAll(/\{\{([a-z-]+)\}\}/g)) {
    if (!used.has(`${part}.md`)) used.add(`${part}.md`), queue.push(`${part}.md`);
  }
}
const skipped = files.filter((name) => !used.has(name));
if (skipped.length) stop(`today's build script does not use ${skipped.join(", ")} from this commit's overlay, so the build would not match what the commit shipped`);
