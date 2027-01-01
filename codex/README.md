# pstack-sp for Codex

pstack is poteto's plugin of engineering skills for Cursor. This folder is the copy for Codex. `fork/build.mjs` in the [pstack-sp repository](https://github.com/mathiasringhof/pstack-sp) generates it, so change the overlay in `fork/`, not these files. Claude Code installs the repository root instead.

## Install

```sh
codex plugin marketplace add mathiasringhof/pstack-sp
codex plugin add pstack@pstack-sp
```

Start a new Codex session. Then type a skill and a task:

```text
$pstack:poteto-mode fix the login redirect loop
```

`$pstack:setup-pstack` chooses a model for each role. pstack works without it.

## Differences from Claude Code

- You type `$pstack:<name>`, not `/pstack:<name>`.
- Every subagent runs an OpenAI model. A review panel uses three different ones, and the reply says that the cross-vendor check did not run.
- Subagents share one directory, so each agent that writes gets its own `git worktree`. When the sandbox blocks writes to `.git`, as in `codex exec`, each one gets a copy in `/tmp`, and Codex leaves the changes uncommitted.
- The model choices are in `~/.codex/pstack-models.md`. Codex does not load that file by itself, so the skills tell it to read the file.

[The Codex adapter](./docs/harness/codex.md) maps every Cursor name. [The guide](./docs/guide/README.md) explains how to work with pstack. [The skills folder](./skills) holds the skills.
