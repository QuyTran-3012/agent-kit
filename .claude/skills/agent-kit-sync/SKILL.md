---
name: agent-kit-sync
description: Check pinned skill sources and review selected updates in the kit.
---

# Check and sync kit sources

Run only in the kit owner's development clone, never in `~/.agent-kit`. Start with a clean tree. Do not push or create a tag without the owner's separate approval.

Run `agent-kit kit-check` first, then review the reported source states:

- `up-to-date`: the pinned source matches.
- `newer`: a source update is available for review.
- `network`: the source could not be reached or read.
- `forbidden-or-missing`: access may be denied or the source may be unavailable; a 404 alone does not prove deletion.
- `rate-limited`: the source API limited the request.
- `moved`: the source reports a new location; verify it before changing provenance.
- `gone-confirmed`: the source was explicitly confirmed gone.

Never archive automatically from a network, permission, rate-limit, move, or single 404 result. Archive only after confirming the source is gone and explicitly selecting the item for confirmation.

Run `agent-kit kit-sync <ID…>` only for selected IDs. Review every proposed change. For a skill with local modifications, inspect the displayed diff and resolve it with human review; keep the stored copy when the base or merge is uncertain. Remote skills update only their pinned commit. Do not accept an update that fails privacy or identity checks.
