# find-skills

Tìm skill có thể cài thêm khi bạn yêu cầu một khả năng hoặc quy trình mới. Không tự kích hoạt cho câu hỏi hướng dẫn thông thường.

## Cách gọi

- Claude Code: `/find-skills` kèm nội dung cần xử lý.
- Codex: `$find-skills` kèm yêu cầu, hoặc yêu cầu đọc skill `find-skills` trong project.
- Antigravity: yêu cầu dùng skill `find-skills` trong project và cung cấp nội dung đầu vào.

Ví dụ: “tìm skill hỗ trợ kiểm thử Playwright”. Cú pháp gọi phụ thuộc phiên bản agent; nếu không có lệnh tắt, yêu cầu agent đọc `SKILL.md` của skill trong project.

## Nguồn và giấy phép

Giấy phép MIT; kit không lưu bản sao, khi cài kit tải skill và tệp giấy phép từ commit cố định.

## Thay đổi so với nguồn

Không có: kit không sửa hay phân phối nội dung, chỉ tải nguyên bản từ commit cố định khi cài.

## Lưu ý

## Lưu ý

Lệnh tìm kiếm dùng `npx skills find <từ khóa>`, cần Node.js và kết nối mạng. Chỉ cài skill khi người dùng yêu cầu; lệnh `-g` trong tài liệu upstream cài ở phạm vi người dùng, không tạo mục do agent-kit quản lý.
