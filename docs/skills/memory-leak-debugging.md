# memory-leak-debugging

Chẩn đoán rò rỉ bộ nhớ JavaScript và Node.js bằng công cụ heap của Chrome DevTools MCP.

## Cách gọi

- Claude Code: `/memory-leak-debugging` kèm yêu cầu.
- Codex: `$memory-leak-debugging` kèm yêu cầu, hoặc yêu cầu đọc skill trong project.
- Antigravity: yêu cầu dùng skill `memory-leak-debugging` trong project.

## Nguồn và giấy phép

Nguồn: [ChromeDevTools/chrome-devtools-mcp tại commit cố định](https://github.com/ChromeDevTools/chrome-devtools-mcp/tree/ab911a6dd71ed4960c1c679f831c7b5607bc5505). Đường dẫn upstream: `skills/memory-leak-debugging`. Commit: `ab911a6dd71ed4960c1c679f831c7b5607bc5505`.
Giấy phép Apache-2.0; xem [LICENSE](../../skills/memory-leak-debugging/LICENSE).

## Thay đổi so với nguồn

Giữ nguyên nội dung upstream; bổ sung LICENSE từ gốc repository.

## Lưu ý

Cần Chrome DevTools MCP; công cụ heap nâng cao cần cờ `--memoryDebugging`.
