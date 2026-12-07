# Chạy thử chấm công và kỳ lương HLV

Luồng mới gồm `/my-schedule` cho lịch thật, `/my-checkin` cho giờ vào/ra và yêu cầu bổ sung, `/coach-attendance` cho ca bổ sung, đổi giờ và duyệt công, `/payroll/periods` cho chốt và ghi nhận chi, và `/my-earnings` cho phiếu cá nhân. Lịch sử lương trước kỳ chuyển đổi đọc qua bảng lương theo ca.

Theo dõi log `coach_attendance.record` trên môi trường thử để phân biệt lỗi kỹ thuật với từ chối nghiệp vụ và đo thời gian phản hồi ghi công. Dùng màn kỳ lương để kiểm tra chênh lệch giữa phiếu đã chi và bút toán sổ quỹ.

## Chuẩn bị staging

1. Dựng Supabase staging riêng theo [manifest migration](../../database/rebuild/manifest.txt). Với bản sao đã có schema, chạy các migration còn thiếu theo manifest. Triển khai ứng dụng sau khi schema cập nhật xong.
2. Dùng hai workspace và các tài khoản mẫu cho owner, điều phối lịch, duyệt công, HLV chính, trợ giảng, quản lý lương và người ghi nhận chi. Đặt quy tắc lương đã duyệt và lớp chưa có chi lương cũ tại kỳ chạy thử.
3. Ghi số lượng ca, kỳ, khoản chi và tổng sổ quỹ trước khi bật. Xác minh các ca đã có dữ liệu chung vẫn giữ nguyên lịch sử. Ca cần tính lương theo mô hình mới mà không có mốc cá nhân phải được quản lý duyệt bổ sung có lý do.
4. Chạy `npm run lint`, `npm run typecheck`, `npm test` và `npm run build`. Sau build chạy `npm run test:smoke`. Bộ kiểm thử cục bộ dùng PostgreSQL trong bộ nhớ và xác nhận luồng số liệu, khóa chi, quyền đọc mức bảng và cơ chế gửi lại. Bước staging xác nhận thêm đăng nhập, phiên làm việc Supabase và truy vấn PostgREST qua giao diện.

## Thử nghiệp vụ theo vai trò

| Ai thực hiện | Kịch bản và dấu hiệu nghiệm thu |
| --- | --- |
| Điều phối | Tạo hai ca cùng lớp trong ngày. Thêm ca bù, đổi giờ trước check-in và đổi HLV chính. Lịch cá nhân phản ánh cả ca mới lẫn hủy/đổi người. |
| HLV chính và trợ giảng | Check-in/out ca đồng giảng ở hai thiết bị. Tải lại sau gián đoạn. Mỗi người giữ nguyên giờ của mình. Kiểm tra ca qua nửa đêm bằng ngày bắt đầu ca. |
| Duyệt công | Xử lý yêu cầu bổ sung, đi muộn, về sớm, vắng, có phép. Kiểm tra quản lý có thể duyệt từng người và xem bảng công theo điểm tập. |
| Chủ tổ chức | Mở **Bảng lương → Kỳ lương HLV**, chọn tháng bắt đầu. Hệ thống chặn chọn kỳ có khoản lương đã xử lý theo luồng cũ. |
| Quản lý lương | Lập bản nháp và đối chiếu từng phiếu. Thay đổi điểm danh hoặc thêm điều chỉnh trước chốt phải khiến bản nháp cần tính lại. Chốt kỳ sau khi công được kết luận. Trả bổ sung hoặc khấu trừ sau chốt đi vào kỳ mở và có thể dẫn lại kỳ đã chốt. |
| Người ghi nhận chi | Dùng chứng từ mẫu để ghi nhận chi trong staging. Gửi lại và xác nhận chỉ có một payment và một bút toán cho mỗi phiếu có tiền. Phiếu 0 đồng không sinh giao dịch dương. |
| Chủ tổ chức và HLV | Đối chiếu Excel, phiếu cá nhân và sổ quỹ. Người ngoài workspace và HLV khác không nhìn thấy tiền trên phiếu cá nhân. |

Giờ nghiệp vụ hiện dùng `Asia/Ho_Chi_Minh`. Cửa sổ vào ca mở trước giờ dạy 30 phút và đóng lúc ca kết thúc. HLV có thể ghi giờ ra đến 60 phút sau ca. Khi mất mạng hoặc thiếu mốc, HLV gửi yêu cầu để quản lý xử lý. Hệ thống ghi nhận giao dịch đã chi bên ngoài dựa trên mã chứng từ.

## Quyết định mở rộng

- Chạy song song một kỳ ở workspace pilot và đối chiếu với nguồn công đã được quản lý ký xác nhận. Chỉ sử dụng một luồng để ghi nhận khoản chi thật.
- Yêu cầu tổng phiếu, tổng đã chi và sổ quỹ khớp tới từng đồng. Kiểm tra ít nhất một ca đồng giảng, một ca dạy thay, một điều chỉnh và một lần gián đoạn mạng.
- Diễn tập khôi phục trên bản sao trước khi rollout. Nếu phát hiện lệch sau khi ghi chi, dừng ghi nhận thêm và rà soát chứng từ với sổ quỹ trước khi phục hồi hoặc điều chỉnh. Giữ mã chứng từ và toàn bộ lịch sử thay đổi.
