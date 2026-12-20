# notebooklm

Use Gemini Notebook through the notebooklm CLI or its typed Python API for notebook and source management, grounded chat, research, and artifact workflows.

## Cách gọi

- Claude Code: gọi skill `/notebooklm` nếu agent hỗ trợ lệnh tắt, hoặc yêu cầu đọc `skills/notebooklm/SKILL.md`.
- Codex: yêu cầu dùng skill `notebooklm` trong project.
- Antigravity: yêu cầu dùng skill `notebooklm` trong project.

## Nguồn và giấy phép

Nguồn: [teng-lin/notebooklm-py tại commit cố định](https://github.com/teng-lin/notebooklm-py/tree/f72b808af26004b34bf2e350470bdb48450c4535/.).
Đường dẫn upstream: `.`. Commit: `f72b808af26004b34bf2e350470bdb48450c4535`.
Giấy phép MIT; bản quyền và toàn văn nằm trong [LICENSE](../../skills/notebooklm/LICENSE), được cài cùng skill.

## Thay đổi so với nguồn

Giữ nguyên nội dung upstream; bổ sung LICENSE MIT từ gốc repository khi thư mục skill không có LICENSE riêng.

## Lưu ý

Needs the notebooklm CLI from the notebooklm-py Python package and a Google login stored outside the project. Never commit login files.
