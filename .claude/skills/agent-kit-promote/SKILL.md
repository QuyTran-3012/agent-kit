---
name: agent-kit-promote
description: Review selected lessons from a project before adding them to kit memory.
---

# Promote a project lesson

Run only in the kit owner's development clone, never in `~/.agent-kit`. Confirm the kit tree is clean first. Do not push or create a tag without the owner's separate approval.

Use `agent-kit kit-promote --from <project-path> --list` to read and list dated lessons from the project's `memory.md`. The project is a read-only source. Ask the owner which listed lesson numbers to promote, then run `agent-kit kit-promote --from <project-path> <number…>`.

The command checks selected lessons for private data before writing. If the privacy check blocks the selection, do not bypass it or copy the lesson manually; clean or redact it and review again. Selected lessons are added to the kit's `memory/template.md`. Never edit the source project.
