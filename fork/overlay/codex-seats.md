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
