---
name: agent-kit-doctor
description: Diagnose kit project setup and missing tools. Use when the user asks in Vietnamese or English to check, repair, or troubleshoot agent-kit.
---

# Diagnose Project Setup

Run `agent-kit doctor --json` and present the results grouped by agent. For missing files, suggest `agent-kit restore` or `agent-kit restore --repair <id>` when the reported item supports repair. Preview with `--dry-run --json` first, then apply the approved change by rerunning with `--plan <planId>`.

For each missing tool, explain what it is needed for and ask separately before running `agent-kit doctor --install <id>`. Do not install without approval. Never sign in on the user's behalf or grant trust permissions.

Do not write managed files directly, and never write to `~/.agent-kit`.

In Codex, invoke this skill with `$agent-kit-doctor`.
