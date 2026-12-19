# agent-kit

`agent-kit` installs and maintains a small, selected set of agent skills, rules, hooks, memory, and routing files in a project. Project state is kept with the project so it can be restored after cloning.

## Requirements

- Git
- Node.js 22 or later

## Install

Install the v0.2.0 release on Bash. The installer clones the tag into `~/.agent-kit`, verifies `VERSION`, and creates a user shim:

```bash
curl -fsSL https://raw.githubusercontent.com/QuyTran-3012/agent-kit/v0.2.0/install.sh | bash -s -- --version v0.2.0
```

Or clone the release and run its installer:

```bash
git clone --branch v0.2.0 https://github.com/QuyTran-3012/agent-kit.git "$HOME/.agent-kit" && bash "$HOME/.agent-kit/install.sh"
```

On PowerShell, clone the tag and run the installer to create `~/.local/bin/agent-kit.cmd`:

```powershell
git clone --branch v0.2.0 https://github.com/QuyTran-3012/agent-kit.git "$HOME/.agent-kit"
if ($LASTEXITCODE -eq 0) { & "$HOME/.agent-kit/install.ps1" }
```

## Use

Run these commands from the project root:

```sh
agent-kit init --packs core --dry-run
agent-kit init --packs core
agent-kit restore --dry-run
agent-kit restore
agent-kit doctor --json
```

Every command supports `--json`. Commands that change project files support `--dry-run`.
