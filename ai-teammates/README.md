# ai-teammates

Lets Claude Code work with other AI coding tools as teammates: OpenAI's [Codex CLI](https://github.com/openai/codex) and Google's [Antigravity CLI](https://antigravity.google/docs/cli/headless) (`agy`). Claude uses them when you ask, or by itself when a second pair of hands or eyes helps.

| Skill | What it does |
|---|---|
| `/ai-teammates:delegate` | A teammate writes code. Claude briefs it, runs what its sandbox can't, and checks the result. |
| `/ai-teammates:review` | One or both review uncommitted changes, a branch or a commit. They can only read. |
| `/ai-teammates:consult` | One or both give a second opinion on a bug or a design. They can only read. |

You can also just say it: "let Codex build this", "ask Antigravity why this fails", "have both review my branch". If you don't say who, Claude takes Codex when it is there. To change that, put a line in your `CLAUDE.md`, such as "Use Antigravity for coding jobs".

## Model and effort

Each teammate uses the model and effort from your own settings for that tool, unless you say otherwise: "let Codex do this with effort low", "ask Gemini Carbon on high", "which models does Antigravity have?". If a model or level isn't available, Claude tells you what is. A continued job keeps the choice. For a standing choice, put it in your `CLAUDE.md`, such as "Codex reviews with effort high".

## Install

You need Node 20+, git, and at least one of the two:

- **Codex:** `npm install -g @openai/codex`, then `codex login`.
- **Antigravity:** see its [install page](https://antigravity.google/docs/install), then `agy login`.

In Claude Code:

```
/plugin marketplace add kweery/claude-helpers
/plugin install ai-teammates@claude-helpers
```

## Where it works

| | Windows | Linux | macOS |
|---|---|---|---|
| The plugin's own tests | pass | pass | not run yet |
| With the real Codex | tried | not tried yet | not tried yet |
| With the real Antigravity | tried | not tried yet | not tried yet |

Antigravity's sandbox needs Windows 11 24H2 or newer, or a Linux that allows user namespaces. Without it, Antigravity is refused every command and can only read and edit files.

## Good to know

- **Your code goes to OpenAI or Google**, under your own login, and counts towards your usage there. A teammate can read any file in the project, including untracked ones such as notes or `.env`. To keep a project out, say so in its `CLAUDE.md`.
- **They stay in their sandbox.** They can write in the project and in the system's temp and cache folders, not in `.git`, and their commands have no network. For questions and reviews the project is read-only. What would need your approval is refused. One exception: commands, folders and websites you once chose to "always allow" in Antigravity itself stay allowed in these jobs too, and such a command can run outside the sandbox. `/permissions` in `agy` lists them.
- **They don't commit or push.** `.git` is read-only for them, and Antigravity is refused `git commit` and `git push` even if you once always-allowed them.
- **Your uncommitted work can stay where it is.** Each write job records the tree before and after, so Claude can show what the teammate changed and take only that back. Files ignored by git, and changes inside submodules, are not recorded and cannot be undone.
- **Don't edit the project while a teammate is writing in it.** Anything that changes between start and end counts as the teammate's, so an undo would take your edits back too. To keep working, ask Claude to give it a separate git worktree.
- **One writer at a time per working tree.** A second job is refused until the first is done. Reviews and questions can run side by side.
- **What it keeps** is in `~/.ai-teammates`: briefs, replies, and a copy of each project a teammate has written in, without the files git ignores. It is removed when a job starts and the last one was more than 14 days ago; delete the folder to remove it sooner. The first job in a large project takes a little longer to start, because of that copy. Codex and Antigravity also keep each session in their own history.
- **Antigravity does not update itself during a job.** It does when you use it yourself, or with `agy update`.
- **On Windows**, a program a teammate starts and forgets, such as a dev server, can go on running after the job. They are told to stop what they start.
- **Google allows this use** of an Antigravity account: running the unmodified CLI "as a tool or subagent from another harness" ([FAQ](https://antigravity.google/docs/faq), read in December 2026).

## The script

`node scripts/teammate.mjs --help` lists the commands: `doctor`, `models`, `start`, `wait`, `stop`, `undo`, `jobs`. Start with `doctor` when something doesn't work. To add another teammate, describe its CLI in `scripts/teammates.mjs`.

Run the tests with `node --test` in this folder. They use stand-ins for both tools, so they cost nothing. GitHub runs them on Windows, Linux and macOS for every pull request.
