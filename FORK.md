# pstack-sp

pstack-sp is [pstack](https://github.com/cursor/plugins/tree/main/pstack) for Claude Code with one change. When a step names a skill, the agent reads that skill's file before it acts. It also ships three skills that pstack sends you to but does not bundle, see [Skills pstack names but does not ship](#skills-pstack-names-but-does-not-ship). The method comes from [superpowers](https://github.com/obra/superpowers). The hook does not. Codex gets its own copy without that change, see [Codex](#codex).

pstack is Lauren Tan's work. This fork is unofficial.

## What the fork promises

1. **It is upstream's tree.** The plugin is the tree that `/plugin install pstack@cursor-plugins` installs, at the commit in [`fork/upstream.json`](./fork/upstream.json). About one file in twenty differs. The fork adds `skills/deslop`, `skills/control-cli`, and `skills/control-ui`, copied from the same commit. [`fork/CHANGES.md`](./fork/CHANGES.md) lists each difference, with the current counts.
2. **No hook.** Nothing runs at session start, and nothing routes a task into pstack for you.
3. **You start pstack's workflow.** `poteto-mode` and every other upstream pstack skill except `setup-pstack` still load only when you type them, as upstream. The fork changes no upstream frontmatter. The three copied skills keep Cursor's frontmatter, which has no `disable-model-invocation`, so the model can start them on its own, as it can in Cursor.
4. **Every difference is checked.** The fork is a build: upstream plus the text in [`fork/overlay`](./fork/overlay). `fork/sync.sh --check` fails when the repository is anything else. CI runs it on every push.

## The problem

pstack marks every skill but `setup-pstack` `disable-model-invocation: true`. That is what keeps you in control. In Claude Code it also means the agent sees no description for those skills, and the `Skill` tool refuses them.

So when `/pstack:poteto-mode` reaches a step such as "across a function boundary → **architect**", running the skill is a plain `Read` of `skills/architect/SKILL.md`. Nothing prompts that read. Upstream covers it with one row of a table in the [adapter](./docs/harness/claude-code.md), behind a link the agent is asked to follow once per session. An agent that skips the read does the step from the skill's name. The unslop skill is a list of numbered rules. Its name carries none of them.

## What superpowers does, and what this fork takes

Superpowers gets skills called with more than its hook. The hook only puts the rules in context. The rules do the work.

| Superpowers technique | Taken? | Where it lives here |
| --- | --- | --- |
| A session-start hook injects the bootstrap skill | No | Your own `/pstack:poteto-mode` is the bootstrap moment. Claude Code keeps that skill's text in context and re-attaches it after a compaction, so the rules sit there. |
| A rule that leaves no choice | Yes | In bold, first: "you MUST read that skill's `SKILL.md` in full before you act on the step. You do not have a choice." Then four named non-exceptions. It is keyed to the step, so the agent reads a skill when its step comes and not every skill up front. |
| The reason for the rule | Yes | pstack's own skills, except the setup skill, only load from a slash command, the list hides them, the `Skill` tool refuses them, so the read is the only way in. |
| A table of excuses and what is true | Yes | Nine rows, in `poteto-mode` and in the adapter. |
| Commitment: announce the skill, one todo per item | Yes | The agent writes `Running <name>` and the path before it acts. One todo item per skill the playbook sends it to. The reply names each skill it ran, and any step it did without its skill. The last two extend rules `poteto-mode` already has for playbook steps and for principles. |
| "Use when" descriptions that never summarize the skill | No | The agent never sees the description of a skill that loads only from a slash command, so there is nothing to tune. The same hazard exists in the principles index, and one row of the table covers it. |
| "If there is a 1% chance a skill applies, invoke it" | Adapted | Superpowers needs it because its agent must judge which listed skill is relevant. Here you and the step have already chosen the skill. One judgment remains, whether a trigger fired, so the lever goes there: "If you are unsure whether a trigger fired, it fired." It adds no skill and sends the agent looking for none. |
| Loud markup and capitals | Partly | One bold rule with one `MUST`, in `poteto-mode`, the adapter, the routing paragraph, and `worker.md`. No tags, and no line of capitals. Revision 1, commit `c4d4bf1`, had none of this. It got most of the same gain over upstream, and the runs so far do not show which wording does better, see [Which part of the fork does the work](./benchmarks/README.md#which-part-of-the-fork-does-the-work). |

Two things in the overlay are Lauren's own words, generalized. `teach` already says "Those are real skill invocations". `poteto-agent` already says that substituting another agent "skips that read and drifts". She had patched this failure in two places. The fork applies the same patch everywhere a skill is named.

## Skills pstack names but does not ship

Upstream's Claude Code tree sends the agent to three skills that pstack does not bundle.

- `deslop`, before every commit, in `poteto-mode` and in the Opening a PR and Autopilot playbooks. Runs that reach a commit report that they skipped the step.
- `control-cli` and `control-ui`, to run a change the way a user would in a CLI or a UI. `poteto-mode` sends the agent to them when it ships UI, IDE, or CLI work. The Shipping and Autopilot playbooks send their verifiers to them.

All three ship in Cursor's `cursor-team-kit` plugin. That plugin has no Claude Code manifest, so Claude Code cannot install it.

The fork copies each skill from `cursor-team-kit/skills` at the commit in [`fork/upstream.json`](./fork/upstream.json), so a sync moves them with pstack. `vendor` in [`fork/fork.json`](./fork/fork.json) lists what is copied and from where. The build copies each as Cursor wrote it. Cursor's copies have no `disable-model-invocation`, so the model can start them on its own, in Claude Code as in Cursor. Revision 6 added the flag, and an agent that met the `Skill` tool's refusal skipped **deslop** instead of reading the file. Revision 7 removed it. It rewrites upstream's references, such as "`/deslop` from the `cursor-team-kit` plugin" and "`control-ui` or `control-cli` from `cursor-team-kit`", to the bold names "**deslop**", "**control-ui**", and "**control-cli**", so the rule in "Running a skill" applies. The README and `poteto-help` list the three skills with the others and no longer call them missing. The build stops if upstream pstack starts shipping a skill of the same name, or if a source disappears.

## Where the text goes

The fork edits upstream only at the places where upstream already differs between Cursor and Claude Code, plus the front door.

- **`skills/poteto-mode/SKILL.md`** gets the section "Running a skill", above "Non-negotiables". It holds the rule, the non-exceptions, the doubt rule, the reason, the table, and the todo, delegation and reply rules. It sits near the top because Claude Code keeps the first 5,000 tokens of a skill after a compaction.
- **`docs/harness/claude-code.md`** gets the same rule, non-exceptions and table as "Running a pstack skill", for sessions that start from another skill.
- **The adapter's Tools table** gets four rows, for Cursor built-ins that the playbooks and skills name: the `/loop` command, the `create-skill` skill, `/visualize`, and the image-generation tool. Each row says what to use in Claude Code. The playbooks keep Cursor's names, because `poteto-mode` and each skill that names one of these built-ins send the agent to the adapter. `ketchup` lacked that line, so it gets upstream's adapter line.
- **Every other skill that sends you to a skill** gets one paragraph under its heading. It states the rule in three sentences and points at the adapter section. [`fork/CHANGES.md`](./fork/CHANGES.md) lists them. One of them, `blast-radius`, sends you to skills upstream without saying how to run them in Claude Code. `poteto-help` gets none, because it names skills to describe them and must not start work.
- **`skills/poteto-mode/worker.md`** gets two bullets. A `poteto-agent` reads `poteto-mode` in full, so it has the whole section. Every other agent a run starts sees only its kickoff and `worker.md`. The first bullet makes it read a skill its kickoff names. The second makes it list the skill files it read, so the parent can check. `poteto-mode` in turn tells the parent to put the skill's path in the kickoff.
- **Install commands** in the README, guide page 1, and `poteto-help` name this marketplace. The manifest version is upstream's with `-sp.N` appended, because Claude Code keeps you on a version until the string changes.

The source of each piece is a file in [`fork/overlay`](./fork/overlay). Edit it there, raise `revision` in [`fork/fork.json`](./fork/fork.json), and run `fork/sync.sh`.

## What is measured, and what is not

The [benchmarks](./benchmarks/README.md) compare upstream, this fork, and the two most-starred pstack ports for Claude Code, [backnotprop/pstack](https://github.com/backnotprop/pstack) and [michael-denyer/pstack-claude](https://github.com/michael-denyer/pstack-claude). On the read-only cases, on Opus 5.5 at medium effort, the agent loaded 96% of the skills the steps called for with this fork, 49% with upstream, 29% with pstack-claude, and 24% with backnotprop, scored on the checks every variant can pass. It cost about 40% more per session than upstream, because the agent reads the files. Each Claude Code result in [`benchmarks/results`](./benchmarks/results) has the report, the data per run, and what the agent said in every run that skipped a skill. Each Codex result has only the data per session, see [Codex](#codex).

The maintainer of this fork has watched upstream `poteto-mode` skip skills in real sessions. That is the reason the fork exists. It is an observation, not a number.

The table's rows have two sources. Four are adapted from superpowers' own red-flags table, which its authors tuned against real sessions: knowing the word, the small task, having read it earlier, and doing it at the end. Five come from how pstack loads skills in Claude Code: the playbook file, the principles index, the refusing `Skill` tool, the context window, and the subagent. Superpowers' rule for this is strict: write the table from excuses you watched an agent make. The harness collects them.

## The test harness

`fork/eval.sh` runs the same prompts against upstream and against this fork with `claude plugin eval`, then prints one table. `--forks` adds the third-party forks pinned in [`fork/suite/forks.json`](./fork/suite/forks.json), and `fork/publish.mjs` copies a run into `benchmarks/results` with local paths removed. It follows upstream's [eval playbook](./skills/poteto-mode/playbooks/eval.md): an organic prompt, nothing in reach of the run that says what is measured, and chain-following read from the files the agent opened, never from what it says.

```bash
fork/eval.sh --pilot                 # 4 sessions: one run of each read-only case, upstream alone
fork/eval.sh                         # 24 sessions: three runs of each, upstream and this fork
fork/eval.sh --overlay c4d4bf1      # 36 sessions: adds revision 1's wording, built on today's upstream
fork/eval.sh --tier write            # 6 sessions: the code-change case
```

Every session is a real Claude Code session on your account. Add `--model <name>` to pin the model you saw the skips on, and `--effort <level>` to pin its effort. Any other option goes to `claude plugin eval`.

**Run the pilot first.** It answers whether the harness reproduces what you saw. If upstream reads every skill in the pilot, the cases are too easy, and a comparison would show nothing. Make the cases harder before you spend the larger run.

Each run starts in a small sample project, [`fork/suite/project`](./fork/suite/project), a service with one planted bug. The cases are in [`fork/suite/cases`](./fork/suite/cases).

| Case | Tier | Prompt, in short | Reads the steps call for |
| --- | --- | --- | --- |
| `explain-retry` | read | how does retry work, is the backoff right | the adapter, the investigation playbook, `unslop` |
| `why-five-attempts` | read | why five attempts | the investigation playbook, `why`, `unslop` |
| `review-retry` | read | this file is hard to follow | the investigation or refactoring playbook (either counts: the prompt fits both), the `minimize-reader-load` leaf, `unslop` |
| `teach-retry` | read | `/pstack:teach` on retries | the adapter, `how`, `why`, `unslop` |
| `fix-refund` | write | a refund hangs, fix it | the bug-fix playbook, `tdd`, the `fix-root-causes` and `prove-it-works` leaves, `technical-writing`, `unslop` |

The report has four parts.

- **Reads the steps call for.** One row per case and skill, one column per variant, each cell runs that read it out of runs that finished. This is the result.
- **Restraint.** The strong wording could make the agent read skills no step sent it to. Each case caps the number of skill files read, and `explain-retry` requires that `architect` stays unread, because its playbook says so.
- **Cost.** Mean turns and dollars per run, so you see what the extra reads cost.
- **Every pstack file read**, and what each subagent kickoff named, taken from the transcripts.

It also writes `misses.md`: what the agent said in every run that skipped a read. Those sentences replace the guessed rows of the table.

What the harness does not show yet:

- **Long sessions.** A run is one prompt. Skips after a compaction, or late in a long task, are out of reach.
- **Subagents, with confidence.** The write case lets the agent delegate, and the report counts kickoffs that name `worker.md` and a skill file. In the pilot, subagent tool calls did reach the transcript. How reliably is not known.
- **The write case, with confidence.** It needs Claude Code's shell sandbox: built in on macOS, `bubblewrap` and `socat` on Linux. It has run three times per variant on macOS, which is a direction, not a measurement.
- **More than one setup.** Every Claude Code session so far ran on one machine, on Opus 5.5 at medium effort.
- **Reads the shell hides.** With `Bash`, the agent often reads a skill with `cat`. The report counts a file when a command's output holds two of its long lines. A command that prints only a file's later lines is missed.

## Codex

Codex installs a second tree, [`codex/`](./codex). `fork/build.mjs` builds both trees from the same upstream commit in one run, and `fork/sync.sh --check` checks both. [`fork/CHANGES-codex.md`](./fork/CHANGES-codex.md) lists how the Codex tree differs from upstream.

**Why two trees.** The text that helps in Claude Code is false in Codex. Codex has no `Skill` tool to refuse a skill, and it has no `Read` tool. One neutral text for both would change every Claude Code skill file that has the overlay, so the Claude Code benchmark would no longer describe what ships. With two trees, a Codex change leaves the Claude Code skills as they are.

**How each harness finds its tree.** Codex reads [`.agents/plugins/marketplace.json`](./.agents/plugins/marketplace.json) before `.claude-plugin/marketplace.json`, and that file points at `codex/`. Claude Code reads only its own manifest, which points at the root.

**What the Codex tree changes.**

- [`docs/harness/codex.md`](./codex/docs/harness/codex.md) takes the place of the Claude Code adapter, and each skill that pointed to the old one points to it. It maps Cursor's subagent fields, models, model rule, folders, and transcripts to Codex.
- It has no "Running a skill" section, no routing paragraph, and no table of excuses. On Codex, the skills load without them, also when Codex does not list the skill. [The benchmark](./benchmarks/README.md#skills-that-codex-does-not-list) has the numbers.
- Every skill that has `disable-model-invocation: true` gets `agents/openai.yaml` with `allow_implicit_invocation: false`. Codex ignores the first setting and obeys the second. The skill then loads when you type it or when a step names it. `codex.hideSkills` in [`fork/fork.json`](./fork/fork.json) turns this off.
- It bundles `deslop`, `control-cli`, and `control-ui`, as the Claude Code tree does.

The build fails when a sentence written for Claude Code is left in the Codex tree. The overlay text for Codex is in [`fork/overlay/codex`](./fork/overlay/codex).

[`fork/codex-eval.mjs`](./fork/codex-eval.mjs) runs the cases of the test harness in Codex. Every session spends usage on your Codex account, and credits when the plan's usage is used up, so it needs `--max-credits`.

```bash
node fork/codex-eval.mjs --variant upstream=<upstream checkout>/harness/pstack/claude-code --variant sp=codex \
  --cases explain-retry,fix-refund --runs 3 --effort medium -j 4 --max-credits 100 --out <dir>
```

## Keeping up with upstream

```bash
fork/sync.sh main       # move the pin to upstream's newest commit and rebuild
git diff                # upstream's changes, with the overlay re-applied
```

Each overlay step attaches to one piece of upstream text. If upstream moves or rewords that text, the step fails by name and the pin stays where it was. The build also stops when upstream ships a hook, makes a skill invocable by the model, adds a top-level folder, rewrites a sentence the overlay cites, or changes its Claude Code adapter. Each of those is a decision for you. After an adapter change, carry what applies over to [`fork/overlay/codex/adapter.md`](./fork/overlay/codex/adapter.md), then set `codex.reviewedAdapter` in [`fork/fork.json`](./fork/fork.json) to the hash that the build prints.

## Install

```text
/plugin marketplace add mathiasringhof/pstack-sp
/plugin install pstack@pstack-sp
```

In Codex:

```sh
codex plugin marketplace add mathiasringhof/pstack-sp
codex plugin add pstack@pstack-sp
```

The plugin keeps the name `pstack`, so every command upstream documents works as written: `/pstack:poteto-mode`, `/pstack:setup-pstack`. Uninstall `pstack@cursor-plugins` first, because both use that name.

## Credits and license

pstack is © 2026 Lauren Tan, MIT. See [LICENSE](./LICENSE). The table of excuses and the commitment rules are adapted from superpowers by Jesse Vincent, MIT. No superpowers text is copied. The fork's additions are MIT. `skills/deslop`, `skills/control-cli`, and `skills/control-ui` are © 2026 Cursor, MIT, copied from `cursor-team-kit`. Each copy carries Cursor's license file, for example [skills/deslop/LICENSE](./skills/deslop/LICENSE).
