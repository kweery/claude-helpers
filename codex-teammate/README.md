# codex-teammate

Lets Claude Code work with the [Codex CLI](https://github.com/openai/codex) as a teammate. Claude uses it when you ask, or by itself when a second pair of hands or eyes helps.

| Skill | What it does |
|---|---|
| `/codex-teammate:delegate` | Codex writes code. Claude briefs it, runs what Codex's sandbox can't, and checks the result. |
| `/codex-teammate:review` | Codex reviews uncommitted changes, a branch or a commit. It can only read. |
| `/codex-teammate:consult` | Codex gives a second opinion on a bug or a design. It can only read. |

You can also just say it: "let Codex build this", "ask Codex why this fails", "have Codex review my branch".

## Install

You need Node 20+, git, and Codex: `npm install -g @openai/codex`, then `codex login`.

In Claude Code:

```
/plugin marketplace add kweery/claude-helpers
/plugin install codex-teammate@claude-helpers
```

## Good to know

- **Your code goes to OpenAI**, under your Codex login, and counts towards your Codex usage. Codex can read any file it finds useful, including untracked ones such as notes or `.env`. To keep a project out, say so in its `CLAUDE.md`.
- **Codex never commits.** Its sandbox lets it write in the project and the system's temp folder only, not in `.git`, and gives its commands no network. Approvals are switched off, so nothing can lift it out of there.
- **Your uncommitted work can stay where it is.** Each write job records the tree before and after, so Claude can show what Codex changed and take only that back. Files ignored by git, and changes inside submodules, are not recorded and cannot be undone.
- **Don't edit the project while Codex is writing in it.** Anything that changes between start and end counts as Codex's, so an undo would take your edits back too. To keep working, ask Claude to give Codex a separate git worktree.
- **One writer at a time per working tree.** A second job is refused until the first is done.
- **Model and effort** come from your Codex settings unless you ask for something else.
- **What it keeps** is in `~/.codex-teammate`: briefs, replies, and a copy of each project Codex has written in, without the files git ignores. It is removed when a job starts and the last one was more than 14 days ago; delete the folder to remove it sooner. The first job in a large project takes a little longer to start, because of that copy.
- **On Windows**, a program Codex starts and forgets, such as a dev server, can go on running after the job. Codex is told to stop what it starts.

## The script

`node scripts/codex.mjs --help` lists the commands: `doctor`, `start`, `wait`, `stop`, `undo`, `jobs`. Start with `doctor` when something doesn't work.

Run the tests with `node --test` in this folder. They use a stand-in for Codex, so they cost nothing.
