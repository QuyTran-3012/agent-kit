---
name: agent-kit-update
description: Check for new kit releases and review project updates before applying them.
---

# Update agent-kit Projects

Use this skill when the user asks to check for or apply an agent-kit update.

## Check the Installed Kit

Run `agent-kit check --json` in the current project. Read the installed kit version and the latest stable release tag from the result. Explain whether a newer release is available. If the installed kit is behind the latest stable tag, propose `agent-kit self-update` so the CLI can read that release. Do not run it until the user approves changing the installed kit. If approved, run `agent-kit self-update` and report its result. If it cannot reach the release source, explain that and continue only with the available local kit information.

## Review the Project Update

Run `agent-kit diff --json` after the installed kit is current, or when no newer kit release is available. Present the target version and SHA, then summarize the changes to add, edit, delete, keep, and any conflicts. This compares the project with the selected kit version; it does not verify the origin of individual skills.

Ask the user to approve applying the reviewed project changes. Do not update before approval. After approval, run `agent-kit update --plan <planId> --json` using the `planId` returned by the reviewed diff, and report the result and remaining conflicts. If the plan is rejected as stale, run diff again and present the new plan for approval.

Never edit managed project files or kit files directly. Do not write to `~/.agent-kit` except through an approved `agent-kit self-update`.

In Codex, invoke this skill with `$agent-kit-update`.
