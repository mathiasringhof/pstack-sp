// Fingerprints that fork/eval.sh records as a run starts, and that fork/merge-runs.mjs and fork/report.mjs check
// before they trust a kept copy. A fingerprint that cannot be taken throws, so no caller trusts a partial one.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";

export const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

// A fingerprint of a plugin copy: every file but the cases, by path and content. Links are hashed as their
// target text, not followed.
// With `cases`, it fingerprints only samples/, the case files and sample project the sessions ran.
export function digest(tree, cases = false) {
  const hash = createHash("sha256");
  const walk = (dir) =>
    readdirSync(dir)
      .sort()
      .forEach((name) => {
        const path = join(dir, name);
        const rel = relative(tree, path);
        if (!cases && rel === "samples") return;
        const stat = lstatSync(path);
        // A link to a file outside the tree would let what the session used change without changing the
        // fingerprint, so such a link is refused.
        // An absolute link would keep pointing at this tree after a copy, so only relative links are kept.
        if (stat.isSymbolicLink() && readlinkSync(path).startsWith("/")) {
          throw new Error(`${path} is an absolute link, so a copy of the plugin would still read from here`);
        }
        if (stat.isSymbolicLink() && !(existsSync(path) && `${realpathSync(path)}/`.startsWith(`${realpathSync(cases ? join(tree, "samples") : tree)}/`))) {
          throw new Error(`${path} is a link that leaves the plugin, so it cannot be fingerprinted`);
        }
        if (stat.isDirectory()) return walk(path);
        // The executable bit counts: a hook a plugin runs directly needs it.
        const mode = stat.mode & 0o111 ? "x" : "-";
        hash.update(`${rel}\0${mode}\0${stat.isSymbolicLink() ? `link:${readlinkSync(path)}` : readFileSync(path).toString("base64")}\0`);
      });
  walk(cases ? join(tree, "samples") : tree);
  return hash.digest("hex");
}
