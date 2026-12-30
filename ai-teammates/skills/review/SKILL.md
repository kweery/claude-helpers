---
name: review
description: Use when the user wants another AI to review code, a branch, a commit or uncommitted changes ("Codex review", "have Antigravity check this", "let agy or Gemini look at my branch", "have both review it", "get a second reviewer"), or when you have finished a substantial or risky change of your own and it should be checked by someone who did not write it.
---

# Have a teammate review a change

A reviewer is most useful when it did not write the code. A teammate reviews your changes; you review a teammate's (see `ai-teammates:delegate`), or let the other teammate do it.

If the project's instructions forbid sharing its code with other AI services, use no teammate; tell the user.

## Who

`--with codex` (OpenAI) or `--with antigravity` (Google's `agy`, Gemini and some other models). The user's choice counts, in this conversation or in `CLAUDE.md`. Otherwise use `codex`, or `antigravity` when Codex wrote the change. Just start; when that fails because it is not installed or logged in, use the other and say so.

Use both when the user asks for it, or when a mistake would be costly: security, money, data that cannot be restored. Reviews only read, so they can run side by side: two `start` calls, each returns at once with its own job, then one `wait` for each.

## Start and wait

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" start --with codex --mode review --dir "<project>" --uncommitted
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" wait --job <job>
```

Run `wait` with `run_in_background: true`; you are told when it ends, also after your turn is over. Where that is not possible, run it in the foreground with `--max-s 570` and a timeout of 600000, and repeat while the status is `running`. With `status: done` the findings are in `reply`; anything else is a review that did not happen, and `reason` says why.

It runs on the user's own model settings. Only when the user asks for something else, now or in `CLAUDE.md`, pass `--model <name>`, `--effort <level>` or both. Look them up, do not guess them: `node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" models --with <teammate>`. When the list does not have what they asked for, don't start: say what it does have. The names fit one teammate only, so leave them out when you have to use the other one.

Pick one target: `--uncommitted`, `--base <branch>` (this branch against its base) or `--commit <sha>`.

- **General review:** leave out `--brief`.
- **Focused review:** when you know what the change is meant to do, or what to look for, add `--brief <file>`, saved outside the repo so it does not become part of the change. Say both ("callers may retry; is this safe to run twice?"). Give facts and intent, not your own verdict, or you get your own opinion back. The script already asks for defects this change introduces, with severity, file and line, and no style remarks.

`--uncommitted` covers every changed and untracked file. Run `git status` first; when some of them have nothing to do with the change, write a focused review that names the files to look at and the ones to leave alone.

A reviewer only reads. Always go through the script, never `codex` or `agy` directly: the script keeps them inside their sandbox.

## Use the findings

1. Check each finding against the code before acting. Reproduce it where you can. A reviewer can be wrong, and so can you. What two of them found separately is likely real, but still check it.
2. Fix the real ones. For a finding you reject, be able to say why in one sentence.
3. Unsure? Ask in the same session: `start --continue <job> --brief <file>`.
4. After fixing something that would have hurt users, start one new review, by either teammate: fresh eyes, not the same session. Stop when only matters of taste are left.

Tell the user who found what, what you fixed, and what you rejected and why. If a review failed to run, say that; it is not a clean review.
