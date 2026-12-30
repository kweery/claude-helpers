---
name: delegate
description: Use when Codex should write or change code - the user says "let Codex do it", "use Codex", "work with Codex as a teammate", "hand this to Codex" - or when a well-defined piece of work can be built by a second pair of hands while you do something else. Also use to continue or take back work Codex did.
---

# Hand Codex a coding job

Codex writes, you brief it, run what it cannot, and check the result. You stay responsible for what the user gets.

Good jobs have a clear end you can check: a feature with known behaviour, a bug with a reproduction, a mechanical change across files. Do small edits yourself; briefing takes longer. Settle open design questions first, with the user or with `codex-teammate:consult`.

If the project's instructions forbid sharing its code with other AI services, do not use Codex; tell the user.

**Every Codex call goes through the script below, never `codex` directly.** The script keeps Codex inside its sandbox even when the user's own Codex settings would let it out, and records what Codex changed so it can be undone.

## 1. Brief

Codex sees the project but not this conversation. Write the brief to a file outside the repo with the Write tool:

- **Goal:** what must be true at the end, and why.
- **Where:** the files to start from, and code whose style to follow.
- **Behaviour:** examples with exact results, edge cases, what must keep working.
- **Limits:** what to leave alone. Codex can read everything in the folder, untracked notes included.
- **Done when:** the commands that must pass.

The script adds the working rules itself: no git changes, whose uncommitted work is whose, how to ask for help.

## 2. Start and wait

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" start --mode write --dir "<project>" --brief "<brief file>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" wait --job <job>
```

Run `wait` with `run_in_background: true`; you are told when it ends, also after your turn is over. Where that is not possible, run it in the foreground with `--max-s 570` and a timeout of 600000, and repeat while the status is `running`. A job survives a cut-off wait: `wait` again, or find it with `jobs --dir "<project>"`.

While Codex writes, nobody else should edit files in that tree: every change made in that time is counted as Codex's, and `undo` would take it back. Tell the user so when you start the job. Read, plan, or work elsewhere yourself. To write code at the same time, give Codex its own git worktree as `--dir`.

Codex runs on the user's own model settings. Pass `--model` or `--effort` only when the user asks.

## 3. Act on the result

| Result | What you do |
|---|---|
| `done`, `signal: null` | Check it (step 4). |
| `signal: help` | The code is written, but the sandbox stopped a check. Read the diff first: the listed commands run Codex's code outside its sandbox. Then run them. All pass: finish step 4 yourself. Something fails or is left to do: continue with the output. |
| `signal: question` | Answer from what you know, or ask the user when it is theirs to decide. Then continue. |
| `signal: blocked` | Fix the cause and continue, or do the job yourself. |
| `failed`, `timed-out` | Read `reason`, and look at `changed`: Codex may have left half a job. Continue it, or `undo` and do it yourself. Tell the user. |
| `lost` | The computer restarted or the job's process was killed. Run `stop --job <job>`: it ends whatever is left and records what changed. Edits the user made since then are counted too, so sort those out before you undo anything. |

Continue in the same session, so Codex keeps everything it learned:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" start --continue <job> --brief "<file with the results or the answer>"
```

Give it the exact command and the real output. When the same problem is still there after two continuations, take over and say so.

## 4. Check it

Codex's report is a claim; you need evidence.

1. Read the whole diff: run the command in `diff`, or `diffAll` for everything since the first job when you continued one. (`earlierDiffs` instead means someone else edited in between: read each.) It shows Codex's changes only, also in files that already held uncommitted work. Files under `unclear` were ignored by git before the job, so nobody knows who wrote them; look at them yourself.
2. Run the tests and the build yourself, outside the sandbox.
3. Send real problems back with `--continue`, so the one who wrote the code fixes it. Fix a one-line slip yourself.

`undo --job <job>` takes back that job's changes and keeps everything that was there before. Undo the newest job first. When `changed` lists a file Codex's reply does not explain, ask the user whether they edited it before you undo. It refuses when that would lose someone's later edits; use `--force` only when the user agrees to lose those edits.

## 5. Tell the user

Say what Codex wrote, what you ran and what it showed, and anything still open. Leave the changes uncommitted unless the user asked for a commit.
