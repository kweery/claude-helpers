# claude-helpers

A Claude Code plugin marketplace. This repository is public: no names of employers or clients, no private paths, addresses or keys.

## Keep the READMEs true

Update them in the same commit as the change they describe:

- `README.md`: when a plugin is added, renamed or removed, or when installing, updating or the folder layout changes.
- `<plugin>/README.md`: when a skill, command, requirement, limit or default of that plugin changes.

Read the README against the change before committing. Describe what is there now, not its history.

## When a plugin changes

- Raise `version` in `<plugin>/.claude-plugin/plugin.json`. Without that, installed copies do not update.
- Keep the description the same in `plugin.json`, `marketplace.json` and the table in `README.md`.
- Run `node --test` in the plugin's folder, then `claude plugin validate .` and `claude plugin validate <plugin>` here.
