# Rà soát dự án chấm công huấn luyện viên

Ngày rà soát 05/12/2026 · Nhánh `main`, commit `da2fa66`.

Yoogi Class Flow đã có luồng tạo lịch, phân công huấn luyện viên (HLV), check-in, điểm danh học viên, duyệt lương và ghi nhận thanh toán vào sổ quỹ. Điểm cần hoàn thiện trước tiên là **xác định đúng ca và lưu công riêng cho từng HLV**. Hiện phần phân công hỗ trợ nhiều HLV, trong khi giờ check-in và phần lớn vòng đời duyệt, trả lương vẫn đặt trên bản ghi ca chung. Đây là rủi ro trực tiếp với ca đồng giảng, dạy thay và đối soát lương.

[Lộ trình triển khai, tiêu chí nghiệm thu và kế hoạch chuyển đổi dữ liệu](../superpowers/plans/2026-12-05-coach-attendance-roadmap.md)

## Phạm vi và kết quả kiểm tra

| Kiểm tra | Kết quả |
| --- | --- |
| Kiến trúc và nghiệp vụ | Đã truy vết từ màn hình qua hooks, Server Actions, RPC, chính sách RLS và migration cho lịch, chấm công, điểm danh học viên, lương và sổ quỹ. |
| `npm run lint` | Qua, có 16 cảnh báo `@next/next/no-img-element`. |
| `tsc --noEmit --incremental false` | Qua. |
| `npm ci` | Qua trên bản sao tách biệt của commit rà soát. |
| `npm run build` | Qua trên bản sao tách biệt với biến môi trường thử nghiệm. |
| Kiểm tra HTTP cơ bản | `/login` trả `200`. Khi chưa đăng nhập, `/dashboard`, `/my-checkin` và `/payroll` trả `307` về `/login`. |
| `npm audit --omit=dev` | Báo 5 gói có cảnh báo, gồm 1 critical và 4 high. Hai phụ thuộc trực tiếp bị báo là `next` và `xlsx`. Đây là kết quả theo phiên bản phụ thuộc, mức ảnh hưởng từng đường chạy cần được xác minh trong đợt nâng cấp. |
| Kiểm thử DB và người dùng | Rà soát tĩnh. Máy rà soát thiếu PostgreSQL, Docker và Supabase CLI, nên chưa chạy chuỗi migration hoặc kiểm tra luồng đăng nhập, RLS và giao dịch trên Supabase staging/production. |

Lockfile dùng Next.js `14.2.35`, thuộc nhánh 14.x đã hết hỗ trợ. `xlsx` `0.18.5` là bản cuối trên npm registry cũ mà nhà duy trì xác nhận đã lỗi thời. Nâng cấp framework và kiểm chứng luồng nhập Excel là hạng mục trước khi mở rộng vận hành. [Chính sách hỗ trợ Next.js](https://nextjs.org/support-policy) · [Hướng dẫn phân phối SheetJS](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)

## Hiện trạng theo phân hệ

| Phân hệ | Đã có | Còn thiếu để vận hành trọn kỳ |
| --- | --- | --- |
| Tổ chức và tài khoản | Supabase Auth, membership, workspace, vai trò tùy chỉnh và RLS. | Áp dụng cùng ma trận quyền trên trang, Server Action và DB. Kiểm tra cách ly giữa workspace và giới hạn dữ liệu tài chính theo người xem. |
| HLV, địa điểm và lịch | Hồ sơ HLV, lớp và địa điểm, lịch định kỳ, nhiều HLV trên lịch, hủy ca và đổi người dạy. | Bộ phân giải ca dùng chung, ngoại lệ theo ngày, kiểm tra lịch trùng và bảo toàn lịch sử sau khi đổi lịch hoặc dạy thay. |
| Chấm công HLV | `/my-checkin`, màn hình lịch và lịch sử cá nhân. | Giờ vào/ra riêng từng người, cửa sổ hợp lệ theo giờ máy chủ, chấm hộ có lý do, đi muộn, về sớm, vắng, quên thao tác và yêu cầu sửa công. |
| Điểm danh học viên | `/attendance`, ghi theo học viên và ca, có RPC lưu theo lô. Số học viên có mặt có thể là đầu vào lương. | Gắn đúng ca và người phụ trách khi có dạy thay. Chốt đầu vào tính lương có phiên bản và kiểm tra xung đột khi lưu hoặc duyệt đồng thời. |
| Lương và sổ quỹ | Quy tắc lương, dự tính, snapshot, duyệt lương, RPC thanh toán có khóa dòng và ghi sổ quỹ. | Khoản lương riêng cho từng HLV-ca, kỳ lương vận hành được, điều chỉnh có kiểm soát và khớp tổng giữa phiếu lương, khoản thanh toán và sổ quỹ. |
| Báo cáo và vận hành | Dashboard, lịch sử thay đổi, các màn hình tài chính, học phí và xuất Excel. | Hàng đợi ngoại lệ cho quản lý, phiếu công theo HLV và địa điểm, theo dõi lỗi, kiểm thử tự động, hướng dẫn khôi phục và chạy song song kỳ lương pilot. |

## Phát hiện ưu tiên

**P0** cần xử lý trước khi dùng luồng mới để tính lương. **P1** cần hoàn thiện trước khi vận hành đại trà.

| Mức | Phát hiện trong mã | Tác động và hướng xử lý |
| --- | --- | --- |
| P0 | **Một mốc check-in dùng chung.** RPC ghi `class_sessions.check_in_time = NOW()` mỗi lần và `session_coaches` chỉ có trạng thái, không có giờ theo HLV. Portal đọc giờ từ ca. [RPC check-in](../../database/rebuild/036_coach_checkin_and_sessions_rls.sql) · [Schema phân công](../../database/rebuild/029_schedule_coaches_architecture.sql) · [Truy vấn ca](../../services/session.service.ts) | Check-in của HLV sau có thể ghi đè giờ hiện trên ca. Ghi giờ máy chủ vào bản ghi công từng người và trả lại mốc cũ khi gửi lại yêu cầu. |
| P0 | **Hai ca cùng lớp có thể bị ghép nhầm.** Đọc ca có điều kiện cuối cùng theo `class_id` và RPC tìm theo lớp/ngày khi chưa tìm được mã lịch/ngày. Luồng đọc ca ngày lọc thứ và trạng thái nhưng chưa lọc ngày hiệu lực của lịch. [Ghép ca](../../services/session.service.ts) · [RPC check-in](../../database/rebuild/036_coach_checkin_and_sessions_rls.sql) | Một ca sáng có thể bị dùng làm bản ghi của ca tối, kéo theo sai công, điểm danh hoặc lương. Dùng khóa ca định kỳ theo `schedule_id` và ngày nghiệp vụ, dùng ID riêng cho ca phát sinh. |
| P0 | **Ranh giới phân quyền và tính nguyên tử thiếu nhất quán.** SQL check-in cho phép nhánh lớp chưa gán người, kiểm tra phân công trước khi xác minh toàn bộ liên kết ca–lịch–lớp, và có RLS ghi bảng trực tiếp theo phạm vi khá rộng. Server Action có đường ghi trực tiếp khi RPC gặp lỗi kỹ thuật. Những quy tắc này hiện diện trong migration, cần xác nhận quyền hiệu lực trên staging. [Policies và RPC](../../database/rebuild/036_coach_checkin_and_sessions_rls.sql) · [Server Action](<../../app/(dashboard)/dashboard/actions.ts>) | Mọi thao tác chấm công cần dùng một đường ghi có kiểm tra quyền, định danh ca, cửa sổ thời gian và ghi lịch sử trong cùng giao dịch. Đồng bộ quyền lịch, công và lương giữa giao diện, Server Actions và DB. |
| P0 | **Duyệt và trả lương theo ca chung.** Duyệt tính cho `class_sessions.coach_id`, RPC thanh toán kiểm tra HLV chính và mapping cũ có `UNIQUE(session_id)`. Thu nhập cá nhân lại có thể chọn ca từ `session_coaches` rồi cộng `calculated_salary` của ca chung. [Duyệt lương](<../../app/(dashboard)/payroll/actions.ts>) · [RPC trả lương](../../database/rebuild/028_production_integrity_hardening.sql) · [Mapping cũ](../../database/rebuild/015_business_logic_hardening.sql) · [Thu nhập cá nhân](<../../app/(dashboard)/my-earnings/MyEarningsClient.tsx>) | Có thể bỏ sót lương trợ giảng hoặc hiển thị tiền gắn với HLV chính cho người cùng ca. Tạo dòng lương và snapshot theo HLV-ca, giới hạn truy cập theo chủ sở hữu dòng lương. |
| P1 | **Ghi lịch và đổi HLV gồm nhiều thao tác độc lập.** Cập nhật lịch xóa rồi thêm lại danh sách HLV, không kiểm tra kết quả hai bước này. Đổi HLV cập nhật cột người dạy chính và upsert HLV mới, trong khi danh sách đọc còn gộp HLV từ lịch gốc. [Ghi lịch](<../../app/(dashboard)/schedule/actions.ts>) · [Đổi HLV và đọc ca](../../services/session.service.ts) | Có thể báo thành công với phân công dở dang, hoặc HLV đã được thay vẫn hiện phải dạy. Ghi nguyên tử, có lưu lịch sử thay thế và xử lý trùng lịch kể cả khi có thao tác đồng thời. |
| P1 | **Dự tính tháng, duyệt và thanh toán dùng các đầu vào khác nhau.** Báo cáo tháng cộng lương cố định và điều chỉnh, còn RPC thanh toán chọn các ca đã duyệt. Khi duyệt, cập nhật ca và ghi audit là hai thao tác. [Tính lương tháng](../../services/salary-engine.service.ts) · [Duyệt lương](<../../app/(dashboard)/payroll/actions.ts>) · [Thanh toán](../../database/rebuild/028_production_integrity_hardening.sql) | Có thể chênh giữa số dự tính, số thực trả và sổ quỹ. Dùng bảng dòng lương theo kỳ làm nguồn cho duyệt, xuất, trả và đối soát. |
| P1 | **Tài liệu dựng DB và khả năng nâng cấp còn thiếu kiểm chứng.** `database/README.md` dẫn tên SQL cũ. `database/rebuild/` có 47 tệp, hai tiền tố trùng `022` và `026`, seed mẫu nằm giữa chuỗi. Đoạn backfill `029` chép nguyên trạng thái từ `class_sessions` vào bảng có tập trạng thái hẹp hơn, nên có rủi ro khi nâng cấp DB đã có ca `approved`, `paid` hoặc `cancelled`. [Hướng dẫn hiện tại](../../database/README.md) · [Backfill lịch sử](../../database/rebuild/029_schedule_coaches_architecture.sql) | Lập manifest chạy xác định, seed riêng, kiểm tra dựng mới và nâng cấp từ dữ liệu đại diện trước khi thay đổi hệ thống đang vận hành. |
| P1 | **Thiếu cổng kiểm tra cho nghiệp vụ ứng dụng.** `package.json` có lint/build nhưng thiếu lệnh test ứng dụng và repo chưa có workflow CI cho ứng dụng. Checklist hồi quy và một SQL test khôi phục đã có. `.env.example` đang bị `.gitignore` loại. [Scripts](../../package.json) · [Checklist hồi quy](../../tests/production-hardening/regression-tests.md) · [Quy tắc ignore](../../.gitignore) | Đưa test ca nhiều HLV, RLS và trả lương vào CI, version hóa mẫu cấu hình chỉ chứa placeholder, và đưa route thử truy vấn ra khỏi bản phát hành. |

## Phạm vi bản phát hành đầu tiên

Ưu tiên mô hình trả lương theo ca với nhiều HLV, luồng check-in/check-out trên điện thoại, xử lý ngoại lệ và đối soát một kỳ đầy đủ. Giữ liên kết điểm danh học viên và sổ quỹ hiện có. GPS, QR xác thực tại điểm tập, chấm công offline và tự động chuyển khoản có thể được đánh giá sau pilot theo nhu cầu xác minh và chất lượng mạng từng địa điểm.

Phân loại trên dựa vào commit đã rà soát. Tình trạng schema, quyền thực tế, dữ liệu lịch sử và độ chính xác lương cần được xác nhận trên staging với dữ liệu đại diện trước quyết định rollout.
