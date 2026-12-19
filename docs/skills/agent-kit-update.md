# Cập nhật agent-kit cho project

Dùng `agent-kit-update` khi muốn kiểm tra hoặc cập nhật agent-kit. Skill chạy `agent-kit check --json` để so phiên bản kit trên máy với tag phát hành ổn định mới nhất. Nếu cần nâng kit trên máy, skill đề xuất `agent-kit self-update` và chờ bạn đồng ý trước khi chạy.

Sau đó skill chạy `agent-kit diff --json`, hiển thị phiên bản và SHA đích, các thay đổi thêm, sửa, xóa, giữ lại cùng xung đột. Chỉ sau khi bạn duyệt kế hoạch, skill mới chạy `agent-kit update --plan <planId> --json` với `planId` từ kết quả diff. Nếu kế hoạch đã cũ, skill tạo diff mới và xin duyệt lại.

Skill chỉ so phiên bản kit, không kiểm tra nguồn gốc của từng skill. Không tự sửa file quản lý hoặc cập nhật trước khi được duyệt.

Trong Codex, gọi bằng `$agent-kit-update`.
