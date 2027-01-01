#!/usr/bin/env node

// Builds pstack-sp: upstream's Claude Code tree plus the overlay in fork/overlay. One run builds one tree for each
// harness in TARGETS: the repository root for Claude Code, and codex/ for Codex.
//
//   node fork/build.mjs --upstream <dir>           write the trees into the repository
//   node fork/build.mjs --upstream <dir> --check   exit 1 if the repository differs from the build
//
// <dir> is an unmodified copy of harness/pstack/claude-code at the commit in fork/upstream.json.
// fork/sync.sh fetches it. Every change is one named step below, and each step fails when upstream
// no longer has the text it attaches to, so a sync never applies the overlay to the wrong place.

import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const FORK = dirname(fileURLToPath(import.meta.url));
const ROOT = join(FORK, "..");
const args = process.argv.slice(2);
const upstreamDir = args[args.indexOf("--upstream") + 1];
const check = args.includes("--check");
if (!args.includes("--upstream") || !upstreamDir || !existsSync(join(upstreamDir, "skills"))) {
  console.error("usage: node fork/build.mjs --upstream <harness/pstack/claude-code checkout> [--check]");
  process.exit(2);
}

const config = JSON.parse(readFileSync(join(FORK, "fork.json"), "utf8"));
const pin = JSON.parse(readFileSync(join(FORK, "upstream.json"), "utf8"));
// Codex ignores disable-model-invocation, so the build writes Codex's own switch for those skills when this is true.
const hideOnCodex = config.codex?.hideSkills === true;
// `{{name}}` in an overlay file stands for fork/overlay/<name>.md, so shared text has one source.
const overlay = (name) =>
  readFileSync(join(FORK, "overlay", name), "utf8")
    .trimEnd()
    .replace(/\{\{([a-z-]+)\}\}/g, (_, part) => overlay(`${part}.md`));

// The build owns exactly what upstream ships. A new top-level entry upstream is a decision for a person.
const OWNED = new Set(["skills", "agents", "docs", "README.md", "LICENSE", "plugin.json", ".claude-plugin"]);
const MANIFESTS = ["plugin.json", ".claude-plugin/plugin.json"];
const CLAUDE_ADAPTER = "docs/harness/claude-code.md";
const CODEX_ADAPTER = "docs/harness/codex.md";
const WORKER_COPY = "docs/harness/worker-copy.sh";
const ADAPTER_LINE = "In Claude Code, read [the Claude Code adapter](../../docs/harness/claude-code.md) once per session before you follow this skill. It maps the Cursor names in pstack skills to Claude Code.";
const CLAUDE_ADAPTER_LINE = /^In Claude Code, read \[the Claude Code adapter\]\(\.\.\/\.\.\/docs\/harness\/claude-code\.md\) once per session before you follow this skill\..*$/m;
const INSTALL = [
  ["/plugin marketplace add cursor/plugins", `/plugin marketplace add ${config.repo}`],
  ["/plugin install pstack@cursor-plugins", `/plugin install pstack@${config.marketplace}`],
  ["claude plugin update pstack@cursor-plugins", `claude plugin update pstack@${config.marketplace}`],
  ["select `cursor-plugins`", `select \`${config.marketplace}\``],
];

const problems = [];
const fail = (message) => problems.push(message);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === ".git" || name === ".DS_Store" || name === "node_modules") return [];
    const path = join(dir, name);
    return lstatSync(path).isDirectory() ? walk(path) : [path];
  });
}
const load = (path) => ({ bytes: readFileSync(path), executable: (statSync(path).mode & 0o111) !== 0 });

const base = new Map(walk(upstreamDir).map((path) => [relative(upstreamDir, path).split("\\").join("/"), load(path)]));
const baseText = (path) => base.get(path).bytes.toString("utf8");
const upstreamPaths = [...base.keys()];
const upstreamVersion = JSON.parse(baseText(MANIFESTS[1])).version;
const version = `${upstreamVersion}-sp.${config.revision}`;

for (const top of new Set(upstreamPaths.map((path) => path.split("/")[0]))) {
  if (!OWNED.has(top)) fail(`upstream now ships ${top}, which this build does not know. Decide whether the fork takes it, then add it to OWNED`);
}

// 0. pstack sends you to skills that ship in another plugin of the same repository, and neither harness can
//    install that plugin.
const upstreamRepo = join(upstreamDir, ...pin.path.split("/").map(() => ".."));
const vendored = Object.keys(config.vendor);
for (const [skill, source] of Object.entries(config.vendor)) {
  const from = join(upstreamRepo, source);
  const path = `skills/${skill}/SKILL.md`;
  if (base.has(path)) {
    fail(`upstream pstack now ships ${path}. Stop copying it from ${source}: remove it from vendor in fork.json`);
    continue;
  }
  if (!existsSync(join(from, "SKILL.md"))) {
    fail(`${source}/SKILL.md is not in the upstream checkout, so ${skill} has nothing to copy`);
    continue;
  }
  for (const file of walk(from)) base.set(`skills/${skill}/${relative(from, file).split("\\").join("/")}`, load(file));
  // MIT asks that the copyright notice travel with the copy, so the source plugin's LICENSE goes with it.
  const license = join(upstreamRepo, source.split("/")[0], "LICENSE");
  if (!existsSync(license)) fail(`${source.split("/")[0]}/LICENSE is not in the upstream checkout, so ${skill} cannot carry its notice`);
  else base.set(`skills/${skill}/LICENSE`, load(license));
}

if ([...base.keys()].some((path) => path.startsWith("hooks/")) || /"hooks"\s*:/.test(baseText(MANIFESTS[1]))) {
  fail("upstream now ships a hook. pstack-sp promises none, so decide before you sync");
}
const skills = [...base.keys()].flatMap((path) => path.match(/^skills\/([^/]+)\/SKILL\.md$/)?.[1] ?? []).sort();
const isHidden = (skill) => /^disable-model-invocation:\s*true\s*$/m.test(baseText(`skills/${skill}/SKILL.md`));
const visible = skills.filter((skill) => !isHidden(skill));
const hidden = skills.filter(isHidden);
if (visible.join() !== [...config.visibleSkills].sort().join()) {
  fail(`skills the model can invoke on its own are [${visible}], expected [${config.visibleSkills}]. The overlay names the skills the model can invoke, so update the overlay or fork.json`);
}
for (const [path, phrase] of Object.entries(config.evidence)) {
  if (!base.has(path) || !baseText(path).includes(phrase)) fail(`${path} no longer says "${phrase}", which the overlay relies on`);
}

function openTree(target) {
  const files = new Map(base);
  const changes = new Map();
  const note = (path, what) => changes.set(path, [...(changes.get(path) ?? []), what]);
  const fail = (message) => problems.push(`${target.name}: ${message}`);
  const text = (path) => files.get(path).bytes.toString("utf8");
  const set = (path, value) => files.set(path, { executable: false, ...files.get(path), bytes: Buffer.from(value) });
  // Replaces the one place `anchor` matches, and fails loudly when upstream moved it.
  const edit = (path, anchor, replacement, what) => {
    if (!files.has(path)) return fail(`${path} is gone upstream, so "${what}" has nowhere to go`);
    const before = text(path);
    const count = before.split(anchor).length - 1;
    if (count !== 1) return fail(`${path}: expected one "${anchor}" for "${what}", found ${count}`);
    set(path, before.replace(anchor, () => replacement));
    note(path, what);
  };
  return { target, files, changes, note, fail, text, set, edit };
}

function claudeSteps({ files, note, fail, text, set, edit }) {
  // 1. A skill that names another bundled skill says how to run it. Upstream gives a path already when
  //    the line links to the skill's file, so those lines do not count.
  function namedBy(skill) {
    const others = skills.filter((name) => name !== skill).join("|");
    const mention = new RegExp(`\\*\\*(${others})\\*\\*|\`/?(${others})\``, "g");
    const named = new Set();
    for (const path of files.keys()) {
      if (!path.startsWith(`skills/${skill}/`) || !path.endsWith(".md")) continue;
      for (const line of text(path).split("\n")) {
        for (const match of line.matchAll(mention)) {
          const name = match[1] ?? match[2];
          if (!line.includes(`(../${name}/`)) named.add(name);
        }
      }
    }
    return [...named].sort();
  }
  for (const skill of skills) {
    const path = `skills/${skill}/SKILL.md`;
    const named = namedBy(skill);
    if (skill === "poteto-mode" || named.length === 0 || config.mapsOnly[skill]) continue;
    const body = text(path);
    const anchor = body.match(CLAUDE_ADAPTER_LINE)?.[0] ?? body.match(/^# .*$/m)?.[0];
    if (!anchor) {
      fail(`${path} names ${named.join(", ")} but has no heading to put the routing paragraph under`);
      continue;
    }
    edit(path, anchor, `${anchor}\n\n${overlay("routing-paragraph.md")}`, `routing paragraph (names ${named.join(", ")})`);
  }

  // 2. poteto-mode is the front door, and Claude Code re-attaches it after a compaction, so it carries the rule in full.
  edit("skills/poteto-mode/SKILL.md", "## Non-negotiables\n", `${overlay("poteto-mode-section.md")}\n\n## Non-negotiables\n`, 'section "Running a skill"');

  // 3. worker.md is how the operator's rules reach an agent that never saw poteto-mode.
  const firstBullet = text("skills/poteto-mode/worker.md").match(/^- If you start an agent, .*$/m)?.[0] ?? "- If you start an agent, ";
  edit("skills/poteto-mode/worker.md", firstBullet, `${firstBullet}\n${overlay("worker-bullet.md")}`, "two bullets on skills a kickoff names");

  // 4. The adapter holds the same rule for every other entry point.
  edit(CLAUDE_ADAPTER, "## Tools\n", `${overlay("adapter-section.md")}\n\n## Tools\n`, 'section "Running a pstack skill"');

  // 5. The fork installs from its own marketplace, and says whose work this is.
  const banner = overlay("readme-banner.md").replaceAll("{repo}", config.repo).replaceAll("{marketplace}", config.marketplace);
  edit("README.md", "# pstack\n", `# pstack\n\n${banner}\n`, "fork notice");
  let installs = 0;
  for (const path of files.keys()) {
    if (!path.endsWith(".md")) continue;
    let body = text(path);
    let count = 0;
    for (const [from, to] of INSTALL) {
      count += body.split(from).length - 1;
      body = body.split(from).join(to);
    }
    if (count === 0) continue;
    set(path, body);
    note(path, `install commands (${count})`);
    installs += count;
    if (/cursor-plugins/.test(body)) fail(`${path} still names the cursor-plugins marketplace after the install commands were rewritten`);
  }
  if (installs === 0) fail("no install command found to rewrite. Upstream reworded them");

  // 6. Skills and playbooks name Cursor built-ins that Claude Code calls something else or lacks. The adapter's
  //    Tools table is upstream's map from Cursor names to Claude Code, so the rows go there.
  const lastTool = "| `Grep`, `Glob` | `Bash` with `rg` when the session has no `Grep` or `Glob`. |";
  edit(CLAUDE_ADAPTER, `${lastTool}\n`, `${lastTool}\n${overlay("adapter-builtins.md")}\n`, "Tools rows for /loop, create-skill, /visualize, and image generation");
  edit("skills/ketchup/SKILL.md", "# Ketchup\n", `# Ketchup\n\n${ADAPTER_LINE}\n`, "the adapter line, so /visualize and image generation reach their rows");
}

function codexSteps({ files, note, fail, text, set, edit }) {
  for (const path of [...MANIFESTS, CLAUDE_ADAPTER]) {
    if (!files.delete(path)) fail(`${path} is gone upstream, so there is nothing to leave out`);
  }
  set(".codex-plugin/plugin.json", `${JSON.stringify({ ...JSON.parse(baseText(MANIFESTS[1])), skills: "./skills/" }, null, 2)}\n`);
  note(".codex-plugin/plugin.json", "upstream's manifest in the place Codex reads, with the skills folder");
  const upstreamAdapter = createHash("sha256").update(base.get(CLAUDE_ADAPTER)?.bytes ?? "").digest("hex");
  if (upstreamAdapter !== config.codex?.reviewedAdapter) {
    fail(`upstream's ${CLAUDE_ADAPTER} is not the one that fork/overlay/codex/adapter.md was last reviewed against. Carry over what applies to Codex, then set codex.reviewedAdapter in fork/fork.json to ${upstreamAdapter}`);
  }
  set(CODEX_ADAPTER, `${overlay("codex/adapter.md")}\n`);
  note(CODEX_ADAPTER, "the map from Cursor names to Codex, in place of the Claude Code adapter");
  set("README.md", `${overlay("codex/readme.md")}\n`);
  note("README.md", "replaced by a short one for Codex");
  files.set(WORKER_COPY, { bytes: Buffer.from(`${overlay("codex/worker-copy.sh")}\n`), executable: true });
  note(WORKER_COPY, "gives each worker its own copy of the repository, for the Codex adapter");

  // The worktree audit decides what is safe to delete, so it must look where Codex keeps its chats. Codex puts the
  // chats of every project in one folder, and the audit's search matches a worktree's full path.
  const audit = "skills/poteto-mode/scripts/worktree-audit.sh";
  edit(
    audit,
    `# Transcripts dir: ~/.cursor/projects/<slugified-repo-path>/agent-transcripts.
slug=$(printf '%s' "$main_wt" | sed 's#^/##; s#/#-#g')
transcripts="$HOME/.cursor/projects/$slug/agent-transcripts"
`,
    `# Codex keeps the chats of every project here.
transcripts="\${CODEX_HOME:-$HOME/.codex}/sessions"
`,
    "looks for chats where Codex keeps them",
  );

  const adapterLine = overlay("codex/adapter-line.md");
  const pointing = [...files.keys()].filter((path) => path.endsWith(".md") && CLAUDE_ADAPTER_LINE.test(text(path)));
  if (pointing.length === 0) fail("no skill has the adapter line to replace. Upstream reworded it");
  for (const path of pointing) {
    const line = text(path).match(CLAUDE_ADAPTER_LINE)[0];
    if (line !== ADAPTER_LINE) fail(`${path}: the adapter line is not the one this step replaces whole, so the Codex tree would lose its new text: ${line}`);
    edit(path, line, adapterLine, "the Codex adapter line");
  }
  edit("skills/ketchup/SKILL.md", "# Ketchup\n", `# Ketchup\n\n${adapterLine}\n`, "the Codex adapter line, so /visualize and image generation reach their rows");

  for (const skill of hideOnCodex ? hidden : []) {
    const path = `skills/${skill}/agents/openai.yaml`;
    if (files.has(path)) fail(`upstream now ships ${path}. Stop writing it, or merge the two`);
    set(path, "policy:\n  allow_implicit_invocation: false\n");
  }

  const install = `\`codex plugin marketplace add ${config.repo}\`, then \`codex plugin add pstack@${config.marketplace}\`, in a terminal`;
  const installNote = "how to install and start pstack in Codex";
  const modeNote = "starts each new task by name, because Codex has no Custom Modes";
  const start = "`$pstack:poteto-mode`";
  const setup = "docs/guide/01-setup.md";
  const help = "skills/poteto-help/SKILL.md";
  edit(
    setup,
    "In a Cursor chat, run:\n\n```text\n/add-plugin pstack\n```\n\nCursor confirms the plugin is installed.\n\nIn Claude Code, run `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. Claude Code prefixes plugin commands, so each command in this guide takes a `pstack:` prefix there, such as `/pstack:setup-pstack`, which writes its model rule to `~/.claude/rules/pstack-models.md`. The [Claude Code adapter](../harness/claude-code.md) covers the other differences.",
    `Run ${install}. Then start a new Codex session.\n\nType \`$pstack:<name>\` where this guide says \`/<name>\`, such as \`$pstack:setup-pstack\`. The [Codex adapter](../harness/codex.md) covers the other differences from Cursor.`,
    installNote,
  );
  edit(
    setup,
    "From here you can type normal follow-ups. To keep `/poteto-mode` on for the whole chat, pick it from the `/` menu with Option+Enter (Mac) or Alt+Enter (Windows) instead of Enter. That makes it a [Custom Mode](https://cursor.com/docs/skills#using-a-skill-as-a-custom-mode), which stays in context on every turn until you exit it. Custom Modes are available in the Agents Window and the CLI. Plain Enter attaches the skill to one message, and it fades as the chat moves on.",
    `From here you can type normal follow-ups. Start each new task with ${start}.`,
    modeNote,
  );
  edit(
    "docs/guide/02-poteto-mode.md",
    "Short works because the playbook holds the structure, and a Custom Mode keeps `/poteto-mode` in context on every turn. [Set up pstack](./01-setup.md#run-your-first-task) shows how to start one.",
    `Short works because the playbook holds the structure. Start each new task with ${start}.`,
    modeNote,
  );
  edit(help, "mention once that a Custom Mode keeps it on.", `mention once that each new task starts with ${start}.`, modeNote);
  edit(help, "https://github.com/cursor/plugins/blob/main/pstack/", `https://github.com/${config.repo}/blob/main/${CODEX.out}/`, "links to this tree's public copy, which has the adapter and the copied skills");
  edit(help, "1. Install with `/add-plugin pstack` in chat, or from Customize in the sidebar.", `1. Run ${install}. Then start a new session.`, installNote);
  edit(
    help,
    "it also installs in Claude Code with `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. There, each command takes a `pstack:` prefix, such as `/pstack:poteto-mode`. The [Claude Code adapter](../../docs/harness/claude-code.md) maps",
    `this copy is built for Codex. In Codex, the user types \`$pstack:<name>\` for each \`/<name>\` here, such as ${start}. The [Codex adapter](../../docs/harness/codex.md) maps`,
    installNote,
  );
  edit(help, "and Custom Modes and `/loop` are Cursor features", "and `/loop` is a Cursor feature", modeNote);
  edit(
    help,
    [
      "Whether `/poteto-mode` stays on depends on how the user starts it:",
      "",
      "- Enter on `/poteto-mode` attaches the skill to one message. It fades as the chat moves on.",
      "- Option+Enter on Mac or Alt+Enter on Windows, or Use as Mode from the skill entry, makes it a Custom Mode. It stays in context every turn until the user exits the mode, and it stays out of casual turns.",
      "- Cursor's docs list Custom Modes in the Agents Window and the CLI. Elsewhere, start each new task with `/poteto-mode`.",
      "",
      "Link [Cursor's skills docs](https://cursor.com/docs/skills) when this comes up. Mid-chat,",
    ].join("\n"),
    `Codex has no setting that keeps \`/poteto-mode\` on. The user starts each new task with ${start}. Mid-chat,`,
    modeNote,
  );
  edit(help, "If the slash menu shows `/orchestrate`, another plugin provides it.", "If the user sees one, another plugin provides it.", "drops Cursor's slash menu");
  edit(help, " Cursor's Plan Mode works alongside it.", "", "drops Cursor's Plan Mode");
  edit(help, "| It was started with Enter. Start it as a Custom Mode, or start each task with `/poteto-mode`. |", `| Start each new task with ${start}. |`, modeNote);
}

// 7. Both harnesses keep users on a version until the string changes, so the fork's revision is part of it.
function setVersion({ target, text, set, note, fail }) {
  for (const path of target.manifests) {
    const url = `https://github.com/${config.repo}`;
    const body = text(path)
      .replace(/("version":\s*")[^"]*(")/, `$1${version}$2`)
      .replace(/("homepage":\s*")[^"]*(")/, `$1${url}$2`)
      .replace(/("repository":\s*")[^"]*(")/, `$1${url}$2`);
    const parsed = JSON.parse(body);
    if (parsed.version !== version || parsed.homepage !== url || parsed.repository !== url) fail(`${path} lacks a version, homepage, or repository field to rewrite`);
    set(path, body);
    note(path, `version ${version}, homepage, repository`);
  }
}

// 8. Where upstream says a copied skill ships in another plugin, the fork names it as a pstack skill, so the
//    rule in "Running a skill" reaches it and the agent stops reporting it as not installed.
const COPIED = [
  ["skills/poteto-mode/SKILL.md", "- Before commit → `/deslop` from the `cursor-team-kit` plugin.", "- Before commit → **deslop**."],
  ["skills/poteto-mode/SKILL.md", "- Shipping UI / IDE / CLI → `control-ui` or `control-cli` from `cursor-team-kit`.", "- Shipping UI / IDE / CLI → **control-ui** or **control-cli**."],
  ["skills/poteto-mode/playbooks/opening-a-pr.md", "Run `/deslop` from `cursor-team-kit` over the diff before commit.", "Run **deslop** over the diff before commit."],
  ["skills/poteto-mode/playbooks/autopilot-full.md", "(the `deslop` skill from the `cursor-team-kit` plugin (`/deslop`))", "(the **deslop** skill)"],
  ["skills/poteto-mode/playbooks/autopilot-full.md", "(such as `control-ui` or `control-cli` from `cursor-team-kit`)", "(such as **control-ui** or **control-cli**)"],
  ["skills/poteto-mode/playbooks/shipping.md", "(such as `control-ui` or `control-cli` from `cursor-team-kit`)", "(such as **control-ui** or **control-cli**)"],
  [
    "skills/poteto-help/SKILL.md",
    "| Strip comments before review,",
    [
      "| Drive a CLI or TUI to reproduce a bug or prove a change works | [`/control-cli`](../control-cli/SKILL.md) |",
      "| Drive a web, IDE, or Electron UI to reproduce a bug or prove a change works | [`/control-ui`](../control-ui/SKILL.md) |",
      "| Strip AI slop out of the branch's code before commit | [`/deslop`](../deslop/SKILL.md) |",
      "| Strip comments before review,",
    ].join("\n"),
  ],
  ["skills/poteto-help/SKILL.md", "- `/deslop`, `control-cli`, and `control-ui` ship in the `cursor-team-kit` plugin.\n", ""],
  [
    "skills/poteto-help/SKILL.md",
    "Installing changes nothing until the user invokes a skill. Only `/setup-pstack` loads from the user's words.",
    "Installing changes nothing until a skill runs. Only `/setup-pstack`, `/deslop`, `/control-cli`, and `/control-ui` load from the user's words.",
    "names the skills the model can start on its own, under Get set up",
  ],
  [
    "skills/poteto-help/SKILL.md",
    "| A skill didn't load on its own | Only `/setup-pstack` loads from the user's words.",
    "| A skill didn't load on its own | Only `/setup-pstack`, `/deslop`, `/control-cli`, and `/control-ui` load from the user's words.",
    "names the skills the model can start on its own, under Fix a run that went wrong",
  ],
  [
    "docs/guide/05-build-and-clean.md",
    "`/deslop` ships in the `cursor-team-kit` plugin, not in pstack. If you don't have it, ask for the same outcome in plain words: remove narrating comments, unsupported guards, dead compatibility paths, and unrelated edits.",
    "[`/deslop`](../../skills/deslop/SKILL.md) comes from Cursor's `cursor-team-kit` plugin. {harness} cannot install that plugin, so pstack-sp ships a copy.",
  ],
];
const CLAUDE_COPIED = [
  [
    "README.md",
    "| [`/no-comments`]",
    [
      "| [`/control-cli`](./skills/control-cli/SKILL.md) | you need to reproduce a bug in a cli or tui, or prove a change works there. drives it from a local harness with scripted input and keeps the transcripts as evidence. copied from `cursor-team-kit`. |",
      "| [`/control-ui`](./skills/control-ui/SKILL.md) | you need to reproduce a bug in a web, ide, or electron ui, or prove a change works there. drives it from a local browser harness and keeps screenshots and logs as evidence. copied from `cursor-team-kit`. |",
      "| [`/deslop`](./skills/deslop/SKILL.md) | you're about to commit. strips AI slop from the branch's code: extra comments, unneeded defensive checks, `any` casts, deep nesting. copied from `cursor-team-kit`. |",
      "| [`/no-comments`]",
    ].join("\n"),
  ],
  [
    "README.md",
    "- `/deslop` and the `deslop` skill ship in the `cursor-team-kit` plugin.\n- `control-cli` (for CLIs and TUIs) and `control-ui` (for browser, Electron, web) ship in `cursor-team-kit` too.\n",
    "",
  ],
  ["README.md", "\ninstall `cursor-team-kit` alongside pstack if you want the full set.\n", "", "drops the advice to install `cursor-team-kit`"],
];
const CODEX_COPIED = hideOnCodex
  ? []
  : [
      [
        "skills/poteto-help/SKILL.md",
        "until a skill runs. Only `/setup-pstack`, `/deslop`, `/control-cli`, and `/control-ui` load from the user's words.",
        "until a skill runs. Every pstack skill can load from the user's words.",
        "says that every skill can start on its own, under Get set up",
      ],
      [
        "skills/poteto-help/SKILL.md",
        "Only `/setup-pstack`, `/deslop`, `/control-cli`, and `/control-ui` load from the user's words. The others load when the user types them or when `/poteto-mode` runs them, and it doesn't run every skill.",
        "Every pstack skill can load from the user's words, but the model decides. Type the skill's name to be sure.",
        "says that every skill can start on its own, under Fix a run that went wrong",
      ],
    ];
function nameCopied({ target, edit }) {
  for (const [path, from, to, what] of [...COPIED, ...target.copied]) {
    const named = vendored.filter((skill) => from.includes(skill) || to.includes(skill));
    edit(path, from, to.replaceAll("{harness}", target.name), what ?? `names ${named.join(", ")} as ${named.length > 1 ? "bundled skills" : "a bundled skill"}`);
  }
}

// Every relative link in a file the overlay touched must resolve, and so must the anchor the routing paragraph uses.
const LINK = /\]\(([^)\s]+)\)/g;
// The fork's own documents sit beside the plugin tree in this repository.
const FORK_DOC = /^(FORK\.md|fork(\/.+)?|benchmarks(\/.+)?)$/;
// Codex installs codex/ alone, so its links stay in the tree.
function checkLinks({ target, files, changes, text, fail }, built) {
  const reachable = target.out === "" ? built : files;
  function read(path) {
    if (reachable.has(path)) return reachable.get(path).bytes.toString("utf8");
    if ([...reachable.keys()].some((key) => key.startsWith(`${path}/`))) return "";
    const file = join(ROOT, path);
    if (target.out !== "" || !FORK_DOC.test(path) || !existsSync(file)) return null;
    return statSync(file).isFile() ? readFileSync(file, "utf8") : "";
  }
  const anchors = (markdown) =>
    new Set(
      markdown
        .split("\n")
        .flatMap((line) => line.match(/^#{1,6}\s+(.*?)\s*$/)?.[1] ?? [])
        .map((heading) => heading.replace(/[`*]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-")),
    );
  for (const path of changes.keys()) {
    if (!path.endsWith(".md")) continue;
    for (const [, href] of text(path).matchAll(LINK)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      const [file, anchor] = href.split("#");
      const resolved = file ? posix.normalize(posix.join(posix.dirname(path), file)).replace(/\/$/, "") : path;
      const found = read(resolved);
      if (found === null) fail(`${path} links to ${href}, which ${target.name} does not get`);
      else if (anchor && resolved.endsWith(".md") && !anchors(found).has(anchor)) fail(`${path} links to ${href}, but ${resolved} has no such heading`);
    }
  }
}

function checkWording({ target, files, text, fail }) {
  for (const path of files.keys()) {
    if (path in target.foreignAllowed) continue;
    for (const [index, line] of text(path).split("\n").entries()) {
      if (target.foreign.test(line)) fail(`${path}:${index + 1} is written for another harness: ${line.trim().slice(0, 160)}`);
    }
  }
}

const CLAUDE = {
  name: "Claude Code",
  out: "",
  owned: [...OWNED],
  changeList: "fork/CHANGES.md",
  manifests: MANIFESTS,
  steps: claudeSteps,
  copied: CLAUDE_COPIED,
  facts: [
    `- ${skills.length} skills. ${hidden.length} still load only from a slash command. The model can invoke on its own: ${visible.join(", ")}, as in Cursor.`,
    "- No hook, in upstream or here.",
    ...Object.entries(config.mapsOnly).map(([skill, why]) => `- \`${skill}\` names skills but gets no routing paragraph. ${why}`),
  ],
};
const CODEX = {
  name: "Codex",
  out: "codex",
  owned: ["codex", ".agents/plugins"],
  // Where Codex looks for a marketplace first. It sends Codex to codex/, not to the root tree.
  beside: {
    ".agents/plugins/marketplace.json": {
      name: config.marketplace,
      plugins: [
        {
          name: "pstack",
          source: { source: "local", path: "./codex" },
          policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
          category: "Productivity",
        },
      ],
    },
  },
  changeList: "fork/CHANGES-codex.md",
  manifests: [".codex-plugin/plugin.json"],
  steps: codexSteps,
  copied: CODEX_COPIED,
  facts: [
    `- Left out: ${[...MANIFESTS, CLAUDE_ADAPTER].map((path) => `\`${path}\``).join(", ")}.`,
    hideOnCodex
      ? `- ${skills.length} skills. ${hidden.length} load only when the user types \`$pstack:<name>\` or a step names them. Each has an added \`agents/openai.yaml\` that says so, because Codex ignores \`disable-model-invocation\`. The model can invoke on its own: ${visible.join(", ")}, as in Cursor.`
      : `- ${skills.length} skills. The model can invoke every one on its own, because Codex ignores \`disable-model-invocation\`.`,
    "- No hook, in upstream or here.",
  ],
  foreign: /claude[ -]code|\.claude\/|\/plugin |\/pstack:|custom modes?\b/i,
  foreignAllowed: { "README.md": "It lists what differs from Claude Code." },
};
const hasCodex = existsSync(join(FORK, "overlay", "codex"));
if (hasCodex && typeof config.codex?.hideSkills !== "boolean") {
  fail("fork/overlay/codex exists, but fork/fork.json has no codex.hideSkills set to true or false. Put it back, or remove all of Codex");
}
if (!hasCodex) {
  const left = [...(config.codex ? ["codex in fork/fork.json"] : []), ...[...CODEX.owned, CODEX.changeList].filter((path) => existsSync(join(ROOT, path)))];
  if (left.length > 0) fail(`fork/overlay/codex is gone, but these remain: ${left.join(", ")}. Put it back, or remove all of Codex`);
}
const TARGETS = hasCodex ? [CLAUDE, CODEX] : [CLAUDE];

function build(target) {
  const tree = openTree(target);
  const { files, changes } = tree;
  for (const [skill, source] of Object.entries(config.vendor)) tree.note(`skills/${skill}/SKILL.md`, `copied from \`${source}\``);
  target.steps(tree);
  setVersion(tree);
  nameCopied(tree);
  if (target.foreign) checkWording(tree);

  const kept = upstreamPaths.filter((path) => files.has(path));
  const changed = kept.filter((path) => changes.has(path)).length;
  const rows = [...changes].sort(([a], [b]) => a.localeCompare(b)).map(([path, what]) => `| \`${path}\` | ${what.join("; ")} |`);
  const output = new Map([...files].map(([path, file]) => [posix.join(target.out, path), file]));
  output.set(target.changeList, {
    executable: false,
    bytes: Buffer.from(
      [
        "# Differences from upstream",
        "",
        "Generated by `fork/build.mjs`. Do not edit. `fork/sync.sh --check` fails when this file or the tree is out of date.",
        "",
        `- Upstream: ${pin.repo} at \`${pin.commit}\` (${pin.committed}), path \`${pin.path}\`, pstack ${upstreamVersion}.`,
        `- This build: pstack ${version}.`,
        `- ${upstreamPaths.length} files in upstream's tree. ${kept.length - changed} are byte-identical here. ${changed} differ.`,
        ...Object.entries(config.vendor).map(
          ([skill, source]) => `- \`skills/${skill}\` is copied from \`${source}\` at the same commit. pstack sends you to it, but it ships in a plugin ${target.name} cannot install.`,
        ),
        ...target.facts,
        "",
        "| File | What the overlay does |",
        "| --- | --- |",
        ...rows,
        "",
      ].join("\n"),
    ),
  });
  for (const [path, json] of Object.entries(target.beside ?? {})) {
    output.set(path, { executable: false, bytes: Buffer.from(`${JSON.stringify(json, null, 2)}\n`) });
  }
  return { target, tree, output, changed };
}

const builds = TARGETS.map(build);
const built = new Map(builds.flatMap(({ output }) => [...output]));
for (const { tree } of builds) checkLinks(tree, built);
for (const problem of problems) console.log(`FAIL ${problem}`);
if (problems.length > 0) process.exit(1);

for (const { target, output, changed } of builds) {
  if (check) {
    const onDisk = new Map();
    for (const top of [...target.owned, target.changeList]) {
      const path = join(ROOT, top);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) continue;
      for (const file of stat.isDirectory() ? walk(path) : [path]) {
        onDisk.set(relative(ROOT, file).split("\\").join("/"), lstatSync(file).isSymbolicLink() ? null : load(file));
      }
    }
    onDisk.delete(".claude-plugin/marketplace.json");
    const drifted = [...new Set([...output.keys(), ...onDisk.keys()])].sort().filter((path) => {
      const [want, have] = [output.get(path), onDisk.get(path)];
      return !want || !have || !want.bytes.equals(have.bytes) || want.executable !== have.executable;
    });
    for (const path of drifted.slice(0, 20)) console.log(path);
    if (drifted.length > 0) {
      console.log(`${drifted.length} files for ${target.name} differ from upstream ${pin.commit.slice(0, 7)} plus the overlay. Run fork/sync.sh and commit the result.`);
      process.exitCode = 1;
      continue;
    }
    console.log(`up to date for ${target.name}: upstream ${pin.commit.slice(0, 7)} plus the overlay, ${changed} of ${upstreamPaths.length} files differ from upstream, plus the copied skills: ${vendored.join(", ")}.`);
  } else {
    for (const top of target.owned) {
      if (top === ".claude-plugin") rmSync(join(ROOT, MANIFESTS[1]), { force: true });
      else rmSync(join(ROOT, top), { recursive: true, force: true });
    }
    for (const [path, { bytes, executable }] of output) {
      mkdirSync(dirname(join(ROOT, path)), { recursive: true });
      writeFileSync(join(ROOT, path), bytes);
      chmodSync(join(ROOT, path), executable ? 0o755 : 0o644);
    }
    console.log(`pstack ${version} for ${target.name}: ${upstreamPaths.length} upstream files, ${changed} changed, copied ${vendored.join(", ")}.`);
  }
}
