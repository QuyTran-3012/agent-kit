# prompt-master

Viết, sửa hoặc chuyển prompt cho một công cụ AI được chỉ định rõ. Không dùng cho công việc lập trình hoặc viết tài liệu thông thường.

## Cách gọi

- Claude Code: `/prompt-master` kèm nội dung cần xử lý.
- Codex: `$prompt-master` kèm yêu cầu, hoặc yêu cầu đọc skill `prompt-master` trong project.
- Antigravity: yêu cầu dùng skill `prompt-master` trong project và cung cấp nội dung đầu vào.

Ví dụ: “viết prompt cho Codex để thêm kiểm tra đầu vào cho một hàm”. Cú pháp gọi phụ thuộc phiên bản agent; nếu không có lệnh tắt, yêu cầu agent đọc `SKILL.md` của skill trong project.

## Nguồn và giấy phép

Nguồn: [nidhinjs/prompt-master tại commit cố định](https://github.com/nidhinjs/prompt-master/tree/49b3a72469b1e7287d66387004ccfcca90e5968a).
Đường dẫn upstream: `.`. Commit: `49b3a72469b1e7287d66387004ccfcca90e5968a`.
Giấy phép MIT; bản quyền và toàn văn nằm trong [LICENSE](../../skills/prompt-master/LICENSE), được cài cùng skill.

## Thay đổi so với nguồn

Chép nguyên repository tại commit v1.8.2, gồm README.md, SKILL.md, LICENSE và references/. Các file có trong bản nguồn nội bộ trùng khớp; upstream có thêm README.md.

## Lưu ý

Xác định công cụ đích trước, hỏi tối đa ba câu để làm rõ và trả về prompt có thể sao chép. Tên model và thiết lập trong tài liệu có thể cũ; xác minh với tài liệu chính thức khi cần thông tin hiện hành.
