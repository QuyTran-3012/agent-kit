<div align="center">

# agent-kit

**One curated set of skills, rules, hooks and memory for Claude Code, Codex and Antigravity**

*Choose packs, preview every change, commit the result, restore it on the next clone.*

[![Release](https://img.shields.io/badge/release-v0.5.0-4f46e5?style=flat)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat&logo=nodedotjs&logoColor=white)](#requirements)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat)](LICENSE)
[![OS](https://img.shields.io/badge/OS-Linux_%7C_Windows-555555?style=flat)](#quick-start)
[![Agents](https://img.shields.io/badge/agents-Claude_Code_%7C_Codex_%7C_Antigravity-8A2BE2?style=flat)](#supported-agents)

[Overview](#overview) · [Supported agents](#supported-agents) · [Packs](#packs) · [Quick Start](#quick-start) · [Web UI](#web-ui) · [Documentation](#documentation)

`95 catalog items` · `17 packs` · `3 agents` · `no npm install`

**English** · [Tiếng Việt](README.vi.md)

</div>

![agent-kit Web UI: the skill list of a project, with filters by type and pack](docs/images/ui-skills.png)

---

## Overview

`agent-kit` installs and maintains a small, selected set of agent skills, rules, hooks, memory and routing files in a project. The project state is committed with the project, so a fresh clone can be restored to the same setup.

### Key capabilities

- **Pick by pack or by item.** Start with `core`, then add only what the project needs.
- **Preview first.** Every command that changes project files supports `--dry-run`.
- **Reproducible.** `.agent-kit/lock.json` records the selection and versions; `restore` brings them back.
- **Pinned sources.** Third-party skills are downloaded at a fixed commit, together with their upstream license.
- **Secret guard.** Claude Code hooks and a Git `pre-commit` hook check commits for secrets.
- **Doctor.** Finds missing tools and plugins, and installs a tool only when you ask for it.
- **Local Web UI.** The same project operations in a browser, without a build step.
- **Scriptable.** Every command supports `--json`.

---

## Supported agents

| What the kit writes | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Shared rules | `AGENTS.md`, imported by `CLAUDE.md` | `AGENTS.md` | `AGENTS.md` |
| Memory | `memory.md`, imported by `CLAUDE.md` | read as directed by `AGENTS.md` | read as directed by `AGENTS.md` |
| Skills | `.claude/skills/` | `.agents/skills` | `.agents/skills` |
| Secret guard | `.claude/hooks/` and permissions | Git `pre-commit` hook | Git `pre-commit` hook |
| Skill routing | `.agent-kit/ROUTER.md` | `.agent-kit/ROUTER.md` | `.agent-kit/ROUTER.md` |

`.agents/skills` is a symlink, a junction or a copy of `.claude/skills/`, depending on what the system allows. Details: [agent matrix](docs/agent-matrix.md) (Vietnamese).

---

## Packs

`core` is always included. All other packs are opt-in.

| Pack | Items | What it is for |
|---|---:|---|
| `core` | 15 | Base skills, project management skills, required tools and plugins |
| `architecture` | 4 | Architecture decisions, patterns and decision records |
| `backend` | 6 | API design, PostgreSQL, Prisma |
| `browser` | 8 | Browser automation and Chrome DevTools debugging |
| `cv` | 5 | Resumes and LinkedIn profiles |
| `delegate` | 4 | Delegate coding tasks to Codex or Antigravity |
| `engineering` | 6 | From specification to launch |
| `frontend` | 8 | UI skills and Vercel |
| `graph` | 4 | Knowledge graphs and architecture diagrams |
| `research` | 4 | Recent-topic research and Gemini Notebook |
| `speckit` | 10 | Spec-kit workflow |
| `video` | 11 | Video creation, rendering and analysis |
| `web-tooling` | 5 | Diagrams, browser automation, crawling |
| `mcp-browser` | 1 | Chrome DevTools MCP |
| `mcp-deploy` | 1 | Vercel MCP |
| `mcp-docs` | 1 | Context7 documentation MCP |
| `mcp-ui` | 1 | shadcn component MCP |

![Catalog screen listing each pack and its items](docs/images/ui-catalog.png)

---

## Quick Start

### Requirements

- Git
- Node.js 22 or later

### 1. Install

Linux (Bash). The installer clones the tag into `~/.agent-kit`, verifies `VERSION` and creates a user shim:

```bash
curl -fsSL https://raw.githubusercontent.com/QuyTran-3012/agent-kit/v0.5.0/install.sh | bash -s -- --version v0.5.0
```

Windows (PowerShell). Creates `~/.local/bin/agent-kit.cmd`:

```powershell
git clone --branch v0.5.0 https://github.com/QuyTran-3012/agent-kit.git "$HOME/.agent-kit"
if ($LASTEXITCODE -eq 0) { & "$HOME/.agent-kit/install.ps1" }
```

<details>
<summary>Other options (clone first, custom directory)</summary>

Clone the release and run its installer:

```bash
git clone --branch v0.5.0 https://github.com/QuyTran-3012/agent-kit.git "$HOME/.agent-kit" && bash "$HOME/.agent-kit/install.sh"
```

`install.sh` accepts `--dir <path>` and `install.ps1` accepts `-Dir <path>`. Both also read `AGENT_KIT_HOME`.

</details>

### 2. Or let your AI agent install it

Paste this into your agent:

```text
Install agent-kit v0.5.0 from https://github.com/QuyTran-3012/agent-kit following its README.
Then, in this project, run `agent-kit init --packs core --dry-run`, show me the planned changes,
and wait for my approval before running it without --dry-run.
```

### 3. Set up a project

Run these from the project root:

```sh
agent-kit init --packs core --dry-run   # preview
agent-kit init --packs core             # apply
agent-kit doctor --json                 # check the setup
```

### Everyday commands

```sh
agent-kit add frontend --dry-run        # add a pack or an item ID
agent-kit remove frontend               # remove it again
agent-kit list                          # what is available and installed
agent-kit restore                       # rebuild the setup after cloning
agent-kit check                         # look for a newer kit version
agent-kit diff                          # see what an update would change
agent-kit update                        # update the project
agent-kit self-update                   # update the CLI
```

---

## Web UI

```sh
agent-kit ui
```

Starts a local web UI on `127.0.0.1` (random port, one-time token in the URL fragment) and opens your browser. Pick a project folder, then init, add, remove and update with a preview before every change, run the doctor with an explicit confirmation before any install, and view the managed files. The interface is in Vietnamese.

| Option | Effect |
|---|---|
| `--root <dir>` | List the projects under a folder |
| `--port <n>` | Use a fixed port |
| `--no-open` | Do not open the browser |

Stop it with Ctrl+C. The UI only manages projects and never edits the kit catalog.

![Projects screen with one initialized project and one new project](docs/images/ui-projects.png)

---

## Documentation

- [Agent matrix](docs/agent-matrix.md): what is written for each agent (Vietnamese)
- [Skill notes](docs/skills/): one short page per skill
- [Maintainer guide](docs/maintainers.md): catalog maintenance and releases (Vietnamese)
- [Changelog](CHANGELOG.md)

---

## License

[MIT](LICENSE). Third-party skills keep their own licenses, which are installed next to them.
