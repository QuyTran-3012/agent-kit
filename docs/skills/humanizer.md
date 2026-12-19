# humanizer

Biên tập văn xuôi tiếng Anh để giữ giọng người viết và giảm các mẫu câu máy móc. Giữ trích dẫn, kết luận, tên, số liệu và ý nghĩa của bản gốc.

## Cách gọi

- Claude Code: `/humanizer` kèm nội dung cần xử lý.
- Codex: `$humanizer` kèm yêu cầu, hoặc yêu cầu đọc skill `humanizer` trong project.
- Antigravity: yêu cầu dùng skill `humanizer` trong project và cung cấp nội dung đầu vào.

Ví dụ: “biên tập văn bản này bằng humanizer, giữ nguyên các dữ kiện”. Cú pháp gọi phụ thuộc phiên bản agent; nếu không có lệnh tắt, yêu cầu agent đọc `SKILL.md` của skill trong project.

## Nguồn và giấy phép

Nguồn: [blader/humanizer tại commit cố định](https://github.com/blader/humanizer/tree/a7d8ee075f06e624024beac0d4485b179a5e16ab).
Đường dẫn upstream: `.`. Commit: `a7d8ee075f06e624024beac0d4485b179a5e16ab`.
Giấy phép MIT; bản quyền và toàn văn nằm trong [LICENSE](../../skills/humanizer/LICENSE), được cài cùng skill.

## Thay đổi so với nguồn

Dùng upstream 5.0.0 thay cho bản nguồn nội bộ 3.1.0. Chỉ phân phối SKILL.md, LICENSE và agents/openai.yaml; bỏ cấu hình plugin, hướng dẫn bảo trì, kiểm thử, tài liệu và tài sản của repository. Nội dung các file giữ lại không đổi.

## Lưu ý

Có thể cung cấp đoạn văn mẫu để giữ giọng. Chỉ sửa file khi người dùng yêu cầu sửa; chỉ nhắc đến đường dẫn chưa phải yêu cầu ghi file.
