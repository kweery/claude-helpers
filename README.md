# claude-helpers

Personal helpers for [Claude Code](https://claude.com/claude-code), packaged as a plugin marketplace.

| Plugin | What it does |
|---|---|
| [ai-teammates](ai-teammates/README.md) | Lets Claude work with other AI coding tools, Codex and Antigravity, as teammates: hand them coding jobs, have them review changes, ask them for a second opinion. |

## Install

In Claude Code:

```
/plugin marketplace add kweery/claude-helpers
/plugin install ai-teammates@claude-helpers
```

Each plugin's own README says what else it needs and what to know before you use it.

To get a newer version later, in a terminal:

```
claude plugin marketplace update claude-helpers
claude plugin update ai-teammates@claude-helpers
```

## Work on it

Add your local copy instead of the GitHub one: `/plugin marketplace add <path to this folder>`.

```
.claude-plugin/marketplace.json    the list of plugins
<plugin>/.claude-plugin/           the plugin's name, description and version
<plugin>/skills/                   what Claude reads
<plugin>/scripts/                  what the skills run
<plugin>/tests/                    run with `node --test` in the plugin's folder
.github/workflows/                 runs the tests on Windows, Linux and macOS
```

`claude plugin validate .` checks the marketplace, `claude plugin validate <plugin>` a plugin.

## Contribute

Contributions are welcome. Open pull requests against `test`; [CONTRIBUTING.md](CONTRIBUTING.md) says how. Report security problems [privately](SECURITY.md).

## License

[MIT](LICENSE)
