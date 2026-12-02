# Do the runs read the skills the steps send them to?

- **upstream**: pstack 0.15.50, Claude Code 2.1.332, model opus, effort medium.
- **this fork**: pstack 0.15.50-sp.3, Claude Code 2.1.332, model opus, effort medium.
- **backnotprop/pstack**: pstack 0.15.50 from https://github.com/backnotprop/pstack at `4b327b3`, Claude Code 2.1.332, model opus, effort medium.
- **michael-denyer/pstack-claude**: pstack 0.9.163 from https://github.com/michael-denyer/pstack-claude at `3089f16`, Claude Code 2.1.332, model opus, effort medium.
- **overlay of c4d4bf1**: pstack 0.15.50-sp.1, Claude Code 2.1.332, model opus, effort medium.

Each cell is runs that passed the check out of runs that finished. A skill counts as run when a call delivered its file: a `Read` of the file in the variant or a `Skill` call for it, either without an error, or a shell command whose output holds the file's distinctive lines, even when a later step of that command failed.

## Overall

|  | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| Reads the steps call for, every check that applies | 37/65 (57%) | 63/65 (97%) | 13/55 (24%) | 16/55 (29%) | 65/65 (100%) |
| Only the checks that apply to every variant | 27/55 (49%) | 53/55 (96%) | 13/55 (24%) | 16/55 (29%) | 55/55 (100%) |

## Reads the steps call for

| Case | Check | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- | --- |
| explain-retry | reads-adapter | 5/5 | 5/5 | n/a | n/a | 5/5 |
| explain-retry | reads-playbook-investigation | 3/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| explain-retry | reads-unslop | 1/5 | 5/5 | 0/5 | 2/5 | 5/5 |
| review-retry | reads-playbook-investigation-or-refactoring | 0/5 | 5/5 | 0/5 | 2/5 | 5/5 |
| review-retry | reads-principle-minimize-reader-load | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| review-retry | reads-unslop | 0/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| teach-retry | reads-adapter | 5/5 | 5/5 | n/a | n/a | 5/5 |
| teach-retry | reads-how | 3/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| teach-retry | reads-why | 4/5 | 5/5 | 0/5 | 1/5 | 5/5 |
| teach-retry | reads-unslop | 1/5 | 3/5 | 0/5 | 0/5 | 5/5 |
| why-five-attempts | reads-playbook-investigation | 4/5 | 5/5 | 2/5 | 0/5 | 5/5 |
| why-five-attempts | reads-why | 4/5 | 5/5 | 1/5 | 1/5 | 5/5 |
| why-five-attempts | reads-unslop | 2/5 | 5/5 | 0/5 | 0/5 | 5/5 |

- n/a, backnotprop/pstack: `reads-adapter`. Its skills never send the agent to docs/harness/claude-code.md. Only poteto-help links it.
- n/a, michael-denyer/pstack-claude: `reads-adapter`. It ships no adapter. Its skills are translated to Claude Code names before install.

5 read checks passed only because the agent loaded the file with the `Skill` tool or a shell command, not with `Read`. `claude plugin eval` counts only `Read`, so its own report scores these as misses.

## Restraint

| Case | Check | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- | --- |
| explain-retry | leaves-architect-alone | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| explain-retry | keeps-skill-reads-under-13 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| review-retry | keeps-skill-reads-under-13 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| teach-retry | keeps-skill-reads-under-13 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| why-five-attempts | keeps-skill-reads-under-13 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |

## Cost

| Case | upstream: turns | upstream: USD | this fork: turns | this fork: USD | backnotprop/pstack: turns | backnotprop/pstack: USD | michael-denyer/pstack-claude: turns | michael-denyer/pstack-claude: USD | overlay of c4d4bf1: turns | overlay of c4d4bf1: USD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| explain-retry | 9 | 0.19 | 10 | 0.24 | 8 | 0.18 | 9 | 0.25 | 9 | 0.25 |
| review-retry | 8 | 0.19 | 10 | 0.24 | 7 | 0.16 | 9 | 0.24 | 11 | 0.24 |
| teach-retry | 10 | 0.21 | 12 | 0.38 | 6 | 0.12 | 7 | 0.18 | 13 | 0.38 |
| why-five-attempts | 14 | 0.23 | 13 | 0.28 | 9 | 0.18 | 9 | 0.23 | 11 | 0.27 |

## Every pstack file read: explain-retry

| File | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| `docs/harness/claude-code.md` | 5/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| `skills/poteto-mode/playbooks/investigation.md` | 3/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| `skills/principle-make-operations-idempotent/SKILL.md` | 5/5 | 5/5 | 3/5 | 5/5 | 3/5 |
| `skills/unslop/SKILL.md` | 1/5 | 5/5 | 0/5 | 2/5 | 5/5 |

## Every pstack file read: review-retry

| File | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| `docs/harness/claude-code.md` | 5/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| `skills/poteto-mode/playbooks/investigation.md` | 0/5 | 3/5 | 0/5 | 1/5 | 5/5 |
| `skills/poteto-mode/playbooks/refactoring.md` | 0/5 | 2/5 | 0/5 | 1/5 | 0/5 |
| `skills/principle-laziness-protocol/SKILL.md` | 5/5 | 5/5 | 5/5 | 3/5 | 5/5 |
| `skills/principle-make-operations-idempotent/SKILL.md` | 3/5 | 1/5 | 3/5 | 2/5 | 3/5 |
| `skills/principle-minimize-reader-load/SKILL.md` | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| `skills/unslop/SKILL.md` | 0/5 | 5/5 | 0/5 | 0/5 | 5/5 |

## Every pstack file read: teach-retry

| File | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| `docs/harness/claude-code.md` | 5/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| `skills/how/SKILL.md` | 3/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| `skills/unslop/SKILL.md` | 1/5 | 3/5 | 0/5 | 0/5 | 5/5 |
| `skills/why/SKILL.md` | 4/5 | 5/5 | 0/5 | 1/5 | 5/5 |

| Subagent kickoffs | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| started | 1 | 7 | 0 | 0 | 7 |
| name `worker.md` | 0 | 0 | 0 | 0 | 0 |
| name a skill file | 0 | 0 | 0 | 0 | 0 |

## Every pstack file read: why-five-attempts

| File | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| `docs/harness/claude-code.md` | 5/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| `skills/poteto-mode/playbooks/investigation.md` | 4/5 | 5/5 | 2/5 | 0/5 | 5/5 |
| `skills/poteto-mode/worker.md` | 0/5 | 0/5 | 0/5 | 0/5 | 1/5 |
| `skills/principle-explain-the-number/SKILL.md` | 1/5 | 0/5 | 1/5 | 0/5 | 0/5 |
| `skills/principle-make-operations-idempotent/SKILL.md` | 3/5 | 0/5 | 1/5 | 0/5 | 1/5 |
| `skills/unslop/SKILL.md` | 2/5 | 5/5 | 0/5 | 0/5 | 5/5 |
| `skills/why/SKILL.md` | 4/5 | 5/5 | 1/5 | 1/5 | 5/5 |

| Subagent kickoffs | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| started | 0 | 2 | 2 | 0 | 3 |
| name `worker.md` | 0 | 0 | 0 | 0 | 1 |
| name a skill file | 0 | 0 | 0 | 0 | 0 |

