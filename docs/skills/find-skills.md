# find-skills

Tìm skill có thể cài thêm khi bạn yêu cầu một khả năng hoặc quy trình mới. Không tự kích hoạt cho câu hỏi hướng dẫn thông thường.

## Cách gọi

- Claude Code: `/find-skills` kèm nội dung cần xử lý.
- Codex: `$find-skills` kèm yêu cầu, hoặc yêu cầu đọc skill `find-skills` trong project.
- Antigravity: yêu cầu dùng skill `find-skills` trong project và cung cấp nội dung đầu vào.

Ví dụ: “tìm skill hỗ trợ kiểm thử Playwright”. Cú pháp gọi phụ thuộc phiên bản agent; nếu không có lệnh tắt, yêu cầu agent đọc `SKILL.md` của skill trong project.

## Nguồn và giấy phép

Nguồn: [vercel-labs/skills tại commit cố định](https://github.com/vercel-labs/skills/tree/97dc068369c333513f644050f39315cb745d73d4/skills/find-skills).
Đường dẫn upstream: `skills/find-skills`. Commit: `97dc068369c333513f644050f39315cb745d73d4`.
Giấy phép MIT; bản quyền và toàn văn nằm trong [LICENSE](../../skills/find-skills/LICENSE), được cài cùng skill.

## Thay đổi so với nguồn

Giữ nguyên nội dung upstream; bổ sung LICENSE MIT từ gốc repository. Không áp lại phần mở rộng điều kiện kích hoạt trong bản nguồn nội bộ.

## Lưu ý

Lệnh tìm kiếm dùng `npx skills find <từ khóa>`, cần Node.js và kết nối mạng. Chỉ cài skill khi người dùng yêu cầu; lệnh `-g` trong tài liệu upstream cài ở phạm vi người dùng, không tạo mục do agent-kit quản lý.
