# Ma trận agent (v0.3.0)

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
- v0.2.0 thêm plugin, MCP (Claude, Codex, Antigravity), self-update, export, diff, check và update.

## Phiên bản đã chạy thử (2026-12-20, Ubuntu)

| Agent | Phiên bản | Lệnh dò plugin | Trường dùng |
|---|---|---|---|
| Claude Code | 2.1.332 | `claude plugin list --json` (mảng) | `id` (`tên@marketplace`), `version`, `scope`, `enabled`, `projectPath` |
| Codex CLI | 0.171.0 | `codex plugin list --json` (`installed[]`, `available[]`) | `pluginId`, `name`, `marketplaceName`, `version`, `installed`, `enabled`, `installPolicy`, `authPolicy` |
| Antigravity CLI | 1.6.0 | `agy plugin list --json` (mảng, rỗng khi chưa cài) | chưa quan sát được trường nào; coi định dạng là chưa xác minh |

Fixture đã xóa đường dẫn máy nằm ở `cli/test/fixtures/agents/`.
