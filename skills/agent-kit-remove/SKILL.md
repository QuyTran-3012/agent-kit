---
name: agent-kit-remove
description: Remove kit items from a project. Use when the user asks in Vietnamese or English to remove, uninstall, or clean up project skills or tools.
---

# Remove Project Items

Use this skill when the user asks to remove an item from the current project.

## Choose Items

When the user gives no item or pack arguments, run `agent-kit list --json`. Group installed items by pack, then by kind (Skill, CLI), and number the choices continuously. Include each item's `when` description and license. Show global and local items separately from project items. Let the user choose packs, individual numbers, or a mixture. Translate choices to IDs or pack names accepted by the CLI.

When the user supplies item or pack arguments, use them directly and skip the selection step.

## Preview and Apply

Run `agent-kit remove <items> --dry-run --json`. Present files that will be deleted, files that will be kept, and the reason each file is kept. Explain that core items cannot be removed. Ask the user to approve the proposed changes. After approval, rerun the same command with `--plan <planId>` from the preview and report the result for each agent.

If the CLI is missing, offer `/agent-kit-doctor`. Do not write managed files directly, and never write to `~/.agent-kit`.

In Codex, invoke this skill with `$agent-kit-remove`.
