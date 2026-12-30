<div align="center">

# agent-kit

**Một bộ skill, rule, hook và bộ nhớ chọn lọc cho Claude Code, Codex và Antigravity**

*Chọn gói, xem trước mọi thay đổi, commit kết quả, khôi phục ở lần clone sau.*

[![Release](https://img.shields.io/badge/release-v0.5.0-4f46e5?style=flat)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat&logo=nodedotjs&logoColor=white)](#yêu-cầu)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat)](LICENSE)
[![OS](https://img.shields.io/badge/OS-Linux_%7C_Windows-555555?style=flat)](#bắt-đầu-nhanh)
[![Agents](https://img.shields.io/badge/agents-Claude_Code_%7C_Codex_%7C_Antigravity-8A2BE2?style=flat)](#agent-được-hỗ-trợ)

[Tổng quan](#tổng-quan) · [Agent được hỗ trợ](#agent-được-hỗ-trợ) · [Các gói](#các-gói) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Web UI](#web-ui) · [Tài liệu](#tài-liệu)

`95 mục trong catalog` · `17 gói` · `3 agent` · `không cần npm install`

[English](README.md) · **Tiếng Việt**

</div>

![Web UI của agent-kit: danh sách skill của một dự án, lọc theo loại và gói](docs/images/ui-skills.png)

---

## Tổng quan

`agent-kit` cài và duy trì một bộ nhỏ, chọn lọc gồm skill, rule, hook, bộ nhớ và file điều hướng cho dự án. Trạng thái dự án được commit cùng mã nguồn, nên clone mới vẫn khôi phục được đúng thiết lập.

### Tính năng chính

- **Chọn theo gói hoặc từng mục.** Bắt đầu với `core`, chỉ thêm thứ dự án cần.
- **Xem trước.** Mọi lệnh đổi file trong dự án đều có `--dry-run`.
- **Tái lập được.** `.agent-kit/lock.json` ghi lựa chọn và phiên bản; `restore` dựng lại.
- **Nguồn được ghim.** Skill của bên thứ ba được tải đúng commit đã ghim, kèm license của upstream.
- **Chặn secret.** Hook của Claude Code và hook Git `pre-commit` kiểm tra secret khi commit.
- **Doctor.** Tìm công cụ và plugin còn thiếu, chỉ cài công cụ khi bạn yêu cầu.
- **Web UI chạy tại máy.** Các thao tác dự án ngay trên trình duyệt, không cần bước build.
- **Dễ viết script.** Mọi lệnh đều có `--json`.

---

## Agent được hỗ trợ

| Kit ghi gì | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Rule chung | `AGENTS.md`, được `CLAUDE.md` import | `AGENTS.md` | `AGENTS.md` |
| Bộ nhớ | `memory.md`, được `CLAUDE.md` import | đọc theo chỉ dẫn trong `AGENTS.md` | đọc theo chỉ dẫn trong `AGENTS.md` |
| Skill | `.claude/skills/` | `.agents/skills` | `.agents/skills` |
| Chặn secret | `.claude/hooks/` và quyền | hook Git `pre-commit` | hook Git `pre-commit` |
| Điều hướng skill | `.agent-kit/ROUTER.md` | `.agent-kit/ROUTER.md` | `.agent-kit/ROUTER.md` |

`.agents/skills` là symlink, junction hoặc bản sao của `.claude/skills/`, tuỳ hệ thống cho phép. Chi tiết: [ma trận agent](docs/agent-matrix.md).

---

## Các gói

`core` luôn được cài. Các gói khác tự chọn.

| Gói | Số mục | Dùng để |
|---|---:|---|
| `core` | 15 | Skill nền, skill quản lý dự án, công cụ và plugin bắt buộc |
| `architecture` | 4 | Quyết định kiến trúc, pattern, ghi chép quyết định |
| `backend` | 6 | Thiết kế API, PostgreSQL, Prisma |
| `browser` | 8 | Tự động hoá trình duyệt, gỡ lỗi bằng Chrome DevTools |
| `cv` | 5 | CV và hồ sơ LinkedIn |
| `delegate` | 4 | Giao việc code cho Codex hoặc Antigravity |
| `engineering` | 6 | Từ đặc tả đến phát hành |
| `frontend` | 8 | Skill giao diện và Vercel |
| `graph` | 4 | Đồ thị tri thức và sơ đồ kiến trúc |
| `research` | 4 | Nghiên cứu chủ đề mới và Gemini Notebook |
| `speckit` | 10 | Quy trình Spec-kit |
| `video` | 11 | Tạo, render và phân tích video |
| `web-tooling` | 5 | Sơ đồ, tự động hoá trình duyệt, crawl web |
| `mcp-browser` | 1 | MCP Chrome DevTools |
| `mcp-deploy` | 1 | MCP Vercel |
| `mcp-docs` | 1 | MCP tài liệu Context7 |
| `mcp-ui` | 1 | MCP component shadcn |

![Màn hình Catalog liệt kê từng gói và thành phần](docs/images/ui-catalog.png)

---

## Bắt đầu nhanh

### Yêu cầu

- Git
- Node.js 22 trở lên

### 1. Cài đặt

Linux (Bash). Trình cài đặt clone tag vào `~/.agent-kit`, kiểm tra `VERSION` và tạo lệnh cho người dùng:

```bash
curl -fsSL https://raw.githubusercontent.com/QuyTran-3012/agent-kit/v0.5.0/install.sh | bash -s -- --version v0.5.0
```

Windows (PowerShell). Tạo `~/.local/bin/agent-kit.cmd`:

```powershell
git clone --branch v0.5.0 https://github.com/QuyTran-3012/agent-kit.git "$HOME/.agent-kit"
if ($LASTEXITCODE -eq 0) { & "$HOME/.agent-kit/install.ps1" }
```

<details>
<summary>Tuỳ chọn khác (clone trước, đổi thư mục cài)</summary>

Clone bản phát hành rồi chạy trình cài đặt:

```bash
git clone --branch v0.5.0 https://github.com/QuyTran-3012/agent-kit.git "$HOME/.agent-kit" && bash "$HOME/.agent-kit/install.sh"
```

`install.sh` nhận `--dir <path>`, `install.ps1` nhận `-Dir <path>`. Cả hai đều đọc `AGENT_KIT_HOME`.

</details>

### 2. Hoặc để AI agent cài giúp

Dán đoạn này cho agent:

```text
Cài agent-kit v0.5.0 từ https://github.com/QuyTran-3012/agent-kit theo README.
Sau đó, trong dự án này, chạy `agent-kit init --packs core --dry-run`, cho tôi xem các thay đổi,
và chờ tôi đồng ý rồi mới chạy không có --dry-run.
```

### 3. Thiết lập dự án

Chạy tại thư mục gốc của dự án:

```sh
agent-kit init --packs core --dry-run   # xem trước
agent-kit init --packs core             # áp dụng
agent-kit doctor --json                 # kiểm tra thiết lập
```

### Lệnh thường dùng

```sh
agent-kit add frontend --dry-run        # thêm một gói hoặc một ID
agent-kit remove frontend               # gỡ ra
agent-kit list                          # đang có gì, đã cài gì
agent-kit restore                       # dựng lại thiết lập sau khi clone
agent-kit check                         # tìm phiên bản kit mới
agent-kit diff                          # xem bản cập nhật sẽ đổi gì
agent-kit update                        # cập nhật dự án
agent-kit self-update                   # cập nhật CLI
```

---

## Web UI

```sh
agent-kit ui
```

Mở một web UI tại `127.0.0.1` (cổng ngẫu nhiên, token dùng một lần trong phần fragment của URL) và tự mở trình duyệt. Chọn thư mục dự án rồi init, thêm, gỡ, cập nhật với bước xem trước cho mọi thay đổi; chạy doctor, có xác nhận trước khi cài; và xem các file do kit quản lý.

| Tuỳ chọn | Tác dụng |
|---|---|
| `--root <dir>` | Liệt kê các dự án trong một thư mục |
| `--port <n>` | Cố định cổng |
| `--no-open` | Không tự mở trình duyệt |

Dừng bằng Ctrl+C. UI chỉ quản lý dự án, không sửa catalog của kit.

![Màn hình Projects với một dự án đã khởi tạo và một dự án mới](docs/images/ui-projects.png)

---

## Tài liệu

- [Ma trận agent](docs/agent-matrix.md): kit ghi gì cho từng agent
- [Ghi chú skill](docs/skills/): mỗi skill một trang ngắn
- [Hướng dẫn bảo trì](docs/maintainers.md): bảo trì catalog và phát hành
- [Nhật ký thay đổi](CHANGELOG.md)

---

## License

[MIT](LICENSE). Skill của bên thứ ba giữ license riêng, được cài kèm theo.
