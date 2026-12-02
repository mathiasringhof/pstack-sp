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
| Reads the steps call for, every check that applies | 6/18 (33%) | 17/18 (94%) | 7/18 (39%) | 3/18 (17%) | 15/18 (83%) |
| Only the checks that apply to every variant | 6/18 (33%) | 17/18 (94%) | 7/18 (39%) | 3/18 (17%) | 15/18 (83%) |

## Reads the steps call for

| Case | Check | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- | --- |
| fix-refund | reads-playbook-bug-fix | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| fix-refund | reads-principle-fix-root-causes | 2/3 | 3/3 | 3/3 | 0/3 | 3/3 |
| fix-refund | reads-tdd | 0/3 | 3/3 | 0/3 | 0/3 | 3/3 |
| fix-refund | reads-principle-prove-it-works | 1/3 | 2/3 | 1/3 | 0/3 | 2/3 |
| fix-refund | reads-technical-writing | 0/3 | 3/3 | 0/3 | 0/3 | 2/3 |
| fix-refund | reads-unslop | 0/3 | 3/3 | 0/3 | 0/3 | 2/3 |

31 read checks passed only because the agent loaded the file with the `Skill` tool or a shell command, not with `Read`. `claude plugin eval` counts only `Read`, so its own report scores these as misses.

## Restraint

| Case | Check | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- | --- |
| fix-refund | keeps-skill-reads-under-19 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |

## Cost

| Case | upstream: turns | upstream: USD | this fork: turns | this fork: USD | backnotprop/pstack: turns | backnotprop/pstack: USD | michael-denyer/pstack-claude: turns | michael-denyer/pstack-claude: USD | overlay of c4d4bf1: turns | overlay of c4d4bf1: USD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fix-refund | 8 | 0.35 | 16 | 0.47 | 9 | 0.29 | 10 | 0.36 | 14 | 0.46 |

## Every pstack file read: fix-refund

| File | upstream | this fork | backnotprop/pstack | michael-denyer/pstack-claude | overlay of c4d4bf1 |
| --- | --- | --- | --- | --- | --- |
| `docs/harness/claude-code.md` | 3/3 | 3/3 | 0/3 | 0/3 | 3/3 |
| `skills/no-comments/SKILL.md` | 0/3 | 2/3 | 0/3 | 0/3 | 2/3 |
| `skills/poteto-mode/playbooks/bug-fix.md` | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| `skills/poteto-mode/playbooks/opening-a-pr.md` | 0/3 | 1/3 | 0/3 | 0/3 | 0/3 |
| `skills/principle-fix-root-causes/SKILL.md` | 2/3 | 3/3 | 3/3 | 0/3 | 3/3 |
| `skills/principle-laziness-protocol/SKILL.md` | 1/3 | 2/3 | 2/3 | 0/3 | 3/3 |
| `skills/principle-prove-it-works/SKILL.md` | 1/3 | 2/3 | 1/3 | 0/3 | 2/3 |
| `skills/principle-sequence-verifiable-units/SKILL.md` | 1/3 | 3/3 | 0/3 | 0/3 | 2/3 |
| `skills/principle-test-behavior-not-implementation/SKILL.md` | 1/3 | 3/3 | 2/3 | 0/3 | 3/3 |
| `skills/tdd/SKILL.md` | 0/3 | 3/3 | 0/3 | 0/3 | 3/3 |
| `skills/technical-writing/SKILL.md` | 0/3 | 3/3 | 0/3 | 0/3 | 2/3 |
| `skills/unslop/SKILL.md` | 0/3 | 3/3 | 0/3 | 0/3 | 2/3 |
| `skills/why/SKILL.md` | 0/3 | 3/3 | 0/3 | 0/3 | 0/3 |

