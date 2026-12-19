---
name: agent-kit-add
description: Add kit items to a project. Use when the user asks in Vietnamese or English to add, install, or set up skills or tools in this project.
---

# Add Project Items

Use this skill when the user asks to add an item to the current project.

## Choose Items

When the user gives no item or pack arguments, run `agent-kit list --json`. Group items that are not installed by pack, then by kind (Skill, CLI). Number the choices continuously. For every line include its `when` description and license. Mark pack suggestions with ⭐. Show global and local items in separate groups from items available for this project. Let the user choose packs, individual numbers, or a mixture. Translate choices to the IDs or pack names accepted by the CLI.

When the user supplies item or pack arguments, use them directly and skip the selection step.

## Preview and Apply

Run `agent-kit add <items> --dry-run --json`. Present files to create, required and optional dependencies, and conflicts in plain language. Ask the user to approve the proposed changes. After approval, rerun the same command with `--plan <planId>` from the preview and report the result for each agent.

If the CLI is missing, offer `/agent-kit-doctor`. Do not install it yourself. Do not write managed files directly, and never write to `~/.agent-kit`.

In Codex, invoke this skill with `$agent-kit-add`.
