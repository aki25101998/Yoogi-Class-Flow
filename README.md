# Yoogi Class Flow

Yoogi Class Flow là hệ thống quản lý trung tâm/lớp học toàn diện, được thiết kế đặc biệt để tối ưu hóa quy trình vận hành từ việc xếp lịch học, quản lý học viên, huấn luyện viên, đến điểm danh và tính toán lương/học phí tự động.

## Các Tính Năng Cốt Lõi

1. **Quản Lý Tổ Chức & Người Dùng**
   - Hỗ trợ đa tổ chức (multi-tenancy) với Supabase RLS.
   - Phân quyền chi tiết: Owner, Admin, Coach.

2. **Quản Lý Học Viên & Lớp Học**
   - Tạo, sửa, xóa học viên và lớp học.
   - Đăng ký học viên vào lớp.
   - Quản lý địa điểm học (Venues).

3. **Lịch Học & Buổi Học Thực Tế (Session Manager)**
   - Quản lý lịch học định kỳ (Schedule).
   - Tự động sinh danh sách buổi học trong ngày.
   - Hỗ trợ hủy buổi, đổi Huấn luyện viên (HLV) dạy thay với logic Session độc lập.

4. **Điểm Danh (Attendance)**
   - HLV check-in trước khi dạy.
   - Điểm danh học viên chi tiết (Có mặt, Vắng, Có phép) với ghi chú.
   - Hỗ trợ nút "Tất cả có mặt" tiện dụng.

5. **Lương HLV & Payroll**
   - Cấu hình lương linh hoạt: Lương cơ bản theo buổi + Thưởng theo số lượng học viên có mặt.
   - Màn hình duyệt lương tự động dựa trên dữ liệu điểm danh.
   - Thanh toán và lưu trữ lịch sử nhận lương.

6. **Tài Chính & Học Phí (Finance & Tuition)**
   - Quản lý các khoản thu học phí, cho phép thanh toán toàn phần hoặc từng phần.
   - Theo dõi tổng Thu - Chi - Lợi nhuận của trung tâm.
   - Đảm bảo tính minh bạch và Validate chặt chẽ dữ liệu tài chính.

## Công Nghệ Sử Dụng

- **Frontend:** Next.js (App Router), React, Tailwind CSS (nếu có) / Vanilla CSS (hiện tại), Supabase Auth Helpers.
- **Backend/Database:** Supabase (PostgreSQL) với Row Level Security (RLS) bảo mật tuyệt đối.
- **State Management & Data Fetching:** React Query (@tanstack/react-query).

## Kiến Trúc Database & Schema Core

- `organizations`, `organization_members`, `profiles`: Quản lý tài khoản và phân quyền.
- `students`, `venues`, `venue_classes`, `class_students`: Quản lý thực thể lớp, phòng tập, học viên.
- `schedules`, `teacher_salary_sessions`: Quản lý lịch học định kỳ và các buổi học (ngoại lệ, check-in, hủy).
- `student_attendance`: Lưu trữ kết quả điểm danh JSONB.
- `teacher_salaries`: Cấu hình lương HLV.
- `tuition`, `finance_transactions`: Quản lý học phí và sổ quỹ.

## Hướng Dẫn Phát Triển

Dự án ưu tiên tái sử dụng components (`src/app/components/ui/`) và hooks (trong `hooks/`), giao tiếp với Backend qua Server Actions (`actions.ts`) kết hợp `useQuery` trên client. Các thay đổi database cần kèm theo SQL Migration.

1. Dùng Node.js 24 và chạy `npm ci`.
2. Tạo `.env.local` từ [mẫu cấu hình](.env.template) và điền thông tin Supabase của môi trường phát triển.
3. Dựng database theo [hướng dẫn migration](database/README.md).
4. Khởi động với `npm run dev`. Chạy `npm run lint`, `npm run typecheck` và `npm test` trước khi bàn giao thay đổi.

## Trợ lý Yoogi

Trang chính mở nhanh **Điểm danh học viên** và **Check-in giáo viên**. Chủ sở hữu và quản trị viên có thể mở **Trợ lý Yoogi** để thêm học viên hoặc cập nhật hồ sơ HLV trong trung tâm đang chọn.

- Cập nhật cơ sở dữ liệu với [migration 051](database/rebuild/051_class_assistant.sql). Đặt `GEMINI_API_KEY` trong môi trường máy chủ để bật chat tiếng Việt. `GEMINI_MODEL` có thể dùng để chọn mô hình Gemini có hỗ trợ kết quả JSON.
- Nhắn họ tên, ngày sinh và tên lớp hoặc cơ sở của học viên. Khi tìm được đúng lớp, Yoogi ghi danh học viên vào lớp đó để có thể điểm danh. Bạn có thể bổ sung thông tin trong cùng cuộc chat.
- Gửi `.xlsx` hoặc `.xls`, tối đa 4 MB và 300 dòng dữ liệu. Đặt tên các tab **Học viên** và **HLV** nếu file có cả hai loại hồ sơ. Với HLV, dùng mã HLV, email hiện tại hoặc họ tên để tìm hồ sơ. Các trường như số điện thoại, tên hiển thị và chuyên môn được cập nhật theo cột có dữ liệu.
