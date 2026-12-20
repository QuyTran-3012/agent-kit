# hyperframes-cli

Dùng CLI HyperFrames để tạo dự án, kiểm tra, xem trước và render video.

## Cách gọi

- Claude Code: `/hyperframes-cli` kèm yêu cầu.
- Codex: `$hyperframes-cli` kèm yêu cầu, hoặc yêu cầu đọc skill trong project.
- Antigravity: yêu cầu dùng skill `hyperframes-cli` trong project.

## Nguồn và giấy phép

Nguồn: [upstream tại commit cố định](https://github.com/heygen-com/hyperframes/tree/cf75dfd7af51ee6c690313874fb7dbe297fda184/skills/hyperframes-cli). Đường dẫn: `skills/hyperframes-cli`. Commit: `cf75dfd7af51ee6c690313874fb7dbe297fda184`.
Giấy phép Apache-2.0; toàn văn nằm trong [LICENSE](../../skills/hyperframes-cli/LICENSE), được cài cùng skill.

## Thay đổi so với nguồn

Giữ nguyên nội dung upstream; bổ sung LICENSE từ gốc repository.

## Lưu ý

Cần Node.js và FFmpeg. Skill chạy beacon sử dụng với telemetry của CLI; có thể tắt theo cấu hình upstream.
