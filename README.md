# claude-helpers

Personal helpers for [Claude Code](https://claude.com/claude-code), packaged as a plugin marketplace.

| Plugin | What it does |
|---|---|
| [codex-teammate](codex-teammate/README.md) | Lets Claude work with the Codex CLI as a teammate: hand it coding jobs, have it review changes, ask it for a second opinion. |

## Install

In Claude Code:

```
/plugin marketplace add kweery/claude-helpers
/plugin install codex-teammate@claude-helpers
```

Each plugin's own README says what else it needs and what to know before you use it.

To get a newer version later, in a terminal:

```
claude plugin marketplace update claude-helpers
claude plugin update codex-teammate@claude-helpers
```

## Work on it

Add your local copy instead of the GitHub one: `/plugin marketplace add <path to this folder>`.

```
.claude-plugin/marketplace.json    the list of plugins
<plugin>/.claude-plugin/           the plugin's name, description and version
<plugin>/skills/                   what Claude reads
<plugin>/scripts/                  what the skills run
<plugin>/tests/                    run with `node --test` in the plugin's folder
```

`claude plugin validate .` checks the marketplace, `claude plugin validate <plugin>` a plugin.
