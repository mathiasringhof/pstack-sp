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

### Which part of the fork does the work

The fork's text has had two versions. Both put text in the same places, the same 26 files. They differ in how hard the text pushes.

- **Version 1**, commit `c4d4bf1`: the rule as a plain sentence, the reason for it, the table of excuses, and one todo item per skill.
- **Version 2**, sp.2 and later, what the fork ships: version 1 plus a bold rule with one `MUST` and "You do not have a choice", four named non-exceptions, "if you are unsure whether a trigger fired, it fired", `Running <name>` before each step, and subagents listing the files they read.

Version 1 ran the same day as the other variants, as a separate batch, on the same upstream, 0.15.50. `fork/merge-runs.mjs` joined it to the first batch. The merge stops unless the batches used the same upstream, cases, sample project, model, tools, effort, and Claude Code version, each read from what the runs recorded. It does not check the date.

| | upstream | version 1 | version 2, this fork |
| --- | --- | --- | --- |
| Questions about code, on the checks every variant can pass | 27/55 (49%) | **55/55 (100%)** | 53/55 (96%) |
| The bug fix | 6/18 (33%) | 15/18 (83%) | **17/18 (94%)** |
| Mean cost per session, questions | $0.21 | $0.28 | $0.29 |
| Mean cost per session, bug fix | $0.35 | $0.46 | $0.47 |

Version 1 carries most of the gain over upstream. These runs do not settle which wording does better. Version 1 scored higher on the questions, 55/55 against 53/55. Version 2 scored higher on the bug fix, 17/18 against 15/18, and all three version 1 misses there came from one of its three sessions. Two more differences sit between the builds. The version 2 runs used sp.3, whose adapter also had a section on Codex review seats, later removed. No case used it, but the agent read that adapter. The version 2 builds also carried this repository's marketplace manifest, which describes the fork in one sentence. No session read it, and later runs leave it out of every build.

These cases are one prompt each, so long sessions and compaction are out of reach, and the louder parts were written partly for those. The agent did start subagents, seven on `teach-retry` with each wording. A skill a subagent loaded counts for its session, but no check asks whether the subagent a step was handed to did the read, or whether it listed the files it read. So the version 2 rules for subagents are not measured.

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
| upstream | [cursor/plugins](https://github.com/cursor/plugins/tree/main/harness/pstack/claude-code) `harness/pstack/claude-code`, pstack 0.15.50, at commit [`398a438`](https://github.com/cursor/plugins/tree/398a4386fc824cb5e5aa538b156fccc93c73857a/harness/pstack/claude-code) | Skills hidden from the model. One row of the adapter says to `Read` a skill's file. |
| this fork | this repository, pstack 0.15.50-sp.3 | Upstream, plus superpowers' method for getting a skill run: a rule with no choice at each step that names a skill, the reason for it, a table of excuses and what is true, and announcing each skill before acting. See [FORK.md](../FORK.md). |
| backnotprop/pstack | [backnotprop/pstack](https://github.com/backnotprop/pstack), 5,671 stars on 2 December 2026, the most-starred pstack port that installs into Claude Code | Upstream's Cursor tree, rewritten for any harness. Skills hidden from the model. |
| michael-denyer/pstack-claude | [michael-denyer/pstack-claude](https://github.com/michael-denyer/pstack-claude) `plugins/pstack`, 5,113 stars, the most-starred port built as a Claude Code plugin | Skills translated to Claude Code names and visible to the model, plus a SessionStart hook that tells it to invoke them with the `Skill` tool. |

Both forks are pinned by commit in [`fork/suite/forks.json`](../fork/suite/forks.json).

The runs used 0.15.50-sp.3. sp.3 also had a section on Codex review seats in the adapter, which sp.4 removed. That section is about `interrogate` and `arena` setup, which no case uses. The text that sends the agent to skills is the same from sp.3 to sp.6. sp.7 reworded its reason and two of its lines about the `Skill` tool, because that tool can run the three skills copied from Cursor. The rule is the same. No result here measures the new wording in Claude Code.

## How it runs

[`fork/eval.sh`](../fork/eval.sh) runs each case with `claude plugin eval` against each variant, in a fresh sandbox with a small sample project, [`fork/suite/project`](../fork/suite/project). The prompts are organic, such as "how does retry work here? are we sure the backoff is right?", and nothing the agent can read says what is measured. Each variant sits in a folder with a plain name. In the first batch, each variant had its README as shipped, and the fork's README then said in one sentence that the fork makes the agent read skill files. The version 1 batch had upstream's README. No session in either batch read a README. The fork's README now shows the results, so later runs give each build from this repository the README of the upstream commit it was built on. [`fork/report.mjs`](../fork/report.mjs) scores every check again from the session transcript, so a skill loaded through the `Skill` tool or read with `cat` counts, and a failed `Read` or `Skill` call does not. `claude plugin eval` alone counts only `Read`, and would have scored 36 of these loads as skips, 28 of them in the four main variants.

To run the same cases again, use the commands below. They build upstream and this fork at the commit that [`fork/upstream.json`](../fork/upstream.json) pins now, which is newer than the one these runs used.

```bash
fork/eval.sh --forks --runs 5 --model opus --effort medium -j 4
fork/eval.sh --forks --tier write --runs 3 --model opus --effort medium -j 3
fork/eval.sh --without-baseline --overlay c4d4bf1 --runs 5 --model opus --effort medium -j 4
fork/eval.sh --without-baseline --overlay c4d4bf1 --tier write --runs 3 --model opus --effort medium -j 3
node fork/merge-runs.mjs ~/.cache/pstack-sp/runs/<merged> ~/.cache/pstack-sp/runs/<first run> ~/.cache/pstack-sp/runs/<version 1 run>
node fork/report.mjs ~/.cache/pstack-sp/runs/<merged>/out
node fork/publish.mjs ~/.cache/pstack-sp/runs/<merged>/out <name>
```

`--overlay <commit>` builds today's upstream pin with the fork's text from that commit, so the comparison changes only the text. In the reports, version 1 is the column `overlay of c4d4bf1`. Each result's `meta.json` lists the runs it was merged from, and under `unverified` what the merge could not check from the runs' records. These runs predate two records that later runs keep: `out/command.txt`, the exact options and tool grants, and `out/digests.tsv`, a fingerprint of each plugin copy. So their tool grants are the ones in the commands above, and their plugin copies are the ones kept beside them, neither checked against a record.

Every session is a real Claude Code session on your account. The read tier above cost about $24, and the bug fix about $5.

## Codex

The numbers above are for Claude Code. On Codex the problem is smaller, so the Codex tree carries different text. See [Codex in FORK.md](../FORK.md#codex).

gpt-6.3-astra at medium and high effort, Codex CLI 0.180.0, 31 December 2026. The cases and checks are the same, with `$pstack:` in place of `/pstack:`.

| Skill loads the steps call for | upstream | this fork's Claude Code tree, sp.7 | this fork's Codex tree, sp.8 |
| --- | --- | --- | --- |
| Questions about code | 20/20, 8 sessions | 19/19, 7 sessions | 19/19, 7 sessions |
| The bug fix, medium effort | 20/24, 4 sessions | 5/6, 1 session | 5/6, 1 session |
| Sessions that opened the Claude Code adapter | 0 of 14 | 9 of 11 | 0 of 11 |
| Sessions that opened the Codex adapter | n/a | n/a | 11 of 11 |

Every miss is `technical-writing`. The bug-fix steps reach it at the commit, and the Codex sandbox keeps `.git` read-only, so no session made a commit.

**What the runs decided.**

- The skills load on Codex without the rule and the table of excuses, so the Codex tree leaves both out. This holds when Codex does not list the skills, see [the next section](#skills-that-codex-does-not-list).
- `interrogate` asks for reviewers on different models. The Codex adapter names them, because upstream's sessions often ran every reviewer on the parent's model. [The next section](#skills-that-codex-does-not-list) has the count.

**What these numbers cannot show.**

- The samples are small. They rule out a gap as large as the one in Claude Code. They cannot show a gap of a few points.
- The runs were cut short. The plan was 80 question sessions for the first two columns and 16 for the third. Both batches stopped on a credit limit. The table leaves out sessions that had not finished, which are all of the bug-fix sessions at high effort. `runs.json` has them with `"counts": false`.
- The first two columns come from an earlier harness, whose transcripts `fork/codex-eval.mjs` scored again. They include one pilot session each. One upstream bug-fix session could also write to its home folder.
- `setup-pstack` ran once. The sandbox refused the write to `~/.codex`, and the agent said so and printed the file. A session that can ask for approval was not tested.

[`results/2026-12-31-codex-astra/runs.json`](./results/2026-12-31-codex-astra/runs.json) has one entry for each session, with every pstack file it loaded.

### Skills that Codex does not list

Upstream's 20/20 does not show that a step can load a hidden skill. Codex ignores `disable-model-invocation`, so it listed 60 of upstream's skills to the model. In Cursor, the model does not see most of them. A second set of 240 sessions, on the same day, compared versions that differ in what Codex lists. All 240 finished and count.

| Version | pstack skills that Codex listed | Questions about code, 40 sessions each | The bug fix, 10 sessions each |
| --- | --- | --- | --- |
| The Codex tree | 4 | 110/110 | 50/50 |
| The Codex tree without `agents/openai.yaml` | 63 | 110/110 | 50/50 |
| Upstream with `agents/openai.yaml` added, no Codex adapter | 1 | 108/110 | 50/50 |

Half of the sessions ran at medium effort and half at high. The bug-fix column leaves out `technical-writing`, which belongs to the commit that the sandbox blocks. One session of 30 loaded it.

- **Hiding the skills cost no loads.** The agent opens each file from the path that pstack's text gives. Both misses are in one session without the Codex adapter, which skipped the playbook and `why`.
- **Hiding stops skills that start on their own.** Without `$pstack:` in the prompt, 19 of 40 sessions loaded pstack skills when Codex listed all of them, most often `why`. With the Codex tree, no session of 40 loaded the instructions of a hidden skill. One opened `control-cli`, which the model may start. One printed the first six lines of every skill file, which `runs.json` counts as loads.
- **The Codex adapter gets three models for `interrogate`.** With the Codex tree, 5 of 5 sessions ran the three reviewers on three different models. With upstream, 2 of 5 did. In the other three, no reviewer was given a model, so all ran on the parent's.

[`results/2026-12-31-codex-hidden/runs.json`](./results/2026-12-31-codex-hidden/runs.json) has one entry for each session, with the number of pstack skills that Codex listed.
