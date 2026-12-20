# Bảo trì kit

Chỉ chạy các lệnh `kit-*` trong bản clone phát triển của chủ kit, không chạy trong `~/.agent-kit`. Bắt đầu mỗi lượt bằng cách kiểm tra cây Git sạch. Nếu có thay đổi ngoài kế hoạch, dừng lại; không stash, clean hoặc reset.

## Thêm và kiểm tra skill

1. Dùng `kit-add` để kiểm nguồn, tên, license, agent và file đi kèm; chọn pack và mô tả khi nào dùng. Skill của chính kit (không có upstream) lưu dạng `skill`. Skill upstream nên dùng `remote-skill` để kit không giữ bản sao; chỉ lưu bản `skill` kèm license và notice khi cần sửa nội dung hoặc không tải nguyên thư mục được. License thiếu hoặc chưa rõ buộc dùng `remote-skill`; nguồn chưa xác minh giữ trạng thái `pending`.
2. Chạy `node cli/agent-kit.mjs validate --kit .`, các bài test CLI liên quan, `node scripts/privacy-scan.mjs --all` và gitleaks. Xem lại toàn bộ diff trước khi xin duyệt commit.
3. Dùng `kit-check` để kiểm nguồn. Chạy `kit-sync` cho ID đã chọn sau khi xem trạng thái và diff. Không tự archive theo lỗi mạng, quyền, giới hạn API hoặc một phản hồi 404.

## Phát hành

Sau khi kiểm tra hoàn tất, dùng `kit-release minor` để chuẩn bị phiên bản và CHANGELOG. Xin chủ kit duyệt commit, rồi mới gắn tag `v<version>` vào commit phát hành đã kiểm chứng. Hỏi riêng trước khi push commit hoặc tag; không push khi chưa được duyệt.

GitHub Action kiểm tra hằng tuần mặc định tắt. Chỉ bật bằng `KIT_CHECK_ENABLED` khi chủ kit yêu cầu. Action chỉ tạo issue khi được bật; nó không tự đồng bộ hay phát hành.
