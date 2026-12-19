# Ma trận agent (v0.1.0)

Kit ghi những gì vào project cho từng agent. Kiểm bằng `agent-kit doctor`.

| Thành phần | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Rule chung | `AGENTS.md` (qua `@AGENTS.md` trong `CLAUDE.md`) | `AGENTS.md` | `AGENTS.md` |
| Rule riêng agent | `CLAUDE.md` (khối `claude`) | không có | không có |
| Bộ nhớ | `memory.md` (qua `@memory.md`) | đọc tay theo `AGENTS.md` | đọc tay theo `AGENTS.md` |
| Skill | `.claude/skills/` | `.agents/skills` (symlink, junction hoặc bản sao) | `.agents/skills` |
| Hook chặn secret | `.claude/hooks/*.sh` + quyền trong `.claude/settings.json` | Git hook `.githooks/pre-commit` | Git hook `.githooks/pre-commit` |
| Điều hướng skill | `.agent-kit/ROUTER.md` | `.agent-kit/ROUTER.md` | `.agent-kit/ROUTER.md` |
| Gọi skill core | `/agent-kit-add` | `$agent-kit-add` | theo giao diện agent |

Ghi chú:

- Hook Git chạy cho cả ba agent vì nó nằm ở lúc commit, không phụ thuộc agent.
- Claude Code chỉ nạp `settings.json` khi khởi động ở thư mục gốc project.
- Trạng thái riêng từng máy nằm trong `.agent-kit/local.json` và bị `.gitignore`, không vào Git.
- v0.1.0 chỉ có pack `core`; plugin, MCP và skill từ xa có từ v0.2.0.
