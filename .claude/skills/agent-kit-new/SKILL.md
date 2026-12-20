---
name: agent-kit-new
description: Add a verified skill source to the kit catalog and a selected pack.
---

# Add a skill to the kit

Run this workflow only in the kit owner's development clone, never in `~/.agent-kit`. Check that the kit tree is clean before starting. Do not push or create a tag without the owner's separate approval.

Accept one of three inputs:

- A GitHub link: inspect the repository, skill path, name, license, agents, and accompanying files.
- A keyword: use `find-skills` to find candidate sources, then verify the chosen repository and path.
- A local project path: inspect the skill directory and its license without changing the source project.

Ask which pack to use, when the skill should be used, and which agents it supports. Check for an existing catalog name before adding it. A redistributable license allows a `skill` copy under `skills/<name>/` with its license and notice. Missing or unclear licensing means `remote-skill`, with only repository, path, and pinned commit stored in the kit. If source or license verification is incomplete, keep the item pending and out of packs.

When no source exists, create a new skill with `superpowers:writing-skills`, then review its content and license status. Do not invent source metadata.

Run `agent-kit kit-add <link|keyword|path> --pack <pack> --when "<description>"` with the selected agent list. Review the plan and files before proceeding.
