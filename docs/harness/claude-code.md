# pstack in Claude Code

pstack skills use Cursor names. In Claude Code, read this file once per session, then map each Cursor name in a skill with the tables below. `<pstack>` means the folder that holds `skills/` and `docs/`. If a Cursor field has no row, drop it and say so. Never pass a field or value the tool schema rejects.

## Running a pstack skill

**When a step sends you to a pstack skill, you MUST read that skill's `SKILL.md` in full, at `<pstack>/skills/<name>/SKILL.md`, before you act on the step. You do not have a choice.**

The operator ran pstack to get these skills run, not paraphrased. A skill you did not read this session is a skill you did not run. No exceptions:

- Not for a small task.
- Not for a skill whose name you understand.
- Not because the `Skill` tool refused. It always refuses. `Read` the file.
- Not because you read it before a compaction.

Read each skill when its step comes, not before. The same rule holds inside every skill you read.

pstack skills only load from a slash command. Your skill list hides all but the setup skill, and the `Skill` tool refuses the rest. So a skill reaches you only when you `Read` its file. Working from the name skips that read and drifts.

These thoughts mean stop. You are talking yourself out of a read.

| Thought | What is true |
| --- | --- |
| "I know what unslop, architect, or tdd means." | You know the word. The rules are in the file. |
| "I know the steps for this kind of task." | The playbook file holds the steps. Open it and copy them. |
| "The index entry already states the principle." | The entry names when the principle applies. The leaf holds the rule. |
| "The `Skill` tool refused, so the skill is not installed." | It refuses by design. `Read` the file. |
| "This task is too small for the skill." | The operator asked for pstack, and the step names the skill. A small task makes the read cheap, not optional. |
| "I read it earlier." | Go on if you can quote it. After a compaction, or in a subagent, you cannot. Read it again. The same goes for the adapter. |
| "I will apply it at the end." | Each trigger names its moment. Before commit means before commit. |
| "Reading it wastes context." | The file is the instruction, not bulk. Guard the context window by delegating the work, not by skipping the read. |
| "My subagent will follow it." | A subagent sees only its kickoff. Put the path of the `SKILL.md` in the brief. |

If the file does not exist, pstack does not bundle the skill. Use a skill of that name from your skill list if there is one. Otherwise say so in one line and go on. Only the operator waives a skill, and only in so many words.

## Tools

| Cursor | Claude Code |
| --- | --- |
| `Task` | `Agent` |
| `AskQuestion` | `AskUserQuestion`. In `-p` mode it is absent, so ask in plain text. |
| Open a todolist, or copy steps into the todolist tool | Use `TodoWrite` if the session offers it. Otherwise keep the list in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | `Read` `<pstack>/skills/<name>/SKILL.md` and follow it. The `Skill` tool refuses most pstack skills. When you tell the user to type it, write `/pstack:<name>`. |
| `Grep`, `Glob` | `Bash` with `rg` when the session has no `Grep` or `Glob`. |

## Subagent fields

| Cursor | Claude Code |
| --- | --- |
| `subagent_type: generalPurpose` | `subagent_type: "general-purpose"` |
| `poteto-agent`, `comment-sicko` | `pstack:poteto-agent`, `pstack:comment-sicko` |
| The `model:` line in `poteto-agent`'s file | It holds a Cursor slug. Pass `model` and `effort` on every `Agent` call that spawns `pstack:poteto-agent`, mapped with the Models table, so that slug never reaches the API. |
| `readonly: true` | `subagent_type: "Explore"`. It keeps `Bash`, so the brief also says "do not edit files", and you check `git status` afterward. |
| `readonly: false` | `general-purpose`. It keeps the session's MCP servers. |
| `environment: "cloud"` | `isolation: "worktree"`. Name the branch or commit the worker checks out. |
| `environment: "local"` | Omit. |
| `cloud_base_branch: <b>` | Tell the worker to check out `<b>` first. |
| `run_in_background: true` | Omit. Subagents run in the background by default and notify you when they finish. |
| `resume` | Spawn a new agent and paste the earlier result into its brief. |
| `file_attachments` | List the paths in the brief. |

## Models

| Cursor | Claude Code |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh` | `model: "opus"` and `effort: "xhigh"`. `model` takes only `opus`, `sonnet`, `haiku`, `fable`. Drop `-fast`. |
| A `codex <model> <effort>` value, such as `codex gpt-6.2-astra high` | In `interrogate reviewers` or `arena cross-judge pool`, run the seat in the Codex CLI. See [Codex seats](#codex-seats). In any other role, ignore the line, use the role's default model and agent type, and say so. Only a reviewer or a judge can run outside the `Agent` tool. |
| A `gemini-*` or other non-Claude slug | Omit `model` so the agent runs on the session model, and say so. |
| `auto` or `inherit-parent` | Omit `model`. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | `~/.claude/rules/pstack-models.md`. Claude Code loads it into every new session, so its role lines are already in context. If they are not, read the file. If the file or the role's line is missing, use the skill's default slug. |
| A role value `<model> <effort>`, such as `opus high` | `model: "opus"` and `effort: "high"`. |

## Codex seats

A Codex seat is a reviewer or a judge that runs in the Codex CLI instead of the `Agent` tool. It keeps a reviewer from another vendor on a Claude Code panel. Codex is its own vendor, so it can be the arena cross-judge. A seat runs on Codex only when the role's line in `~/.claude/rules/pstack-models.md` names a `codex` value, because the seat sends its brief, and every file it reads, to the Codex provider.

1. Run `mktemp -d "${TMPDIR:-/tmp}/pstack-codex.XXXXXX"` and use the path it prints as `<tmp>`. Write the seat's whole brief, as you would pass it to `Agent`, to `<tmp>/brief.md`. Codex sees only this file, so name every path it must read.
2. A seat that needs its own worktree, such as an interrogate adversary, gets one from `git worktree add <path> HEAD`. Copy the scope's uncommitted changes into it. Remove it when the panel ends.
3. Run the seat from `Bash` with `run_in_background: true`, so it runs beside the other seats:

   ```bash
   codex exec -m <model> -c model_reasoning_effort=<effort> -s <sandbox> -C "<dir>" --skip-git-repo-check --ephemeral -o "<tmp>/report.md" - < "<tmp>/brief.md"
   ```

   `<dir>` is the seat's worktree, or the repository for a judge. `<sandbox>` is `workspace-write` for a seat that must run its repros, and `read-only` for a judge.
4. When it finishes, `Read` `<tmp>/report.md`. That is the seat's report. Check it as you would a subagent's report. Then remove `<tmp>`.

If `codex` is missing, exits non-zero, or writes an empty report, say so in one line. A failed reviewer gets a replacement seat on the session model, so the panel keeps its size. A failed cross-judge passes to the next pool entry from another vendor. With none left, skip the judge as the **arena** skill says. Never pass a Codex value as the `model` of an `Agent` call.

## setup-pstack

Claude Code loads every `.md` file in `~/.claude/rules/` into each new session, so `setup-pstack` writes its rule there. Follow its steps with these changes:

- Detect. The detected models are the `model` values that the `Agent` tool schema lists, each with an effort from its `effort` values. Write a real model as `<model> <effort>`, such as `opus xhigh`. The effort is the last token, so the budget step works as written. When `codex login status` succeeds, probe `gpt-6.2-astra` with `codex exec -m gpt-6.2-astra -c model_reasoning_effort=high -s read-only --skip-git-repo-check --ephemeral "reply ok"`. If it exits 0, `codex gpt-6.2-astra <effort>` at each effort up to `xhigh` is a detected model for `interrogate reviewers` and `arena cross-judge pool`, and for no other role. Offer `codex gpt-6.2-astra high` there in place of the Gemini seat, and say that such a seat sends its brief and the files it reads to the Codex provider. Write a Codex value only when the user picks it. A Codex model the user names is detected once the same probe passes for it.
- Defaults. Map each default slug with the rows above: `claude-opus-5-5-xhigh-fast` is `opus xhigh`, `claude-opus-5-5-high-fast` is `opus high`, `claude-fable-5-2-high` is `fable high`, and `gemini-4-neon-xhigh` is `inherit-parent`.
- Write. Write `~/.claude/rules/pstack-models.md` with no frontmatter, then the comment lines, the `# budget` line, and one line per role from step 5. Overwrite the whole file. Never put the role lines in `CLAUDE.md` or `AGENTS.md`.

## Paths

| Cursor | Claude Code |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.claude/skills/`, `~/.claude/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `~/.claude/plugins/`, `.claude-plugin/plugin.json` |
| `.cursor/rules/*.mdc`, always-applied rules | `CLAUDE.md`, or `AGENTS.md` when no `CLAUDE.md` exists. Claude Code never reads `.mdc` files. The model rule is the exception. See Models. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when that file exists. The plugin ships the skills, `docs/guide/`, and `README.md`. Read the local copy and never fetch it. Give the user the URL when they need a link. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.claude/projects/<slug>/<session>.jsonl`. The slug is the workspace path with each `/` and `.` changed to `-`, so `/Users/you/proj` is `-Users-you-proj`. The newest `.jsonl` directly in that folder is the current session. Its `<session>/subagents/` folder holds subagent transcripts. Read only this workspace's folder. |

## Cursor-only features

Claude Code has no Cursor Automations, Bugbot, Cursor cloud agents, or built-in PR tool. When a step needs one, put one line in your reply, `Skipped in Claude Code: <step>. <reason>.`, then go on to the next step. Do not stop, ask, or retry. When a later step needs what the skipped step made, such as a URL or a key, leave a placeholder and name it in the line.

| Cursor | Claude Code |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | Skip with the line. |
| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command that the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |
| Cursor cloud agents | `environment: "cloud"` maps to a worktree, as in Subagent fields. Skip a step that needs the cloud agent itself, such as its dashboard status or its own machine. |
| A built-in PR tool | Use the forge command that the step gives, such as `gh pr create`. That is not a skip, so write no line. |
