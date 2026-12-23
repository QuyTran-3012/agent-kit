# Changelog

## 0.5.0 - 2026-12-23

- Added remote-skill:browser-use
- Added remote-skill:crawlee-upgrade-v4
- Added remote-skill:diagram-design
- Added remote-skill:firecrawl-build
- Added skill:crawl4ai

## 0.4.3

- UI: "Cập nhật kit" tải tag mới trước khi xem trước, nên thấy bản mới nhất.
- UI: Thêm/Gỡ, xem trước và Áp dụng nằm trong panel Details; lỗi cũng hiện trong panel.
- UI: mục chỉ do một gói cung cấp không còn nút Gỡ lỗi: gói `core` hiện "Bắt buộc", gói khác có nút "Gỡ gói".
- Thanh lọc bên trái dính cùng mép với thanh tìm kiếm khi cuộn.

## 0.4.2

- Sửa số phiên bản: tag v0.4.1 được tạo khi `VERSION` còn ghi 0.4.0 nên `update` từ chối ("VERSION does not match the target tag"). Dùng v0.4.2.

- UI: thanh tab dự án cố định trên cùng, bộ lọc Loại/Gói và phân trang trong trang Skill, nút Thêm/Gỡ từng dòng và ngăn Details; thanh tìm kiếm và tiêu đề bảng ghim khi cuộn.
- Sửa `add`: pack có plugin không còn bị từ chối khi người dùng không yêu cầu plugin đó.
- MCP cài được qua `add` và UI (trước đó UI báo "Không hỗ trợ").

## 0.4.0

- Thêm giao diện web `agent-kit ui`: máy chủ chỉ nghe `127.0.0.1`, token ngẫu nhiên, kiểm tra Host/Origin, CSP chặt, không phục vụ tệp bí mật. Màn hình: Projects, Init, Skill (8 trạng thái, lọc theo pack/loại/trạng thái), Cập nhật (kit và project), Doctor (cài công cụ thiếu sau khi gõ lại đúng lệnh, log trực tiếp), Xem tệp, Catalog, Máy.
- Mọi thay đổi đi qua xem trước (`dryRun`) rồi áp dụng bằng `planId`, giống CLI; dự án đổi giữa chừng thì trả `plan-changed`. UI không có tính năng bảo trì kit.
- Thêm mô-đun `cli/lib/skill-status.mjs` dùng chung cho `list` và UI.
- Preact, hooks và htm nằm sẵn trong `ui/public/vendor/` (kèm license), không cần `npm install` hay bước build.
- Thêm bộ test end-to-end và bảo mật cho UI (token, Host/Origin, symlink, so khớp với CLI, SIGKILL giữa lúc áp dụng, Doctor).
- Giới hạn: chưa chạy thật trên Windows; `init` trong UI chưa nhận id bổ sung ngoài pack.

## 0.3.0

- Thêm bảo trì catalog: lệnh `kit-add`, `kit-check`, `kit-sync`, `kit-promote`, `kit-release` và các skill `agent-kit-new`, `agent-kit-sync`, `agent-kit-promote`; Action kiểm tra hằng tuần (mặc định tắt, bật bằng `vars.KIT_CHECK_ENABLED`).
- Thêm loại `remote-skill`: kit không giữ bản sao mà tải skill đúng commit đã ghim khi cài, kèm tệp license của upstream (lấy license ở gốc repo nếu thư mục skill không có). Mọi skill có upstream (43 skill) dùng cách này; kit chỉ giữ bản chép các skill của chính nó (`agent-kit-*`, `agy-delegate`, `codex-delegate`) và `markitdown` đang `pending`. Tùy chọn `source.only` giới hạn tệp lấy từ repo, `source.map` ghép tệp từ nhiều đường dẫn, `source.skillName` đặt lại `name` trong frontmatter.
- Sửa trình giải nén tar của `remote-skill`: bỏ qua symlink ngoài thư mục skill và nâng giới hạn kích thước vì tarball là cả repo.
- Thêm các pack nội dung: `delegate`, `speckit`, `research`, `architecture`, `engineering`, `backend`, `frontend` (mở rộng), `browser`, `graph`, `video`, `cv`, cùng pack MCP tùy chọn `mcp-deploy`, `mcp-browser`.
- Thêm công cụ `cli:codex`, `cli:agy`, `cli:specify`, `cli:python`, `cli:notebooklm`, `cli:vercel`, `cli:playwright-cli`, `cli:chrome-devtools`, `cli:graphify`, `cli:ffmpeg`, `cli:yt-dlp`, `cli:bun` và MCP `vercel`, `chrome-devtools`.
- Validator chấp nhận `name` có dấu nháy trong frontmatter.
- Giới hạn: phiên bản tối thiểu của vài CLI mới là giá trị tạm; chưa chạy thật trên Windows.

## 0.2.1

- Thêm pack `frontend` (plugin `vercel`); `superpowers`, `ponytail`, `claude-code-setup` thành `active` và nằm trong pack `core`.
- `doctor` và `restore` đọc danh sách plugin của Codex và Antigravity, không chỉ Claude; đầu ra không đọc được báo `unknown`.
- Sửa lỗi Windows: so sánh lock theo kiểu xuống dòng, đường dẫn thật của thư mục gốc git, URL remote không bị `insteadOf` làm đổi.

## 0.2.0 (chưa phát hành)

- Thêm `self-update`, `export`, `init --from`, `diff`, `check`, `update`.
- Hỗ trợ MCP (`context7`, `shadcn`, `prisma`) cho Claude (`.mcp.json`), Codex (`.codex/config.toml`) và Antigravity; ghi JSON/TOML giữ nguyên phần của người dùng.
- `doctor` và `restore` dò trạng thái plugin của từng agent và in lệnh cài, không tự cài.
- Skill mới `agent-kit-update`; CI thêm Windows; bộ test nghiệm thu v0.2.0.
- Giới hạn: plugin `ponytail`, `claude-code-setup`, `vercel` còn `pending`; chưa có pack chứa plugin; chưa chạy thật trên Windows.

## 0.1.0 (chưa phát hành)

License MIT.

### Nhập skill dùng chung (Task 17)

Thêm bốn skill đã xác minh vào pack `core`; giữ `markitdown` ở `pending`, không phân phối nội dung hoặc đưa vào pack. Nguồn được chốt bằng commit đầy đủ; không dùng license của công cụ để suy ra quyền phân phối skill.

| Skill | Repository / đường dẫn upstream | Commit đã xác minh | License và quyết định | Kết quả `diff -r` với bản nguồn nội bộ |
|---|---|---|---|---|
| find-skills | [vercel-labs/skills](https://github.com/vercel-labs/skills) / `skills/find-skills` | `97dc068369c333513f644050f39315cb745d73d4` | [MIT ở gốc repo](https://github.com/vercel-labs/skills/blob/97dc068369c333513f644050f39315cb745d73d4/LICENSE); active, chép license vào skill | Chỉ SKILL.md khác: upstream thu hẹp điều kiện kích hoạt và thay ví dụ tìm kiếm; dùng nguyên nội dung upstream. |
| grilling | [mattpocock/skills](https://github.com/mattpocock/skills) / `skills/productivity/grilling` | `6634aff3416b6cd9cc6ac825ab68349096ff35eb` | [MIT ở gốc repo](https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/LICENSE); active, chép license vào skill | Chỉ SKILL.md khác ở đoạn tra cứu sự thật và điều kiện kết thúc; agents/openai.yaml trùng. Dùng nguyên nội dung upstream. |
| humanizer | [blader/humanizer](https://github.com/blader/humanizer) / `.` | `a7d8ee075f06e624024beac0d4485b179a5e16ab` | [MIT ở gốc repo](https://github.com/blader/humanizer/blob/a7d8ee075f06e624024beac0d4485b179a5e16ab/LICENSE); active | Upstream 5.0.0 khác bản nội bộ 3.1.0 ở SKILL.md, AGENTS.md, CHANGELOG.md, README.md, scripts/validate-package.py và một số cấu hình plugin/GitHub. Upstream có thêm .agents/, .codex-plugin/, .gitattributes, assets/, package.json, skills/ và tests/. LICENSE và agents/openai.yaml trùng. |
| markitdown | [davila7/claude-code-templates](https://github.com/davila7/claude-code-templates) / `cli-tool/components/skills/scientific/markitdown` | `98fdb7011376923435410664bda4f85e8f7c3e6f` | Pending, `license: unknown`: LICENSE.txt và SKILL_SUMMARY.md gán MIT cho công cụ Microsoft; license MIT ở gốc bộ sưu tập chưa giải quyết rõ quyền của nội dung skill bên thứ ba | Bản nội bộ bỏ mục Scientific Schematics trong SKILL.md; upstream có thêm INSTALLATION_GUIDE.md, OPENROUTER_INTEGRATION.md, SKILL_SUMMARY.md. Những file còn lại trùng. |
| prompt-master | [nidhinjs/prompt-master](https://github.com/nidhinjs/prompt-master) / `.` | `49b3a72469b1e7287d66387004ccfcca90e5968a` (v1.8.2) | [MIT ở gốc repo](https://github.com/nidhinjs/prompt-master/blob/49b3a72469b1e7287d66387004ccfcca90e5968a/LICENSE); active | SKILL.md, LICENSE và references/ trùng hoàn toàn; upstream có thêm README.md. Chép nguyên bản upstream. |

Bản chốt upstream được lấy vào thư mục nháp theo từng skill và so sánh đệ quy trước khi nhập. `web-skills-sources.json` của bản nguồn không có bản ghi cho năm skill này; nguồn được xác minh trực tiếp từ GitHub, không suy đoán từ bảng đó.

`source.modified: true` của find-skills và grilling ghi nhận LICENSE bổ sung từ gốc repo. Humanizer chỉ mang theo SKILL.md, LICENSE và agents/openai.yaml nguyên bản; đánh dấu modified vì bỏ phần đóng gói, bảo trì, kiểm thử và tài sản repository. Prompt-master không chỉnh sửa. Không áp lại thay đổi nội bộ vào các file nhập.

Markitdown chờ xác minh license của chính skill; có thể xem xét remote-skill ở v0.3.0. Không thêm `cli:markitdown` vào catalog hoặc tools/tools.json khi skill còn pending. Các skill active không cần CLI phụ để đọc hướng dẫn; việc tìm skill qua `npx` cần Node.js sẵn có và kết nối mạng, được ghi trong tài liệu find-skills.
