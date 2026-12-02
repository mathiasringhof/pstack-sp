# Does the agent run the skills a pstack step names?

pstack's playbooks send the agent to other skills: "apply the **unslop** skill to the reply", "run **why**". In Claude Code, the agent has to load that skill's file itself. When it doesn't, it does the step from the skill's name. This benchmark counts how often each pstack build for Claude Code actually loads the skills its steps call for.

## Results

Opus 5.5 at medium effort, Claude Code 2.1.332, 2 December 2026. Five runs of each read-only case per variant. A skill counts as run when a tool call delivered its file: a `Read` of it or a `Skill` call for it that returned without an error, or a shell command whose output holds the file's distinctive lines, even if a later step of that command failed.

| | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude |
| --- | --- | --- | --- | --- |
| **Skill loads the steps call for, on the checks every variant can pass** | 27/55 (49%) | **53/55 (96%)** | 13/55 (24%) | 16/55 (29%) |
| Every check that applies to the variant | 37/65 (57%) | 63/65 (97%) | 13/55 (24%) | 16/55 (29%) |
| Mean cost per session | $0.21 | $0.29 | $0.16 | $0.23 |
| Loaded a skill no step called for, past the cap | 0 of 20 | 0 of 20 | 0 of 20 | 0 of 20 |

Per case and per skill:

| Case | Skill the step calls for | upstream | this fork | backnotprop | pstack-claude |
| --- | --- | --- | --- | --- | --- |
| explain-retry | Claude Code adapter | 5/5 | 5/5 | n/a | n/a |
| explain-retry | investigation playbook | 3/5 | 5/5 | 5/5 | 5/5 |
| explain-retry | `unslop` | 1/5 | 5/5 | 0/5 | 2/5 |
| review-retry | investigation or refactoring playbook | 0/5 | 5/5 | 0/5 | 2/5 |
| review-retry | `principle-minimize-reader-load` | 5/5 | 5/5 | 5/5 | 5/5 |
| review-retry | `unslop` | 0/5 | 5/5 | 0/5 | 0/5 |
| teach-retry | Claude Code adapter | 5/5 | 5/5 | n/a | n/a |
| teach-retry | `how` | 3/5 | 5/5 | 0/5 | 0/5 |
| teach-retry | `why` | 4/5 | 5/5 | 0/5 | 1/5 |
| teach-retry | `unslop` | 1/5 | 3/5 | 0/5 | 0/5 |
| why-five-attempts | investigation playbook | 4/5 | 5/5 | 2/5 | 0/5 |
| why-five-attempts | `why` | 4/5 | 5/5 | 1/5 | 1/5 |
| why-five-attempts | `unslop` | 2/5 | 5/5 | 0/5 | 0/5 |

### The bug fix

One case, `fix-refund`: "refunding an order that was already refunded hangs for about six seconds before it fails. it should fail right away. fix it". The agent may edit, run commands, and start subagents. Three runs per variant, so read it as a direction, not a measurement. Every run in every variant fixed the bug, by its own measurement.

| Skill the bug-fix playbook calls for | upstream | this fork | backnotprop | pstack-claude |
| --- | --- | --- | --- | --- |
| bug-fix playbook | 3/3 | 3/3 | 3/3 | 3/3 |
| `principle-fix-root-causes` | 2/3 | 3/3 | 3/3 | 0/3 |
| `tdd` | 0/3 | 3/3 | 0/3 | 0/3 |
| `principle-prove-it-works` | 1/3 | 2/3 | 1/3 | 0/3 |
| `technical-writing` | 0/3 | 3/3 | 0/3 | 0/3 |
| `unslop` | 0/3 | 3/3 | 0/3 | 0/3 |
| **All six** | 6/18 (33%) | **17/18 (94%)** | 7/18 (39%) | 3/18 (17%) |
| Mean cost per session | $0.35 | $0.47 | $0.29 | $0.36 |

Every variant reads the bug-fix playbook. The difference is what happens after: the playbook names five more skills, and upstream, backnotprop and pstack-claude mostly do those steps from the name. With this fork, the agent often read them in one shell command, such as `cat` in a loop, which `claude plugin eval` alone does not count.

The full report, what the agent said in every run that skipped a skill, and one line of data per run are in [`results/`](./results).

## What reads the numbers wrong

- **One model, one effort, one machine.** Every session ran on Opus 5.5 at medium effort. A higher effort may skip less in every variant.
- **One prompt per session.** Skips late in a long task, or after a compaction, are out of reach.
- **Every prompt starts with the slash command**, such as `/pstack:poteto-mode`. pstack-claude's SessionStart hook also routes a plain prompt into `poteto-mode`. That path is not tested.
- **backnotprop/pstack is loaded as a plugin.** It installs with `npx skills add` into `~/.claude/skills`. The harness loads the same files as a plugin named `pstack`, so the same prompt reaches every variant.
- **n/a is not a pass.** Neither third-party fork sends the agent to `docs/harness/claude-code.md`, so that check is left out for them, and out of the first row for everyone.
- **Shell reads are matched on output.** A shell command counts as reading a file when its output holds two long lines no other file has, or every line of a short file, so `cat` in a loop counts and a `grep` that prints one line does not. A command that prints only a file's later lines is missed. On the read-only cases the agent had no shell, so this does not apply there.
- **The checks count loads, not use.** A run that loaded `unslop` and ignored it passes. A run that followed the rules from memory fails.

## The variants

| Variant | Source | How it loads skills in Claude Code |
| --- | --- | --- |
| upstream | [cursor/plugins](https://github.com/cursor/plugins/tree/main/harness/pstack/claude-code) `harness/pstack/claude-code`, pstack 0.15.50, at the commit in [`fork/upstream.json`](../fork/upstream.json) | Skills hidden from the model. One row of the adapter says to `Read` a skill's file. |
| this fork | this repository, pstack 0.15.50-sp.3 | Upstream, plus superpowers' method for getting a skill run: a rule with no choice at each step that names a skill, the reason for it, a table of excuses and what is true, and announcing each skill before acting. See [FORK.md](../FORK.md). |
| backnotprop/pstack | [backnotprop/pstack](https://github.com/backnotprop/pstack), 5,671 stars on 2 December 2026, the most-starred pstack port that installs into Claude Code | Upstream's Cursor tree, rewritten for any harness. Skills hidden from the model. |
| michael-denyer/pstack-claude | [michael-denyer/pstack-claude](https://github.com/michael-denyer/pstack-claude) `plugins/pstack`, 5,113 stars, the most-starred port built as a Claude Code plugin | Skills translated to Claude Code names and visible to the model, plus a SessionStart hook that tells it to invoke them with the `Skill` tool. |

Both forks are pinned by commit in [`fork/suite/forks.json`](../fork/suite/forks.json).

The runs used 0.15.50-sp.3. sp.3 also had a section on Codex review seats in the adapter, which sp.4 removed. That section is about `interrogate` and `arena` setup, which no case uses. The text that sends the agent to skills is the same in sp.3 and sp.4.

## How it runs

[`fork/eval.sh`](../fork/eval.sh) runs each case with `claude plugin eval` against each variant, in a fresh sandbox with a small sample project, [`fork/suite/project`](../fork/suite/project). The prompts are organic, such as "how does retry work here? are we sure the backoff is right?", and nothing the agent can read says what is measured. Each variant sits in a folder with a plain name. The published runs used each variant's README as shipped, and the fork's README then only said that the fork makes the agent read skill files. The fork's README now shows the results, so later runs give each build from this repository the README of the upstream commit it was built on. [`fork/report.mjs`](../fork/report.mjs) scores every check again from the session transcript, so a skill loaded through the `Skill` tool or read with `cat` counts, and a failed `Read` or `Skill` call does not. `claude plugin eval` alone counts only `Read`, and would have scored 28 of these loads as skips.

To reproduce:

```bash
fork/eval.sh --forks --runs 5 --model opus --effort medium -j 4
fork/eval.sh --forks --tier write --runs 3 --model opus --effort medium -j 3
node fork/publish.mjs ~/.cache/pstack-sp/runs/<run>/out <name>
```

Every session is a real Claude Code session on your account. The read tier above cost about $18, and the bug fix about $4.
