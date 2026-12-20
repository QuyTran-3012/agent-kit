# watch-video

Trích xuất bản chép lời hoặc phân tích nội dung và hình ảnh của video.

## Cách gọi

- Claude Code: `/watch-video` kèm yêu cầu.
- Codex: `$watch-video` kèm yêu cầu, hoặc yêu cầu đọc skill trong project.
- Antigravity: yêu cầu dùng skill `watch-video` trong project.

## Nguồn và giấy phép

Nguồn: [upstream tại commit cố định](https://github.com/coreyhaines31/makerskills/tree/d1ca17e61d017b2c68570e7b5261546efcda88d2/skills/watch-video). Đường dẫn: `skills/watch-video`. Commit: `d1ca17e61d017b2c68570e7b5261546efcda88d2`.
Giấy phép MIT; toàn văn nằm trong [LICENSE](../../skills/watch-video/LICENSE), được cài cùng skill.

## Thay đổi so với nguồn

Giữ nguyên nội dung upstream; bổ sung LICENSE từ gốc repository.

## Lưu ý

Cần yt-dlp và FFmpeg; một số định dạng YouTube có thể cần runtime JavaScript như Node.js. Chép lời có thể cần Whisper cục bộ; chế độ multimodal có thể dùng Gemini.
