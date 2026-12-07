# Cấu trúc và triển khai database

Các migration ứng dụng nằm trong [`rebuild/`](rebuild/). Trên Supabase staging trống, áp dụng các tệp theo [`rebuild/manifest.txt`](rebuild/manifest.txt). Manifest ghi đúng thứ tự phụ thuộc, bao gồm hai cặp tiền tố `022` và `026`. Bảng đai `013` phải có trước bảng học viên `006`. Chính sách trong `027` đã có ở `011` nên không cần chạy lại khi dựng mới.

`035` cài hàm nạp dữ liệu mẫu và có lệnh tự chạy chọn tổ chức hiện có. Dùng manifest trên database trống. Để kiểm thử có dữ liệu, tạo tổ chức và tài khoản thử nghiệm riêng sau khi hoàn tất migration. Với database đã vận hành, xác nhận migration đã áp dụng, tạo bản sao phục vụ diễn tập, rồi chỉ chạy các migration mới chưa áp dụng.

## Kiểm tra trên máy phát triển

```sh
npm ci
npm test
```

Bộ kiểm thử dựng PostgreSQL tạm trong bộ nhớ với fixture cho `auth` và `storage`. Nó kiểm tra được SQL, ràng buộc và chính sách ứng dụng. Kết nối PostgREST, đăng nhập OAuth và quyền thực tế với người dùng Supabase cần được kiểm tra trên staging.

## Cập nhật luồng chấm công HLV

1. Chạy kiểm tra trên bản sao có dữ liệu lịch sử và sao lưu môi trường mục tiêu.
2. Áp `046_coach_attendance.sql` trở lên trước khi phát hành ứng dụng tương ứng. Thay đổi ghi công yêu cầu migration vì mọi thao tác đi qua RPC có phân quyền.
3. Xác nhận hai HLV có thể vào/ra độc lập trên cùng ca và giữ nguyên giờ khi gửi lại. Xác nhận ca cùng lớp nhưng khác giờ được tách đúng.
4. Đối soát số lượng bản ghi cũ và tổng thanh toán đã ghi nhận. Các mốc thời gian dùng chung lịch sử vẫn ở bảng ca để đối chiếu. Giờ cá nhân mới phát sinh trong phân công HLV-ca.

Xem [hướng dẫn chạy thử trên staging](../docs/architecture/coach-attendance-pilot.md) để nghiệm thu luồng HLV, duyệt công, kỳ lương và sổ quỹ.
