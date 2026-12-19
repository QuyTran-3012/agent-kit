# agent-kit

This repository contains the agent-kit CLI and distributable kit content. The CLI installs and maintains selected skills, rules, hooks, memory, routing, and project state.

## Development commands

- Run tests: `npm test`
- Check the commit secret hook: `bash hooks/test-block-secrets-on-commit.sh`
- Validate kit content: `node cli/agent-kit.mjs validate --kit .`
- Scan for private data: `node scripts/privacy-scan.mjs --all`

## Repository rules

- Only add content to `skills/` when its license permits redistribution, and include the license.
- Do not add personal data, secrets, machine-specific paths, or private SSH aliases.
- The repository's `.claude/skills/` directory contains maintenance skills and must never be included in the catalog.
- Keep code comments and repository instructions in English.
