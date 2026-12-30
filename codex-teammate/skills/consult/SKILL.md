---
name: consult
description: Use when a second opinion from Codex would help - the user says "ask Codex", "what does Codex think", "get another view" - or when you are stuck: two attempts at the same bug have failed, the cause is unclear, or a design choice is hard to reverse and you are not sure.
---

# Ask Codex for its view

Codex reads the project, thinks it through on its own and answers. It changes nothing.

If the project's instructions forbid sharing its code with other AI services, do not use Codex; tell the user.

## Ask

Write the question to a file outside the repo with the Write tool, then:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" start --mode read --dir "<project>" --brief "<question file>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/codex.mjs" wait --job <job>
```

Run `wait` with `run_in_background: true`, and go on with other work or end your turn; you are told when it ends. Where that is not possible, run it in the foreground with `--max-s 570` and a timeout of 600000, and repeat while the status is `running`.

Always go through the script, never `codex` directly: the script keeps Codex inside its sandbox.

A question that gets a useful answer has:

- **The question**, and what you will decide with the answer.
- **What you know:** exact errors, commands and output, the files involved. Check that it is still true when you send it.
- **What you tried,** and what happened.
- **For a choice:** the options and constraints, without saying which one you prefer. An independent view is the point.
- **What to leave alone:** Codex can read everything in the folder, untracked notes included.

Ask a follow-up in the same session: `start --continue <job> --brief <file>`. To have Codex build what you agreed on, continue with `--mode write` and follow `codex-teammate:delegate` from its step 2.

## Use the answer

Check the claims you will rely on: open the file it cites, run the experiment it suggests. Where you and Codex disagree, find the fact that settles it. If nothing does, give the user both views and your recommendation.

Tell the user you asked Codex, what it said, and what you decided.
