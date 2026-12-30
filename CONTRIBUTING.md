# Contributing

Contributions are welcome: bug reports, ideas, fixes, better texts, and new plugins. For anything larger than a small fix, open an issue first, so you don't do work that won't fit.

## How changes get in

- `test` is where all changes go. **Open your pull request against `test`**, not `main`.
- `main` is what people install. The maintainer moves `test` to `main` when it is ready.

Nobody pushes to either branch directly, and @kweery approves and merges every pull request.

1. Fork the repository and make a branch from `test`.
2. Make your change. Keep a pull request to one subject.
3. Run the checks below.
4. Open the pull request against `test` and say what it changes and why.

GitHub then runs the tests on Windows, Linux and macOS. For a pull request from a fork they start once the maintainer has looked at it.

## Checks

You need Node 20+, git and [Claude Code](https://claude.com/claude-code).

```
cd ai-teammates
node --test
cd ..
claude plugin validate .
claude plugin validate ai-teammates
```

The tests use stand-ins for Codex and Antigravity, so they need no login and cost nothing. If you changed how the plugin works with one of the real tools, try it with that tool too, and say in the pull request on which system you did.

## What to keep in mind

- Add a test for a fix or a new feature.
- Update the README in the same pull request when it says something that is no longer true.
- Raise `version` in `<plugin>/.claude-plugin/plugin.json` when a plugin changes. Installed copies update only then.
- The scripts have no dependencies and run on Windows, Linux and macOS. Please keep it that way.
- This repository is public: no private paths, addresses, keys, or names of employers or clients, also not in tests or logs you paste.

Be kind and stick to the subject. By contributing you agree that your work is published under the [MIT license](LICENSE).

Found a security problem? Don't open an issue; see [SECURITY.md](SECURITY.md).
