---
name: review
description: Use when the user wants Codex to review code, a branch, a commit or uncommitted changes ("Codex review", "have Codex check this", "get a second reviewer"), or when you have finished a substantial or risky change of your own and it should be checked by someone who did not write it.
---

# Have Codex review a change

A reviewer is most useful when it did not write the code. Codex reviews your changes; you review Codex's (see `codex-teammate:delegate`).

If the project's instructions forbid sharing its code with other AI services, do not use Codex; tell the user.

## Start and wait

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" start --mode review --dir "<project>" --uncommitted
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" wait --job <job>
```

Run `wait` with `run_in_background: true`; you are told when it ends, also after your turn is over. Where that is not possible, run it in the foreground with `--max-s 570` and a timeout of 600000, and repeat while the status is `running`.

Pick one target: `--uncommitted`, `--base <branch>` (this branch against its base) or `--commit <sha>`.

- **General review:** leave out `--brief`. Codex uses its built-in review.
- **Focused review:** add `--brief <file>`, saved outside the repo so it does not become part of the change. Say what to look for and what the change is meant to do ("callers may retry; is this safe to run twice?"). Give facts and intent, not your own verdict, or you get your own opinion back. The script already asks for defects this change introduces, with severity, file and line, and no style remarks.

`--uncommitted` covers every changed and untracked file. Run `git status` first; when some of them have nothing to do with the change, write a focused review that names the files to look at and the ones to leave alone.

Codex only reads. Always go through the script, never `codex` directly: the script keeps Codex inside its sandbox.

## Use the findings

1. Check each finding against the code before acting. Reproduce it where you can. Codex can be wrong, and so can you.
2. Fix the real ones. For a finding you reject, be able to say why in one sentence.
3. Unsure? Ask in the same session: `start --continue <job> --brief <file>`.
4. After fixing something serious, start one new review: fresh eyes, not the same session. Stop when only matters of taste are left.

Tell the user what Codex found, what you fixed, and what you rejected and why. If the review failed to run, say that; it is not a clean review.
