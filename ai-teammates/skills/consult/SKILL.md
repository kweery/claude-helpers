---
name: consult
description: Use when a second opinion from another AI would help - the user says "ask Codex", "what does Antigravity think", "ask Gemini", "ask agy", "ask both", "get another view" - or asks which models they have, or when you are stuck: two attempts at the same bug have failed, the cause is unclear, or a design choice is hard to reverse and you are not sure.
---

# Ask a teammate for its view

A teammate reads the project, thinks it through on its own and answers. It changes nothing.

If the project's instructions forbid sharing its code with other AI services, use no teammate; tell the user.

## Who

`--with codex` (OpenAI) or `--with antigravity` (Google's `agy`, Gemini and some other models). The user's choice counts, in this conversation or in `CLAUDE.md`. Otherwise use `codex`. Just start; when that fails because it is not installed or logged in, use the other and say so.

Ask both when the user wants it, or when the choice is hard to reverse. Give both the same question and start them at the same moment, so neither answer colours the other.

## Ask

Write the question to a file outside the repo with the Write tool, then:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" start --with codex --mode read --dir "<project>" --brief "<question file>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" wait --job <job>
```

Run `wait` with `run_in_background: true`, and go on with other work or end your turn; you are told when it ends. Where that is not possible, run it in the foreground with `--max-s 570` and a timeout of 600000, and repeat while the status is `running`. With `status: done` the answer is in `reply`; otherwise `reason` says what went wrong.

It runs on the user's own model settings. Only when the user asks for something else, now or in `CLAUDE.md`, pass `--model <name>`, `--effort <level>` or both. Look them up, do not guess them: `node "${CLAUDE_PLUGIN_ROOT}/scripts/teammate.mjs" models --with <teammate>`. When the list does not have what they asked for, don't start: say what it does have. The names fit one teammate only, so leave them out when you have to use the other one.

Always go through the script, never `codex` or `agy` directly: the script keeps them inside their sandbox.

A question that gets a useful answer has:

- **The question**, and what you will decide with the answer.
- **What you know:** exact errors, commands and output, the files involved. Check that it is still true when you send it.
- **What you tried,** and what happened.
- **For a choice:** the options and constraints, without saying which one you prefer. An independent view is the point.
- **What to leave alone:** a teammate can read everything in the folder, untracked notes included.

Ask a follow-up in the same session: `start --continue <job> --brief <file>`. To have the same teammate build what you agreed on, continue with `--mode write` and follow `ai-teammates:delegate` from its step 3.

## Use the answer

Check the claims you will rely on: open the file it cites, run the experiment it suggests. Where you and a teammate disagree, or two teammates do, find the fact that settles it. If nothing does, give the user the views and your recommendation.

Tell the user whom you asked, what they said, and what you decided.
