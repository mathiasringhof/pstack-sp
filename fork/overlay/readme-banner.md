> **This is pstack-sp, an unofficial fork of [pstack](https://github.com/cursor/plugins/tree/main/pstack) for Claude Code and Codex.** pstack is Lauren Tan's work. Her README starts at [pstack, by Lauren Tan](#pstack-by-lauren-tan), below this section.

## Why this fork

pstack's skills send the agent to other skills: "apply **unslop** to the reply", "run **why**". pstack is written for Cursor. In Claude Code, pstack hides most of its skills from the agent, so the agent has to open the skill's file itself. Often it doesn't. It does the step from the skill's name and moves on. `unslop` is a list of numbered rules, and its name carries none of them.

We measured it. On the same prompts, the share of the playbook and skill files the steps called for that the agent actually loaded:

| | upstream pstack | **pstack-sp** | [backnotprop/pstack](https://github.com/backnotprop/pstack) | [pstack-claude](https://github.com/michael-denyer/pstack-claude) |
| --- | --- | --- | --- | --- |
| Questions about code, 20 sessions each, on the checks all four can pass | 49% | **96%** | 24% | 29% |
| A bug fix, 3 sessions each | 33% | **94%** | 39% | 17% |
| Mean cost per session, questions | $0.21 | $0.29 | $0.16 | $0.23 |

Opus 5.5 at medium effort, December 2026. The other two are the most-starred pstack ports for Claude Code. The bug fix has only three sessions per variant, so read it as a direction. [benchmarks/](./benchmarks/README.md) has the method, every result, and what the agent said each time it skipped a skill.

### What the fork changes

Only text, mostly at the places where a step names a skill. The method comes from [superpowers](https://github.com/obra/superpowers) by Jesse Vincent, which gets an agent to use its skills:

- **A rule that leaves no choice.** When a step names a skill, the agent must read that skill's file in full before it acts, with no exception for a small task or a familiar name.
- **The reason.** The rule says why reading the file is the only way to run most pstack skills in Claude Code.
- **A table of excuses.** The thoughts that come before a skipped read, such as "I know what unslop says", each with what is true.
- **Commitment.** The agent writes `Running <name>` before the step, keeps one todo item per skill, and its reply names any step it did without its skill.
- **Subagents too.** A subagent reads the skill its task names, and lists the files it read.
- **deslop, control-cli, and control-ui, bundled.** pstack sends the agent to `/deslop` before each commit, and to `control-cli` or `control-ui` to prove a change in a CLI or a UI. All three ship in Cursor's `cursor-team-kit`, which Claude Code cannot install. The fork copies them from the same upstream commit.

### What stays upstream's

- **The same tree.** About one file in twenty differs. [fork/CHANGES.md](./fork/CHANGES.md) lists each one, and CI fails if anything else differs.
- **No hook.** Nothing runs at session start. pstack runs when you type `/pstack:poteto-mode`, as upstream.
- **Kept current.** Upstream's changes come in with one command, `fork/sync.sh main`. [FORK.md](./FORK.md) explains it, and every choice behind the text.

### Install

```text
/plugin marketplace add {repo}
/plugin install pstack@{marketplace}
```

The plugin is still named `pstack`, so every `/pstack:` command in Lauren's README works as written. If you have upstream pstack installed, uninstall it first.

### Codex

```sh
codex plugin marketplace add {repo}
codex plugin add pstack@{marketplace}
```

Then type `$pstack:poteto-mode` and your task. Codex installs its own copy of the skills, [codex/](./codex/README.md), and Claude Code does not load it. That copy differs from the one for Claude Code in three ways:

- **It has a Codex adapter.** pstack's skills use Cursor's names for tools, models, and folders. The adapter maps each one to Codex.
- **It leaves out the rule and the table of excuses.** In our runs on Codex, the skills loaded without them, even when Codex did not list the skill. [The benchmark](./benchmarks/README.md#codex) has the numbers.
- **You start the skills.** Codex ignores the setting that keeps pstack's skills from starting on their own, so this copy adds the one that Codex reads.

---

## pstack, by Lauren Tan
