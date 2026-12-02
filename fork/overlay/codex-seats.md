## Codex seats

A Codex seat is a panel member that runs in the Codex CLI instead of the `Agent` tool. It keeps a reviewer from another vendor on a Claude Code panel. Codex is its own vendor, so it can be the arena cross-judge.

1. Write the seat's whole brief, as you would pass it to `Agent`, to a file outside the repository, such as `$TMPDIR/pstack-codex-<seat>.md`. Codex sees only this file, so name every path it must read.
2. A seat that needs its own worktree, such as an interrogate adversary, gets one from `git worktree add <path> HEAD`. Copy the scope's uncommitted changes into it. Remove it when the panel ends.
3. Run the seat from `Bash` with `run_in_background: true`, so it runs beside the other seats:

   ```bash
   codex exec -m <model> -c model_reasoning_effort=<effort> -s <sandbox> -C <dir> --skip-git-repo-check --ephemeral -o "$TMPDIR/pstack-codex-<seat>.out" - < "$TMPDIR/pstack-codex-<seat>.md"
   ```

   `<dir>` is the seat's worktree, or the repository for a judge. `<sandbox>` is `workspace-write` for a seat that must run its repros, and `read-only` for a judge.
4. When it finishes, `Read` the `.out` file. That is the seat's report. Check it as you would a subagent's report.

If `codex` is missing, exits non-zero, or writes no output, drop the seat, keep at least two seats, and say so in one line. Never pass a Codex value as the `model` of an `Agent` call.
