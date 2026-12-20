# grilling

Kiểm tra giả định và lỗ hổng của một kế hoạch hoặc quyết định bằng từng vòng câu hỏi có khuyến nghị.

## Cách gọi

- Claude Code: `/grilling` kèm nội dung cần xử lý.
- Codex: `$grilling` kèm yêu cầu, hoặc yêu cầu đọc skill `grilling` trong project.
- Antigravity: yêu cầu dùng skill `grilling` trong project và cung cấp nội dung đầu vào.

Ví dụ: “kiểm tra các giả định của kế hoạch phát hành”. Cú pháp gọi phụ thuộc phiên bản agent; nếu không có lệnh tắt, yêu cầu agent đọc `SKILL.md` của skill trong project.

## Nguồn và giấy phép

Nguồn: [mattpocock/skills tại commit cố định](https://github.com/mattpocock/skills/tree/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/productivity/grilling).
Đường dẫn upstream: `skills/productivity/grilling`. Commit: `6634aff3416b6cd9cc6ac825ab68349096ff35eb`.
Giấy phép MIT; kit không lưu bản sao, khi cài kit tải skill và tệp giấy phép từ commit cố định.

## Thay đổi so với nguồn

Không có: kit không sửa hay phân phối nội dung, chỉ tải nguyên bản từ commit cố định khi cài.

## Lưu ý

## Lưu ý

Skill upstream yêu cầu subagent để tra cứu sự thật. Nếu agent hoặc phiên làm việc không cho phép subagent, tự tra cứu theo quyền hiện có; luôn chờ người dùng trả lời các quyết định.
