---
name: delegate
description: Use when another AI should write or change code - the user says "let Codex do it", "have Antigravity build this", "give this to Gemini", "use agy", "hand this to a teammate" - or when a larger, well-defined piece of work can be built by a second pair of hands while you do something else. Also use to continue or take back work a teammate did.
---

# Hand a teammate a coding job

The teammate writes, you brief it, run what it cannot, and check the result. You stay responsible for what the user gets.

Good jobs have a clear end you can check: a feature with known behaviour, a bug with a reproduction, a mechanical change across files. Do small edits yourself, since briefing takes longer, unless the user asked for a teammate. Settle open design questions first, with the user or with `ai-teammates:consult`.

If the project's instructions forbid sharing its code with other AI services, use no teammate; tell the user.

**Every call goes through the script below, never `codex` or `agy` directly.** The script keeps a teammate inside its sandbox even when the user's own settings would let it out, and records what it changed so it can be undone.

## 1. Who

| `--with` | Whose | Good to know |
|---|---|---|
| `codex` | OpenAI's Codex CLI | On Windows its sandbox often stops test runners, so expect to run the tests for it. |
| `antigravity` | Google's Antigravity CLI (`agy`), Gemini and some other models | Usually runs the tests itself. |

The user's choice counts, in this conversation or in `CLAUDE.md`. Otherwise use `codex`. Just start; when that fails because it is not installed or logged in, or it keeps failing, use the other one and say so. (`node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" doctor` checks both.)

One writer at a time in a working tree, whoever it is. For two at once, give each its own git worktree as `--dir`.

## 2. Brief

A teammate sees the project but not this conversation. Write the brief to a file outside the repo with the Write tool:

- **Goal:** what must be true at the end, and why.
- **Where:** the files to start from, and code whose style to follow.
- **Behaviour:** examples with exact results, edge cases, what must keep working.
- **Limits:** what to leave alone. A teammate can read everything in the folder, untracked notes included.
- **Done when:** the commands that must pass.

The script adds the working rules itself: no git changes, which files already hold uncommitted work that is not the teammate's, how to ask for help.

## 3. Start and wait

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" start --with codex --mode write --dir "<project>" --brief "<brief file>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" wait --job <job>
```

Run `wait` with `run_in_background: true`; you are told when it ends, also after your turn is over. Where that is not possible, run it in the foreground with `--max-s 570` and a timeout of 600000, and repeat while the status is `running`. A job survives a cut-off wait: `wait` again, or find it with `jobs --dir "<project>"`.

While a teammate writes, nobody else should edit files in that tree: every change made in that time is counted as the teammate's, and `undo` would take it back. Tell the user so when you start the job. Read, plan, or work elsewhere yourself.

A teammate runs on the user's own model settings. Only when the user asks for something else, now or in `CLAUDE.md`, pass `--model <name>`, `--effort <level>` or both. Look the names up; do not guess them:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" models --with antigravity
```

"Gemini Carbon on high" becomes `--model gemini-4-carbon --effort high`. When the list does not have what they asked for, don't start: say what it does have. The names fit one teammate only, so leave them out when you have to use the other one. A continued job keeps both; a new `--model` alone drops the earlier effort.

## 4. Act on the result

`status` and `signal` say how it went, `reply` is the teammate's report (cut after 20,000 characters; `replyFile` has all of it).

| Result | What you do |
|---|---|
| `done`, `signal: null` | Check it (step 5). |
| `signal: help` | The code is written, but the sandbox stopped a check. Read the diff first: the listed commands run the teammate's code outside its sandbox. Then run them. All pass: finish step 5 yourself. Something fails or is left to do: continue with the output. |
| `signal: question` | Answer from what you know, or ask the user when it is theirs to decide. Then continue. |
| `signal: blocked` | Fix the cause and continue, or do the job yourself. |
| `failed`, `timed-out` | Read `reason`, and look at `changed`: half a job may be there. Continue it, or `undo` and do it yourself. Tell the user. |
| `lost` | The computer restarted or the job's process was killed. Run `stop --job <job>`: it ends whatever is left and records what changed. Edits the user made since then are counted too, so sort those out before you undo anything. |

Continue in the same session, so the teammate keeps everything it learned:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" start --continue <job> --brief "<file with the results or the answer>"
```

Give it the exact command and the real output. When the same problem is still there after two continuations, take over and say so.

## 5. Check it

A teammate's report is a claim; you need evidence.

1. Read the whole diff: run the command in `diff`, or `diffAll` for everything since the first job when you continued one. (`earlierDiffs` instead means someone else edited in between: read each.) It shows the teammate's changes only, also in files that already held uncommitted work. Files under `unclear` were ignored by git before the job, so nobody knows who wrote them; look at them yourself.
2. Run the tests and the build yourself, outside the sandbox.
3. Send real problems back with `--continue`, so the one who wrote the code fixes it. Fix a one-line slip yourself.

`undo --job <job>` takes back that job's changes and keeps everything that was there before. Undo the newest job first. When `changed` lists a file the reply does not explain, ask the user whether they edited it before you undo. It refuses when that would lose someone's later edits; use `--force` only when the user agrees to lose those edits.

## 6. Tell the user

Say who wrote what, what you ran and what it showed, what you decided for the user in the brief, and anything still open. Leave the changes uncommitted unless the user asked for a commit.
