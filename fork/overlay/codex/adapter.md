# pstack in Codex

pstack skills use Cursor names. In Codex, read this file once per session, then map each Cursor name in a skill with the tables below. `<pstack>` means the folder that holds `skills/` and `docs/`. If a Cursor field has no row, drop it and say so. Never pass a field or value the tool schema rejects.

## Run another pstack skill

When a step names another pstack skill, as `/name` or "the **name** skill", `cat` `<pstack>/skills/<name>/SKILL.md` when that step comes, and follow it. Your skill list may leave the skill out, but the file is there. When you tell the user to type a skill, write `$pstack:<name>`.

## Tools

| Cursor | Codex |
| --- | --- |
| `Task` | `spawn_agent`. See Subagents. |
| `AskQuestion` | The question tool, `request_user_input_async` or `request_user_input`, if the session offers one. Otherwise ask in plain text and end the turn. In `codex exec` nobody answers, so take a choice you can undo and say what you chose. |
| Open a todolist, or copy steps into the todolist tool | `update_plan` if the session offers it. Otherwise keep the list in your reply and update it at each phase. |
| Cursor's `/loop` command | Codex has none. Repeat the step in this turn and sleep between rounds until its check passes. For a run that goes on without the user, tell them to start it with `/goal <objective>`. |
| Cursor's built-in `create-skill` skill | The built-in `skill-creator` skill. Save the skill at the path the Paths table gives. |
| `/visualize`, for a chart or diagram | Draw a diagram in Mermaid. Draw a chart as an SVG or HTML file from the numbers you have. |
| The image-generation tool | The built-in `imagegen` skill. If its tool is missing, draw a text sketch in a code block or an SVG file. |

## Subagents

Codex tells you not to spawn an agent or set `model` until the user or a skill asks. A pstack step that names a subagent or a model is that request. Spawn the agent and set the model.

| Cursor | Codex |
| --- | --- |
| `Task` with a prompt | `spawn_agent` with `task_name`, `message`, and `fork_turns: "none"`. The agent sees only the message, so write a complete brief with absolute paths. `fork_turns: "all"` copies this conversation. With it, omit `model` and `reasoning_effort`. |
| `subagent_type: generalPurpose` | Omit. |
| `poteto-agent`, `comment-sicko` | Start the message with `Read <pstack>/agents/<name>.md first and follow it. Ignore its model line and its ~/.cursor path.` For `poteto-agent`, add the absolute path of `<pstack>/skills/poteto-mode/SKILL.md`. |
| `model: <slug>` | `model` and `reasoning_effort`, from the Models section. |
| `run_in_background: true` | Omit. `spawn_agent` returns at once. |
| Wait for the results | Call `wait_agent` until every agent has sent its final answer. It returns when any agent reports or the time runs out, so call it again. `list_agents` shows who still runs. |
| Spawn all N in one message | Codex caps the agents that run at once, by default at three besides you. Spawn up to the cap, then one more each time an agent finishes. |
| Resume a subagent | `followup_task` with its task name as `target`. |
| `readonly: true` | Codex has no such field. Write "do not edit files" in the message, and check `git status` afterward. |
| `environment: "cloud"`, or a worktree per agent | All agents share your directory. Run `git worktree add --detach <path> <commit>` for each agent that writes, and tell the agent to work only in that path. |
| `environment: "local"` | Omit. |
| `cloud_base_branch: <b>` | Create the worktree from `<b>`. |

## Models

Call `list_agent_models` before the first subagent, and pass only a model and an effort it lists. Its first entry is the strongest model. In a name such as `gpt-6.3-astra`, `6.3` is the version and `astra` is the family, so `astra` and `sol` are two families.

| Cursor | Codex |
| --- | --- |
| A slug for code, prose, judgment, or workers | The first model in the list |
| The effort in a slug, such as `xhigh` in `claude-opus-5-5-xhigh-fast` | `reasoning_effort` with the same name. Drop `-fast`. Go no higher than `xhigh`, even when the list offers more. If the model lacks the level, use the next lower one. |
| `auto` or `inherit-parent` | Omit `model` and `reasoning_effort`. |
| The panel seats `claude-fable-*`, `claude-opus-*`, and `gemini-*` | In that order, the first model in the list, the version before it in the same family, and the first model from another family. Each seat keeps its slug's effort. |
| `arena cross-judge pool` | The other-family seat, then the first model in the list. The judge is the first entry whose family is not yours. |

For example, Codex 0.180.0 fills the panel with `gpt-6.3-astra high`, `gpt-6.2-astra high`, and `gpt-6.2-sol xhigh`.

Codex offers one vendor. When a step asks for a judge, a review, or a second opinion from another vendor, use another family than the one that did the work. After such a step, and after any panel, write in the reply that the cross-vendor check did not run, and name the models that ran.

## The model rule

pstack's rule file, `~/.cursor/rules/pstack-models.mdc`, is `${CODEX_HOME:-$HOME/.codex}/pstack-models.md` here. Codex does not load it by itself, so `cat` it once per session before the first subagent. A role value is `<model> <effort>`, such as `gpt-6.3-astra xhigh`, and it overrides the table above. If the file or the role's line is missing, or Codex no longer lists the model, use the table.

Follow the steps of `setup-pstack` with these changes:

- Detect. The detected models are the ones `list_agent_models` returns, each with its efforts. Write a real model as `<model> <effort>`. The effort is the last token, so the budget step works as written.
- Defaults. Map each default slug with the Models table. In the budget step, the other-family seat takes the place of the Gemini entry.
- Write. Write the file with no frontmatter, then the comment lines, the `# budget` line, and one line per role. Overwrite the whole file. Never put the role lines in `AGENTS.md`.

## When the sandbox refuses a write

The `workspace-write` sandbox keeps the workspace's `.git`, `.agents`, and `.codex` read-only, and your Codex home is outside it. If the session lets you request approval, request it for the refused command. Otherwise, as in `codex exec`, do the following:

- A worktree. `<pstack>/docs/harness/worker-copy.sh make <dir>` copies the workspace into `<dir>`, uncommitted work included. Make one copy in `/tmp` for each agent that writes. When an agent is done, `worker-copy.sh take <dir>` applies its changes to the workspace, uncommitted. If `take` fails, it has changed nothing, and another agent's change is in the way. Merge that one by hand. Make a new copy for the next unit of work, so that it starts from the work already taken.
- A commit or a branch. Leave the changes uncommitted, and say in the reply that the sandbox blocked git.
- A skill or the model rule. Say that the sandbox refused the write, and print the whole file with its path so that the user can save it.

## Paths

| Cursor | Codex |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.agents/skills/`, `~/.agents/skills/`. When you look for a skill, search `.codex/skills/` and `${CODEX_HOME:-$HOME/.codex}/skills/` too. |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md`. The model rule is the exception. |
| `disable-model-invocation: true` in a skill you write | Codex ignores it. Also write `agents/openai.yaml` in the skill's folder, with the two lines `policy:` and `  allow_implicit_invocation: false`. |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `${CODEX_HOME:-$HOME/.codex}/plugins/cache/`, `.codex-plugin/plugin.json` |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | `${CODEX_HOME:-$HOME/.codex}/sessions/<year>/<month>/<day>/rollout-*.jsonl` |

The `sessions` folder mixes the chats of every project. The first line of each file names its workspace in `payload.cwd`. List this workspace's files with the command below, and read no other file there, because it is a private chat from another project.

```sh
for f in "${CODEX_HOME:-$HOME/.codex}"/sessions/*/*/*/rollout-*.jsonl; do
	head -n 1 "$f" | grep -qF "\"cwd\":\"$PWD\"" && echo "$f"
done
```

Each subagent has its own file. From the main chat, you can list that chat and its subagents. Replace the `grep` pattern with `"\"session_id\":\"$CODEX_THREAD_ID\""`.

## Cursor-only features

Codex has no Cursor Automations, Bugbot, or Cursor cloud agents. When a step needs one, put one line in your reply, `Skipped in Codex: <step>. <reason>.`, then go on to the next step. Do not stop, ask, or retry. When a later step needs what the skipped step made, such as a URL or a key, leave a placeholder and name it in the line.

| Cursor | Codex |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | Skip with the line. |
| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command that the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |
| Cursor cloud agents | An agent in its own worktree, as in Subagents. Skip a step that needs the cloud agent itself, such as its dashboard status or its own machine. |
